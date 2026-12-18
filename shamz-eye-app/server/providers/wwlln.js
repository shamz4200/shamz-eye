import { deflateSync, inflateRawSync } from 'node:zlib';

/**
 * WWLLN worldwide lightning strokes (World Wide Lightning Location Network,
 * University of Washington) — the free, keyless, account-free route for
 * worldwide lightning after Blitzortung was ruled out.
 *
 * Blitzortung verdict (2026-12-08, re-verified against the current docs and
 * forum): raw sferic positions are "made available in raw format to all users
 * that transmit their data to our server" — station operators only. The
 * project states it "is not a general-purpose public lightning-data service
 * or API provider" and "direct access to the underlying lightning data is not
 * provided for general third-party use". A free community account for data
 * access does not exist: accounts exist to assign detector stations, and the
 * account-request link only appears on a station's own firmware web server.
 * The wss://ws*.blitzortung.org websocket is undocumented and obfuscated; using
 * it would be scraping against that stated policy. No signup, no key, no fee —
 * and no access without operating a detector. Do not build on it.
 *
 * WWLLN instead publishes a public Google Earth overlay, linked from its own
 * homepage (wwlln.org): one KMZ with the previous hour of global strokes,
 * ending about 6 hours ago, refreshed about every 10 minutes. No account, no
 * key, no fee, no signup form. Each placemark carries the stroke minute, the
 * location, the location residual and the station count; six 10-minute age
 * bands colour the strokes newest-white to oldest-maroon on wwlln.org.
 *
 * Upstream is HTTP-only: https://wwlln.org/WWLLN.kmz answers with an empty
 * reply, while http://wwlln.org/WWLLN.kmz returns 200. The fetch is
 * server-side, so there is no browser mixed-content concern.
 */

export const WWLLN_KMZ_URL = 'http://wwlln.org/WWLLN.kmz';
export const WWLLN_KMZ_MAX_BYTES = 8 * 1024 * 1024;
export const WWLLN_KML_MAX_BYTES = 32 * 1024 * 1024;
export const WWLLN_MAX_STRIKES = 100_000;
export const WWLLN_BAND_MINUTES = 10;
export const WWLLN_BAND_COUNT = 6;
export const WWLLN_BOUNDS = Object.freeze({
  west: -180,
  south: -90,
  east: 180,
  north: 90,
});
/** wwlln.org map legend: newest white, then yellow, orange, orange-red, red,
 * oldest maroon. [r, g, b, a] per 10-minute age band. */
export const WWLLN_BAND_COLORS = Object.freeze([
  Object.freeze([255, 255, 255, 255]),
  Object.freeze([255, 255, 0, 255]),
  Object.freeze([255, 165, 0, 255]),
  Object.freeze([255, 69, 0, 255]),
  Object.freeze([220, 0, 0, 255]),
  Object.freeze([128, 0, 0, 255]),
]);
const WWLLN_PNG_MAX_BYTES = 16 * 1024 * 1024;

function fail(code) {
  return Object.assign(new Error(code), { code });
}

function readU16(view, offset) {
  return view.getUint16(offset, true);
}

function readU32(view, offset) {
  return view.getUint32(offset, true);
}

function hasSignature(view, offset, a, b, c, d) {
  return (
    offset + 4 <= view.byteLength &&
    view.getUint8(offset) === a &&
    view.getUint8(offset + 1) === b &&
    view.getUint8(offset + 2) === c &&
    view.getUint8(offset + 3) === d
  );
}

/** The `.kml` entry of a KMZ (ZIP) archive, decoded as UTF-8. The central
 * directory is authoritative for sizes and offsets, so entries written with a
 * data descriptor still parse. Only stored and deflated entries are read. */
