// OSINT reverse image search: Google Cloud Vision Web Detection (live
// engine) + SauceNAO (second source, anime/art index, URL inputs only) +
// link-outs to TinEye / Google Lens / Yandex Images (no key, no cost).
//
// This tool matches IMAGES, not faces: it finds where an image appears
// online (exact + altered copies, backlinks, domains). It never identifies
// a person from a face. PimEyes stays link/reference only; the
// face-matching boundary is NOT re-opened by this build. The TinEye API is
// NOT used (no free/anonymous endpoint exists).
//
// Vision free tier: the first 1,000 units each calendar month are free;
// past that Google bills $3.50/1,000. The provider HARD-CAPS at 1,000
// Vision calls per calendar month (osint/vision-usage.json) so it can
// NEVER bill past free: at >= 1000 the POST refuses BEFORE calling
// Google with 503 vision_quota_exhausted. The counter increments on
// EVERY Vision call, including failures that reached Google.
//
// Keys come from process.env ONLY (GOOGLE_VISION_API_KEY,
// SAUCENAO_API_KEY) — never in any response, error, or log. Missing
// Vision key -> 503 vision_unavailable, unless the SauceNAO key is
// present and the input is a URL (SauceNAO-only mode: Vision reports
// unavailable in the job, it is not an error). No live key in any test:
// all provider tests stub fetch.
//
// Async job, Sherlock/Maigret/Amass/Subfinder pattern: POST 202 + job,
// GET polls, one job at a time, 409 reverse_image_busy. Job state files
// under ~/workspace/shamz-eye/osint/jobs/<id>/job.json, filtered on
// tool (do NOT repeat the cross-tool job-store bug — P0 Fix 1).
//
// Uploads: 10 MB cap, image MIME allowlist (same as exiftool). Written
// to osint/tmp/ under a random UUID name, read by the Vision call,
// DELETED in a finally block — never stored. URL inputs: SSRF guard
// (public URLs only, block private ranges).
import { lookup as dnsLookupCallback } from 'node:dns';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VISION_URL = 'https://vision.googleapis.com/v1/images:annotate';
const SAUCENAO_URL = 'https://saucenao.com/search.php';
const UPSTREAM_TIMEOUT_MS = 30_000;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
// Base64 inflates ~4/3, so the streamed request body for a 10 MB image is
// ~13.4 MB plus JSON framing; anything past this is rejected unread.
const MAX_REQUEST_BYTES = 15 * 1024 * 1024;
const MAX_RESULTS = 50;
const VISION_MONTHLY_LIMIT = 1000;
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
  'image/tiff',
]);

const baseDir = path.dirname(fileURLToPath(import.meta.url));
const JOBS_DIR = path.resolve(baseDir, '../../../osint/jobs');
const TMP_DIR = path.resolve(baseDir, '../../../osint/tmp');
const USAGE_FILE = path.resolve(baseDir, '../../../osint/vision-usage.json');

let currentJobId = null;

function jobDir(id) {
  return path.join(JOBS_DIR, id);
}

function jobFile(id) {
  return path.join(jobDir(id), 'job.json');
}

function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}

async function readJob(id) {
  try {
    return JSON.parse(await readFile(jobFile(id), 'utf8'));
  } catch {
    return null;
  }
}

async function writeJob(job) {
  await mkdir(jobDir(job.id), { recursive: true });
  await writeFile(jobFile(job.id), JSON.stringify(job, null, 2));
}

/** Read the Vision usage counter; a missing or malformed file reads as a fresh month. */
export async function readVisionUsage() {
  const month = currentMonth();
  try {
    const raw = JSON.parse(await readFile(USAGE_FILE, 'utf8'));
    if (
      raw &&
      typeof raw === 'object' &&
      raw.month === month &&
      Number.isInteger(raw.used) &&
      raw.used >= 0
    ) {
      return { month, used: raw.used };
    }
  } catch {
    // Missing/corrupt counter: start fresh (never fail the search for it).
  }
  return { month, used: 0 };
}

async function writeVisionUsage(usage) {
  await mkdir(path.dirname(USAGE_FILE), { recursive: true });
  await writeFile(USAGE_FILE, JSON.stringify(usage));
}

/**
 * Increment the monthly Vision counter. Called on EVERY Vision call,
 * including failures that reached Google — the increment runs in the
 * finally around the fetch, so a network failure after the request went
 * out still counts (over-counting is the safe direction for a billing
 * guard; under-counting could bill). Exported for the unit test.
 */
export async function incrementVisionUsage() {
  const usage = await readVisionUsage();
  usage.used += 1;
  await writeVisionUsage(usage);
  return usage;
}

