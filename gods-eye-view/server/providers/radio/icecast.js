import { readResponseTextCapped } from '../common/http.js';
import {
  RADIO_ICECAST_CACHE_MS,
  RADIO_ICECAST_DIRECTORY_URL,
  RADIO_ICECAST_FETCH_TIMEOUT_MS,
  RADIO_ICECAST_MAX_REQUESTS,
  RADIO_ICECAST_RESPONSE_MAX_BYTES,
} from './constants.js';

/**
 * Icecast now-playing: the Radio Browser directory carries station-level tags
 * only, no current-song metadata. The Icecast directory (dir.xiph.org/yp.xml)
 * publishes a live `<current_song>` per listed station, free and keyless.
 * The client sends the stream URLs (and names) it shows; this module matches
 * them against the directory and returns only the songs that matched.
 */

const SONG_MAX_LENGTH = 200;

function decodeXmlEntities(value) {
  return value
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_, decimal) =>
      String.fromCodePoint(Number.parseInt(decimal, 10)),
    )
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function cleanSong(value) {
  if (typeof value !== 'string') return null;
  const song = decodeXmlEntities(value).trim().replace(/\s+/g, ' ');
  if (!song || song.length > SONG_MAX_LENGTH) return null;
  return song;
}

/** Normalize a station name for exact matching: letters/digits only, lower-case. */
export function normalizeIcecastStationName(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/**
 * Normalize a stream URL for matching. Radio Browser's resolved URL and the
 * Icecast directory's listen URL are often the same mount behind different
 * schemes/ports (raw Icecast :8000 vs a TLS front), so the match key is
 * host + path only; scheme, port, query and trailing slash are ignored.
 */
export function normalizeIcecastStreamUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname.toLowerCase().replace(/\.$/, '');
    if (!host) return null;
    const path = url.pathname.replace(/\/+$/, '') || '/';
    return `${host}${path}`;
  } catch {
    return null;
  }
}

/**
 * Parse the Icecast directory XML into match indexes. Entries without a
 * listen URL (about 60% of the directory) can only match by name.
 * @param {string} xml - yp.xml text.
 * @returns {{byUrl: Map<string, string>, byName: Map<string, string>}}
 */
export function parseIcecastDirectoryXml(xml) {
  const byUrl = new Map();
  const byName = new Map();
  if (typeof xml !== 'string' || !xml) return { byUrl, byName };
  const entryPattern = /<entry>([\s\S]*?)<\/entry>/g;
  const field = (body, tag) => {
    const match = body.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
    return match ? decodeXmlEntities(match[1].trim()) : '';
  };
  for (const match of xml.matchAll(entryPattern)) {
    const body = match[1];
    const song = cleanSong(field(body, 'current_song'));
    if (!song) continue;
    const name = field(body, 'server_name');
    const normalizedName = normalizeIcecastStationName(name);
    // A "song" that just echoes the station name (or a bare filename) is
    // directory junk, not now-playing metadata.
    if (
      normalizedName &&
      normalizeIcecastStationName(song) === normalizedName
    )
      continue;
    const urlKey = normalizeIcecastStreamUrl(field(body, 'listen_url'));
    if (urlKey && !byUrl.has(urlKey)) byUrl.set(urlKey, song);
    if (normalizedName && !byName.has(normalizedName))
      byName.set(normalizedName, song);
  }
  return { byUrl, byName };
}

/**
 * Match requested stations against a parsed directory. URL match wins over
 * name match; the returned map is keyed by the request's own URL string.
 * @param {{byUrl: Map<string, string>, byName: Map<string, string>}} directory
 * @param {Array<{url?: string, name?: string}>} requests
 * @returns {Record<string, string>}
 */
export function matchIcecastSongs(directory, requests) {
  const songs = {};
  if (!directory || !Array.isArray(requests)) return songs;
  for (const request of requests) {
    if (!request || typeof request !== 'object') continue;
    const url = typeof request.url === 'string' ? request.url : '';
    if (!url) continue;
    const urlKey = normalizeIcecastStreamUrl(url);
    let song = urlKey ? directory.byUrl.get(urlKey) : undefined;
    if (!song) {
      const nameKey = normalizeIcecastStationName(request.name);
      song = nameKey ? directory.byName.get(nameKey) : undefined;
    }
    if (song) songs[url] = song;
  }
  return songs;
}

/** Fetch and cache the Icecast directory; serve the last good copy as stale on failure. */
export function createIcecastNowPlaying({
  fetchImpl = null,
  now = Date.now,
} = {}) {
  let cache = null;
  let cachePromise = null;

  async function fetchDirectory() {
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(),
      RADIO_ICECAST_FETCH_TIMEOUT_MS,
    );
    try {
      const fetchFn = fetchImpl || globalThis.fetch;
      const response = await fetchFn(RADIO_ICECAST_DIRECTORY_URL, {
        headers: {
          Accept: 'application/xml, text/xml',
          'User-Agent': 'GodsEyeView/1.0 (Icecast directory client)',
        },
        signal: controller.signal,
      });
      if (!response.ok)
        throw new Error(
          `Icecast directory returned ${response.status}`,
        );
      const xml = await readResponseTextCapped(
        response,
        RADIO_ICECAST_RESPONSE_MAX_BYTES,
        controller.signal,
      );
      const parsed = parseIcecastDirectoryXml(xml);
      const timestamp = now();
      cache = {
        directory: parsed,
        updatedAt: new Date(timestamp).toISOString(),
        cachedAt: timestamp,
      };
      return { ...cache, stale: false };
    } finally {
      clearTimeout(timer);
    }
  }

  async function getDirectory() {
    if (cache && now() - cache.cachedAt < RADIO_ICECAST_CACHE_MS)
      return { ...cache, stale: false };
    if (!cachePromise) {
      cachePromise = fetchDirectory().finally(() => {
        cachePromise = null;
      });
    }
    try {
      return await cachePromise;
    } catch (error) {
      if (cache) return { ...cache, stale: true };
      throw error;
    }
  }

  /**
   * Resolve now-playing songs for the requested stations.
   * @param {Array<{url?: string, name?: string}>} requests
   */
  async function getNowPlaying(requests) {
    if (!Array.isArray(requests) || requests.length === 0)
      throw new Error('No stations requested');
    if (requests.length > RADIO_ICECAST_MAX_REQUESTS)
      throw new Error('Too many stations requested');
    const { directory, updatedAt, stale } = await getDirectory();
    return {
      songs: matchIcecastSongs(directory, requests),
      updatedAt,
      stale,
    };
  }

  return { getNowPlaying, getDirectory };
}