export function extractKmlFromKmz(bytes) {
  if (
    !bytes ||
    typeof bytes.length !== 'number' ||
    bytes.length < 22 ||
    bytes.length > WWLLN_KMZ_MAX_BYTES
  )
    throw fail('invalid_wwlln_kmz');
  const view = new DataView(
    bytes.buffer,
    bytes.byteOffset,
    bytes.byteLength,
  );
  // End of central directory: search the last 64 KiB + 22 bytes backwards.
  let eocd = -1;
  const searchStart = Math.max(0, view.byteLength - 65_557);
  for (let i = view.byteLength - 22; i >= searchStart; i--) {
    if (hasSignature(view, i, 0x50, 0x4b, 0x05, 0x06)) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw fail('invalid_wwlln_kmz');
  const entries = readU16(view, eocd + 10);
  const directorySize = readU32(view, eocd + 12);
  const directoryOffset = readU32(view, eocd + 16);
  if (
    entries < 1 ||
    entries > 64 ||
    directoryOffset > view.byteLength ||
    directorySize > view.byteLength - directoryOffset
  )
    throw fail('invalid_wwlln_kmz');
  let candidate = null;
  let cursor = directoryOffset;
  for (let i = 0; i < entries; i++) {
    if (!hasSignature(view, cursor, 0x50, 0x4b, 0x01, 0x02))
      throw fail('invalid_wwlln_kmz');
    const method = readU16(view, cursor + 10);
    const flags = readU16(view, cursor + 8);
    const compressedSize = readU32(view, cursor + 20);
    const size = readU32(view, cursor + 24);
    const nameLength = readU16(view, cursor + 28);
    const extraLength = readU16(view, cursor + 30);
    const commentLength = readU16(view, cursor + 32);
    const localOffset = readU32(view, cursor + 42);
    if (
      cursor + 46 + nameLength + extraLength + commentLength >
      view.byteLength
    )
      throw fail('invalid_wwlln_kmz');
    const nameBytes = new Uint8Array(
      bytes.buffer,
      bytes.byteOffset + cursor + 46,
      nameLength,
    );
    let name;
    try {
      name = new TextDecoder('utf-8', { fatal: true }).decode(nameBytes);
    } catch {
      throw fail('invalid_wwlln_kmz');
    }
    cursor += 46 + nameLength + extraLength + commentLength;
    if (
      candidate === null &&
      name.toLowerCase().endsWith('.kml') &&
      (method === 0 || method === 8) &&
      (flags & 1) === 0 &&
      compressedSize > 0 &&
      compressedSize <= WWLLN_KMZ_MAX_BYTES &&
      size > 0 &&
      size <= WWLLN_KML_MAX_BYTES &&
      localOffset < view.byteLength
    )
      candidate = { method, compressedSize, size, localOffset };
  }
  if (!candidate) throw fail('invalid_wwlln_kmz');
  if (!hasSignature(view, candidate.localOffset, 0x50, 0x4b, 0x03, 0x04))
    throw fail('invalid_wwlln_kmz');
  const local = candidate.localOffset;
  const nameLength = readU16(view, local + 26);
  const extraLength = readU16(view, local + 28);
  const dataStart = local + 30 + nameLength + extraLength;
  const dataEnd = dataStart + candidate.compressedSize;
  if (dataEnd > view.byteLength) throw fail('invalid_wwlln_kmz');
  const raw = Buffer.from(
    bytes.buffer,
    bytes.byteOffset + dataStart,
    candidate.compressedSize,
  );
  let inflated;
  try {
    inflated =
      candidate.method === 0 ? raw : inflateRawSync(raw);
  } catch {
    throw fail('invalid_wwlln_kmz');
  }
  if (inflated.length !== candidate.size) throw fail('invalid_wwlln_kmz');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(inflated);
  } catch {
    throw fail('invalid_wwlln_kmz');
  }
}

const PLACEMARK_NAME =
  /<name>(\d{4})\/(\d{2})\/(\d{2}) (\d{2}):(\d{2}) UTC<\/name>/;
const PLACEMARK_COORDINATES =
  /<coordinates>(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),/;
const PLACEMARK_RESIDUAL = /<li>Residual: (\d+(?:\.\d+)?) us<\/li>/;
const PLACEMARK_STATIONS =
  /<li>Stroke detected at (\d+) WWLLN stations<\/li>/;

/** Parse WWLLN KML placemarks into strikes. The window ends one minute after
 * the newest stroke and spans one hour; six 10-minute band-end times are the
 * manifest frames, oldest first. A malformed placemark is skipped and counted
 * (one bad record must not kill 23,000 good ones); a file with no usable
 * strikes, or a window outside the last 24 hours, is a format failure. */