// --- SSRF guard: public URLs only ---------------------------------------
// IPv4 ranges that are never a public web host. (The 198.18.0.0/15
// benchmark range is included: the cell gateway answers fake DNS inside
// it, so it is never a real image host either.)
function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 0) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 192 && b === 0) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIPv6(ip) {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (lower.startsWith('ff')) return true;
  return false;
}

function isPrivateAddress(ip) {
  const family = isIP(ip);
  if (family === 4) return isPrivateIPv4(ip);
  if (family === 6) return isPrivateIPv6(ip);
  return true;
}

const dnsLookup = (hostname) =>
  new Promise((resolve, reject) => {
    dnsLookupCallback(hostname, { all: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve(addresses);
    });
  });

/**
 * True only for a public http(s) URL: http/https scheme, no credentials,
 * a non-local hostname, and every resolved address public. Fail closed:
 * an unresolvable hostname or a literal private IP is not public.
 * The lookup is injectable so tests never touch real DNS.
 */
export async function isPublicImageUrl(urlString, { lookup = dnsLookup } = {}) {
  let url;
  try {
    url = new URL(urlString);
  } catch {
    return false;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost')) return false;
  if (isIP(host)) return !isPrivateAddress(host);
  let addresses;
  try {
    addresses = await lookup(host);
  } catch {
    return false;
  }
  if (!Array.isArray(addresses) || addresses.length === 0) return false;
  return addresses.every(
    (entry) => entry && typeof entry.address === 'string' && !isPrivateAddress(entry.address),
  );
}

// --- Result mapping ------------------------------------------------------

function cleanUrl(value) {
  return typeof value === 'string' && /^https?:\/\//.test(value) ? value : null;
}

/**
 * Map a Vision `webDetection` object to capped, deduped matches plus the
 * best-guess labels. Pages first (they name the source), then visually
 * similar images. Never returns raw image bytes. Exported for the test,
 * which feeds a real-shaped Vision payload.
 */
export function mapVisionWebDetection(webDetection) {
  const matches = [];
  const seen = new Set();
  const push = (match) => {
    if (matches.length >= MAX_RESULTS) return;
    const key = match.pageUrl ?? match.imageUrl ?? '';
    if (!key || seen.has(key)) return;
    seen.add(key);
    matches.push(match);
  };
  const pages = Array.isArray(webDetection?.pagesWithMatchingImages)
    ? webDetection.pagesWithMatchingImages
    : [];
  for (const page of pages) {
    const pageUrl = cleanUrl(page?.url);
    if (!pageUrl) continue;
    push({
      engine: 'vision',
      kind: 'page',
      pageUrl,
      pageTitle: typeof page?.pageTitle === 'string' ? page.pageTitle : null,
      imageUrl: null,
      similarity: null,
    });
  }
  const similar = Array.isArray(webDetection?.visuallySimilarImages)
    ? webDetection.visuallySimilarImages
    : [];
  for (const image of similar) {
    const imageUrl = cleanUrl(image?.url);
    if (!imageUrl) continue;
    push({
      engine: 'vision',
      kind: 'similar',
      pageUrl: null,
      pageTitle: null,
      imageUrl,
      similarity: null,
    });
  }
  const labels = Array.isArray(webDetection?.bestGuessLabels)
    ? webDetection.bestGuessLabels
        .map((entry) => (typeof entry?.label === 'string' ? entry.label : null))
        .filter(Boolean)
        .slice(0, 10)
    : [];
  return { matches, labels };
}

/**
 * Map a SauceNAO JSON payload to matches with similarity scores, best
 * first. `ext_urls` names the source page; the header thumbnail is kept
 * for the panel. Exported for the test, which feeds a real-shaped
 * SauceNAO payload.
 */
export function mapSauceNaoResults(payload) {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const matches = [];
  for (const entry of results) {
    if (matches.length >= MAX_RESULTS) break;
    const pageUrl = cleanUrl(entry?.data?.ext_urls?.[0]);
    if (!pageUrl) continue;
    const similarity = Number.parseFloat(entry?.header?.similarity);
    matches.push({
      engine: 'saucenao',
      kind: 'match',
      pageUrl,
      pageTitle:
        typeof entry?.data?.title === 'string'
          ? entry.data.title
          : typeof entry?.data?.source === 'string'
            ? entry.data.source
            : null,
      imageUrl: cleanUrl(entry?.header?.thumbnail),
      similarity: Number.isFinite(similarity) ? similarity : null,
    });
  }
  matches.sort((a, b) => (b.similarity ?? -1) - (a.similarity ?? -1));
  return matches;
}

// --- Upstream calls ------------------------------------------------------

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function callVision({ image, key }) {
  // The key travels only as the ?key= query param. It is never logged,
  // never echoed into a response, and this function never logs the URL.
  const url = `${VISION_URL}?key=${encodeURIComponent(key)}`;
  let response;
  try {
    response = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        requests: [
          {
            image,
            features: [{ type: 'WEB_DETECTION' }],
          },
        ],
      }),
    });
  } finally {
    // Every call that was attempted counts, including failures that
    // reached Google — see incrementVisionUsage.
    await incrementVisionUsage().catch(() => {});
  }
  if (!response.ok) {
    const error = new Error('vision_failed');
    error.status = response.status;
    throw error;
  }
  const payload = await response.json().catch(() => null);
  const webDetection = payload?.responses?.[0]?.webDetection ?? null;
  if (!webDetection || typeof webDetection !== 'object') {
    throw new Error('vision_failed');
  }
  return mapVisionWebDetection(webDetection);
}

async function callSauceNao({ imageUrl, key }) {
  const url =
    `${SAUCENAO_URL}?output_type=2&api_key=${encodeURIComponent(key)}` +
    `&db=999&url=${encodeURIComponent(imageUrl)}`;
  const response = await fetchWithTimeout(url, { method: 'GET' });
  if (!response.ok) {
    const error = new Error('saucenao_failed');
    error.status = response.status;
    throw error;
  }
  const payload = await response.json().catch(() => null);
  if (!payload || typeof payload !== 'object') throw new Error('saucenao_failed');
  return mapSauceNaoResults(payload);
}

// --- Job runner ----------------------------------------------------------

async function runJob(job, input) {
  const visionKey = process.env.GOOGLE_VISION_API_KEY || '';
  const sauceKey = process.env.SAUCENAO_API_KEY || '';
  const sources = {
    vision: visionKey ? 'pending' : 'unavailable',
    saucenao: 'unavailable',
  };
  let tmpPath = null;
  try {
    let visionImage;
    if (input.type === 'upload') {
      // SauceNAO's documented endpoint takes a URL, so uploads skip it.
      sources.saucenao = 'skipped_uploads';
      const ext =
        input.mime === 'image/png'
          ? 'png'
          : input.mime === 'image/webp'
            ? 'webp'
            : 'jpg';
      await mkdir(TMP_DIR, { recursive: true });
      tmpPath = path.join(TMP_DIR, `${randomUUID()}.${ext}`);
      await writeFile(tmpPath, input.bytes);
      const content = (await readFile(tmpPath)).toString('base64');
      visionImage = { content };
    } else {
      visionImage = { source: { imageUri: input.imageUrl } };
      if (sauceKey) sources.saucenao = 'pending';
    }

    let visionMatches = [];
    let labels = [];
    if (visionKey) {
      try {
        const mapped = await callVision({ image: visionImage, key: visionKey });
        visionMatches = mapped.matches;
        labels = mapped.labels;
        sources.vision = 'done';
      } catch {
        sources.vision = 'error';
      }
    }

    let sauceMatches = [];
    if (sources.saucenao === 'pending') {
      try {
        sauceMatches = await callSauceNao({ imageUrl: input.imageUrl, key: sauceKey });
        sources.saucenao = 'done';
      } catch {
        sources.saucenao = 'error';
      }
    }

    const results = [...visionMatches, ...sauceMatches].slice(0, MAX_RESULTS);
    const usage = await readVisionUsage();
    const done = {
      ...job,
      status:
        results.length > 0 || sources.vision === 'done' || sources.saucenao === 'done'
          ? 'done'
          : 'error',
      finishedAt: new Date().toISOString(),
      results,
      labels,
      sources,
      usage: { month: usage.month, used: usage.used, limit: VISION_MONTHLY_LIMIT },
      error:
        results.length > 0 || sources.vision === 'done' || sources.saucenao === 'done'
          ? null
          : 'reverse_image_failed',
    };
    await writeJob(done).catch(() => {});
  } catch {
    await writeJob({
      ...job,
      status: 'error',
      finishedAt: new Date().toISOString(),
      sources,
      error: 'reverse_image_failed',
    }).catch(() => {});
  } finally {
    // The uploaded image is never stored: deleted whatever happened.
    if (tmpPath) await rm(tmpPath, { force: true }).catch(() => {});
    if (currentJobId === job.id) currentJobId = null;
  }
}