export function parseWwllnKml(kml, nowMs = Date.now()) {
  if (
    typeof kml !== 'string' ||
    kml.length < 1 ||
    kml.length > WWLLN_KML_MAX_BYTES ||
    /<!DOCTYPE|<!ENTITY/i.test(kml)
  )
    throw fail('invalid_wwlln_kml');
  const strikes = [];
  let skipped = 0;
  let newest = -Infinity;
  for (const match of kml.matchAll(/<Placemark>([\s\S]*?)<\/Placemark>/g)) {
    if (strikes.length + skipped >= WWLLN_MAX_STRIKES) break;
    const block = match[1];
    const time = PLACEMARK_NAME.exec(block);
    const coords = PLACEMARK_COORDINATES.exec(block);
    if (!time || !coords) {
      skipped++;
      continue;
    }
    const ms = Date.UTC(
      Number(time[1]),
      Number(time[2]) - 1,
      Number(time[3]),
      Number(time[4]),
      Number(time[5]),
    );
    const lon = Number(coords[1]);
    const lat = Number(coords[2]);
    if (
      !Number.isFinite(ms) ||
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lon < -180 ||
      lon > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      skipped++;
      continue;
    }
    const residual = PLACEMARK_RESIDUAL.exec(block);
    const stations = PLACEMARK_STATIONS.exec(block);
    strikes.push({
      t: ms,
      lon,
      lat,
      residual: residual ? Number(residual[1]) : null,
      stations: stations ? Number(stations[1]) : null,
    });
    if (ms > newest) newest = ms;
  }
  if (!strikes.length || skipped > 1000) throw fail('invalid_wwlln_kml');
  const windowEnd = newest + 60_000;
  const windowStart = windowEnd - 3_600_000;
  if (
    !Number.isFinite(nowMs) ||
    windowEnd > nowMs + 5 * 60_000 ||
    windowEnd < nowMs - 24 * 3_600_000
  )
    throw fail('invalid_wwlln_kml');
  const kept = [];
  let dropped = 0;
  for (const strike of strikes) {
    if (strike.t < windowStart) {
      dropped++;
      continue;
    }
    // Bands are minute buckets from the newest strike minute, so they match
    // the source's own age bands exactly (a strike at the 10-minute boundary
    // belongs to the newer band, not the older one).
    strike.band = Math.min(
      WWLLN_BAND_COUNT - 1,
      Math.floor((newest - strike.t) / (WWLLN_BAND_MINUTES * 60_000)),
    );
    kept.push(strike);
  }
  if (!kept.length) throw fail('invalid_wwlln_kml');
  const bandEnds = Array.from({ length: WWLLN_BAND_COUNT }, (_, i) =>
    new Date(windowStart + (i + 1) * WWLLN_BAND_MINUTES * 60_000).toISOString(),
  );
  return {
    windowStart: new Date(windowStart).toISOString(),
    windowEnd: new Date(windowEnd).toISOString(),
    bandEnds,
    strikes: kept,
    skipped,
    dropped,
  };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++)
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++)
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(
    crc32(Buffer.concat([Buffer.from(type, 'ascii'), Buffer.from(data)])),
    0,
  );
  crc.copy(out, 8 + data.length);
  return out;
}

/** Minimal RGBA PNG encoder (8-bit, colour type 6, filter 0). Node has no
 * built-in PNG writer; the server must not depend on the dev-only `sharp`. */
export function encodePngRgba(width, height, rgba) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 4096 ||
    height > 2048 ||
    width * height > 4096 * 2048 ||
    rgba.length !== width * height * 4
  )
    throw fail('invalid_wwlln_image');
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(
      raw,
      y * (stride + 1) + 1,
    );
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 6 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  if (png.length > WWLLN_PNG_MAX_BYTES) throw fail('invalid_wwlln_image');
  return png;
}

/** Rasterize the strikes at or before `untilMs` into a transparent PNG for
 * the given geographic window. Oldest bands paint first so the newest strokes
 * stay on top. Dot radius targets ~0.03° on the ground, clamped to stay
 * visible on whole-globe images and bounded on detail windows. */
export function renderWwllnPng({ strikes, untilMs, bbox, width, height }) {
  if (
    !Array.isArray(strikes) ||
    !Number.isFinite(untilMs) ||
    !Array.isArray(bbox) ||
    bbox.length !== 4 ||
    !bbox.every(Number.isFinite) ||
    bbox[0] >= bbox[2] ||
    bbox[1] >= bbox[3] ||
    bbox[0] < -180 ||
    bbox[2] > 180 ||
    bbox[1] < -90 ||
    bbox[3] > 90 ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 4096 ||
    height > 2048 ||
    width * height > 4096 * 2048
  )
    throw fail('invalid_wwlln_image');
  const [west, south, east, north] = bbox;
  const rgba = new Uint8Array(width * height * 4);
  const radius = Math.min(
    5,
    Math.max(2, Math.round((0.03 * width) / (east - west))),
  );
  const ordered = [...strikes].sort((a, b) => b.band - a.band);
  for (const strike of ordered) {
    if (strike.t > untilMs) continue;
    const px = Math.floor(((strike.lon - west) / (east - west)) * width);
    const py = Math.floor(((north - strike.lat) / (north - south)) * height);
    if (
      px < -radius ||
      px > width + radius ||
      py < -radius ||
      py > height + radius
    )
      continue;
    const [r, g, b, a] = WWLLN_BAND_COLORS[strike.band] ?? [255, 255, 255, 255];
    for (let dy = -radius; dy <= radius; dy++) {
      const y = py + dy;
      if (y < 0 || y >= height) continue;
      const dx = Math.floor(Math.sqrt(radius * radius - dy * dy));
      for (let x = px - dx; x <= px + dx; x++) {
        if (x < 0 || x >= width) continue;
        const offset = (y * width + x) * 4;
        rgba[offset] = r;
        rgba[offset + 1] = g;
        rgba[offset + 2] = b;
        rgba[offset + 3] = a;
      }
    }
  }
  return encodePngRgba(width, height, rgba);
}