export function osintReverseImageProxy() {
  async function startJob(input) {
    if (currentJobId) {
      const running = await readJob(currentJobId);
      if (running && running.status === 'running') {
        return { busy: true, jobId: currentJobId };
      }
      currentJobId = null;
    }
    const id = randomUUID();
    const job = {
      id,
      tool: 'reverse-image',
      inputType: input.type,
      imageUrl: input.type === 'url' ? input.imageUrl : null,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: [],
      labels: [],
      sources: { vision: 'pending', saucenao: 'pending' },
      usage: null,
      error: null,
    };
    currentJobId = id;
    await writeJob(job);
    void runJob(job, input);
    return { busy: false, job };
  }

  async function handler(req, res) {
    const json = (status, value) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      if (req.method === 'POST' && parts.length === 0) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > MAX_REQUEST_BYTES) return json(413, { error: 'image_too_large' });
          chunks.push(chunk);
        }
        let payload;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return json(400, { error: 'invalid_json' });
        }
        const hasImage = typeof payload?.image === 'string';
        const hasUrl = typeof payload?.image_url === 'string';
        if (hasImage === hasUrl) {
          return json(400, { error: 'invalid_image' });
        }
        let input;
        if (hasImage) {
          const image = payload.image;
          if (!image.startsWith('data:image/')) {
            return json(400, { error: 'invalid_image' });
          }
          const [header, base64] = image.split(',', 2);
          const mime = header?.slice(5, header.indexOf(';')) ?? '';
          if (!ALLOWED_MIME.has(mime) || !base64) {
            return json(400, { error: 'unsupported_image_type' });
          }
          const bytes = Buffer.from(base64, 'base64');
          if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) {
            return json(413, { error: 'image_too_large' });
          }
          input = { type: 'upload', mime, bytes };
        } else {
          const imageUrl = payload.image_url.trim();
          if (imageUrl.length === 0 || imageUrl.length > 2048) {
            return json(400, { error: 'invalid_image_url' });
          }
          if (!(await isPublicImageUrl(imageUrl))) {
            return json(400, { error: 'image_url_not_public' });
          }
          input = { type: 'url', imageUrl };
        }
        const visionKey = process.env.GOOGLE_VISION_API_KEY || '';
        const sauceKey = process.env.SAUCENAO_API_KEY || '';
        // SauceNAO-only mode (Vision key missing, SauceNAO key present)
        // runs for URL inputs; uploads have no engine without Vision.
        if (!visionKey && (!sauceKey || input.type === 'upload')) {
          return json(503, { error: 'vision_unavailable' });
        }
        if (visionKey) {
          const usage = await readVisionUsage();
          if (usage.used >= VISION_MONTHLY_LIMIT) {
            return json(503, { error: 'vision_quota_exhausted' });
          }
        }
        const started = await startJob(input);
        if (started.busy) {
          return json(409, { error: 'reverse_image_busy', jobId: started.jobId });
        }
        return json(202, { job: started.job });
      }
      if (req.method === 'GET' && parts.length === 1 && parts[0] === 'status') {
        const usage = await readVisionUsage();
        return json(200, {
          visionAvailable: Boolean(process.env.GOOGLE_VISION_API_KEY),
          saucenaoAvailable: Boolean(process.env.SAUCENAO_API_KEY),
          usage: { month: usage.month, used: usage.used, limit: VISION_MONTHLY_LIMIT },
        });
      }
      if (req.method === 'GET' && parts.length === 1) {
        const job = await readJob(parts[0]);
        if (!job) return json(404, { error: 'job_not_found' });
        // No child process backs this job: a 'running' job this process
        // does not own (e.g. left by a pre-restart process) is interrupted.
        if (job.status === 'running' && job.id !== currentJobId) {
          job.status = 'interrupted';
          await writeJob(job);
        }
        return json(200, { job });
      }
      if (req.method === 'GET' && parts.length === 0) {
        const ids = await readdir(JOBS_DIR).catch(() => []);
        const jobs = [];
        for (const id of ids) {
          const job = await readJob(id);
          // Per-tool lists: the shared jobs dir holds every tool's jobs;
          // only this tool's own jobs are listed (P0 Fix 1).
          if (job && job.tool === 'reverse-image') jobs.push(job);
        }
        jobs.sort((a, b) =>
          String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')),
        );
        return json(200, { jobs: jobs.slice(0, 10) });
      }
      return json(404, { error: 'not_found' });
    } catch {
      return json(500, { error: 'reverse_image_unavailable' });
    }
  }

  return {
    name: 'osint-reverse-image',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/reverse-image', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/reverse-image', handler);
    },
  };
}
