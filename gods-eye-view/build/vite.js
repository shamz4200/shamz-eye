import { statSync } from 'node:fs';
import {
  brotliCompressSync,
  constants as zlibConstants,
  gzipSync,
} from 'node:zlib';
import { resolve, sep } from 'node:path';
import { applicationHtmlPlugin } from './application-html.js';
import cesium from 'vite-plugin-cesium';
import { DEFAULT_ALLOWED_HOSTS, hostCheckPlugin } from './allowedHosts.js';
import { embedFramingPlugin } from './embed-framing.js';
import { panelBuildPlugin } from './panel.js';

/**
 * Content-Security-Policy for every document the dev/preview server serves.
 * No inline script is permitted, and the only foreign script origins are the
 * three that the Bhote Koshi event's embedded media needs (YouTube, Facebook
 * and X), which frame-src matches for their players and posts. 'unsafe-eval' is
 * required: Knockout (bundled inside @cesium/widgets) resolves the global
 * object with `(0, eval)("this")` at module load, and without it the Cesium
 * widget never initializes (verified in headless Chrome). It also covers
 * Cesium's WASM decoders. `blob:` is required in the built app: Cesium's
 * bundled workers bootstrap through `importScripts(blob:...)`, which a worker
 * checks against script-src (the dev server loads them by URL instead).
 * Widen any other directive only for a real violation.
 */
export const BROWSER_CSP = [
  "default-src 'self'",
  // The Bhote Koshi event's embedded media: the YouTube player API, the
  // Facebook video SDK and X's post widget (src/data/bhoteKoshiEmbeddedMedia.js);
  // and the Maps JavaScript API that Street Level's Google Street View runs on.
  "script-src 'self' 'unsafe-eval' blob: https://www.youtube.com https://connect.facebook.net https://platform.twitter.com https://maps.googleapis.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' blob: https:",
  "connect-src 'self' blob: data: https: wss: ws:",
  "worker-src 'self' blob:",
  "child-src 'self' blob:",
  // The same media's players and posts, which load in frames; and the
  // Reading council travel-information page the worldwide build embeds
  // (reading-travelinfo.co.uk, added 2026-12-06 for the verified CSP
  // violation "Framing 'https://reading-travelinfo.co.uk/' violates ...
  // frame-src" — a narrow, named origin only, per the layer-test fix).
  "frame-src 'self' blob: https://www.youtube-nocookie.com https://www.youtube.com https://www.facebook.com https://platform.twitter.com https://reading-travelinfo.co.uk",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Response headers shared by the dev and preview servers. */
export const BROWSER_HEADERS = Object.freeze({
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': BROWSER_CSP,
  // Responses are only ever used as the type the server declares.
  'X-Content-Type-Options': 'nosniff',
});

/**
 * Content-Security-Policy for every `/api` response. API routes return data,
 * never a document, so a response opened directly in a tab gets no origin and
 * can load nothing.
 */
export const API_CSP = "default-src 'none'; sandbox";

/** Response headers every `/api` response carries. */
export const API_HEADERS = Object.freeze({
  'Content-Security-Policy': API_CSP,
  'X-Content-Type-Options': 'nosniff',
});

/**
 * Whether a request reaches an `/api` mount, by the router's own rule: the
 * prefix compared without case and followed by the end, `/` or `.`. The router
 * reads an absolute-form target's path without resolving dot segments, so the
 * path is taken here the same way (scheme and authority dropped, backslashes as
 * slashes), alongside the raw and the fully parsed path; any match counts.
 */
function isApiPath(url) {
  const raw = String(url || '/');
  const target = raw
    .trim()
    .split(/[?#]/, 1)[0]
    .replace(/\\/g, '/')
    .replace(/^[a-z][a-z0-9+.-]*:(?:\/\/[^/]*)?/i, '');
  let parsed = '';
  try {
    parsed = new URL(raw, 'http://localhost').pathname;
  } catch {
    /* the unparsed paths still decide */
  }
  return [raw.split(/[?#]/, 1)[0], target, parsed].some((path) =>
    /^\/api(?:$|[/.])/i.test(path),
  );
}

/**
 * Vite plugin that sets API_HEADERS on every API response before any other
 * middleware runs, so success, error, partial, refused and unknown-route
 * answers all carry them. Vite's `server.headers` and `preview.headers` only
 * reach the documents and assets Vite serves itself. A route may still add
 * headers; a route's own Content-Security-Policy is sent as an additional
 * policy, which can only restrict further, never replace this one.
 */
export function apiResponseHeadersPlugin() {
  const install = (server) => {
    server.middlewares.use((req, res, next) => {
      if (!isApiPath(req.url)) return next();
      for (const [name, value] of Object.entries(API_HEADERS))
        res.setHeader(name, value);
      const setHeader = res.setHeader.bind(res);
      res.setHeader = (name, value) =>
        String(name).toLowerCase() === 'content-security-policy' &&
        String(value) !== API_CSP
          ? setHeader(name, `${API_CSP}, ${value}`)
          : setHeader(name, value);
      next();
    });
  };
  return {
    name: 'api-response-headers',
    enforce: 'pre',
    configureServer: install,
    configurePreviewServer: install,
  };
}

/**
 * Cache-Control for content-hashed build assets served by the preview
 * server. Every file Vite emits under /assets/ carries a content hash in
 * its name, so a new build changes the URL and the old one can be cached
 * for a year. The preview server otherwise answers `no-cache` for
 * everything (mobile-audit.md Q4), which makes a returning phone
 * revalidate the 3.78 MB bundle on every visit. `index.html`, the
 * unhashed /cesium/ files and the public files at the dist root keep the
 * preview server's default, so a redeploy is picked up immediately. A
 * 404 under /assets/ carries the same header; that is harmless because
 * the URL is content-addressed — a hash that misses in this deploy will
 * never exist in a later one either.
 */
export const IMMUTABLE_ASSET_CACHE_CONTROL =
  'public, max-age=31536000, immutable';

/**
 * Whether a request is for a content-hashed build asset: anything under
 * /assets/ (the query string and fragment are ignored). public/ files
 * are copied to the dist root, never under /assets/, so everything here
 * is build output and carries a hash.
 */
export function isImmutableAssetPath(url) {
  const path = String(url || '')
    .trim()
    .split(/[?#]/, 1)[0]
    .replace(/\\/g, '/');
  return /^\/assets\/.+/.test(path);
}

/**
 * Vite plugin that gives hashed /assets/* files immutable caching on the
 * preview server — the server Render runs (`vite preview`). It runs after
 * the Host check, so a refused Host never gets a cacheable answer, and
 * before the static-file middleware: Vite's preview `send` keeps any
 * Cache-Control already set on the response, so the immutable value
 * survives instead of the default `no-cache`. The header is set only
 * when the file actually exists in the preview output directory, so a
 * missing asset (which the SPA fallback answers with index.html) never
 * gets cached as an asset. The dev server is untouched (it serves
 * transformed modules, not the built assets).
 */
export function immutableAssetCachePlugin() {
  const install = (server) => {
    const assetsDir = resolve(
      server.config.root,
      server.config.build.outDir,
      'assets',
    );
    server.middlewares.use((req, res, next) => {
      if (!isImmutableAssetPath(req.url)) return next();
      let pathname;
      try {
        pathname = decodeURIComponent(
          String(req.url).trim().split(/[?#]/, 1)[0].replace(/\\/g, '/'),
        );
      } catch {
        return next();
      }
      const absolute = resolve(assetsDir, `.${pathname.slice('/assets'.length)}`);
      if (!absolute.startsWith(`${assetsDir}${sep}`)) return next();
      let stats;
      try {
        stats = statSync(absolute);
      } catch {
        return next();
      }
      if (!stats.isFile()) return next();
      res.setHeader('Cache-Control', IMMUTABLE_ASSET_CACHE_CONTROL);
      next();
    });
  };
  return {
    name: 'immutable-asset-cache',
    enforce: 'pre',
    configurePreviewServer: install,
  };
}


/**
 * Cache-Control for unhashed static files in the preview output (the
 * /cesium/ tree and public images/models/fonts). These change only on a
 * redeploy, and the document that references them stays `no-cache`, so a
 * one-day cache cuts repeat-visit bandwidth (Cesium.js alone is 5.7 MB)
 * while a redeploy is still picked up within a day at worst. Hashed
 * /assets/ files keep the stronger immutable rule above and are excluded
 * here so this never overwrites it.
 */
export const STATIC_CACHE_CONTROL = 'public, max-age=86400';

const STATIC_CACHE_EXTENSIONS =
  /\.(?:png|jpe?g|webp|gif|svg|ico|glb|gltf|wasm|woff2?)$/i;

/** Whether a preview path is an unhashed static file worth a day cache. */
export function isStaticCachePath(url) {
  const path = String(url || '')
    .trim()
    .split(/[?#]/, 1)[0]
    .replace(/\\/g, '/');
  if (/^\/assets\//.test(path) || /^\/api(?:$|[/.])/i.test(path))
    return false;
  return /^\/cesium\/.+/.test(path) || STATIC_CACHE_EXTENSIONS.test(path);
}

/**
 * Vite plugin that gives unhashed static files a one-day cache on the
 * preview server. Like the immutable-asset plugin it only sets the header
 * when the file actually exists in the output directory, so SPA-fallback
 * documents never get cached as static files. Preview only.
 */
export function staticCachePlugin() {
  const install = (server) => {
    const outDir = resolve(server.config.root, server.config.build.outDir);
    server.middlewares.use((req, res, next) => {
      if (!isStaticCachePath(req.url)) return next();
      let pathname;
      try {
        pathname = decodeURIComponent(
          String(req.url).trim().split(/[?#]/, 1)[0].replace(/\\/g, '/'),
        );
      } catch {
        return next();
      }
      const absolute = resolve(outDir, `.${pathname}`);
      if (!absolute.startsWith(`${outDir}${sep}`)) return next();
      let stats;
      try {
        stats = statSync(absolute);
      } catch {
        return next();
      }
      if (!stats.isFile()) return next();
      res.setHeader('Cache-Control', STATIC_CACHE_CONTROL);
      next();
    });
  };
  return {
    name: 'static-cache',
    enforce: 'pre',
    configurePreviewServer: install,
  };
}

/** Smallest body worth compressing; below this the header costs more. */
export const COMPRESSION_MIN_BYTES = 1024;

/** Largest body buffered for compression; larger answers stream raw. */
export const COMPRESSION_MAX_BYTES = 20 * 1024 * 1024;

const COMPRESSIBLE_CONTENT_TYPES = new Set([
  'text/html',
  'text/css',
  'text/javascript',
  'application/javascript',
  'application/json',
  'application/geo+json',
  'application/manifest+json',
  'application/xml',
  'text/xml',
  'text/plain',
  'image/svg+xml',
]);

/** Whether a Content-Type is text-like enough that compression pays. */
export function isCompressibleContentType(contentType) {
  const type = String(contentType || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  return COMPRESSIBLE_CONTENT_TYPES.has(type);
}

/**
 * Pick a content encoding from an Accept-Encoding header: brotli first
 * (smallest for the multi-MB bundle), then gzip. A `q=0` refusal is
 * honoured; anything else (including `*`) does not opt in by itself.
 */
export function pickContentEncoding(header) {
  const accepted = new Map();
  for (const part of String(header || '').split(',')) {
    const [name, ...params] = part.trim().split(';');
    if (!name) continue;
    let quality = 1;
    for (const param of params) {
      const match = /^q=([0-9.]+)$/.exec(param.trim());
      if (match) quality = Number(match[1]);
    }
    accepted.set(name.trim().toLowerCase(), quality);
  }
  if (accepted.get('br') > 0) return 'br';
  if (accepted.get('gzip') > 0) return 'gzip';
  return null;
}

function compressBody(body, encoding, quality) {
  return encoding === 'br'
    ? brotliCompressSync(body, {
        params: { [zlibConstants.BROTLI_PARAM_QUALITY]: quality },
      })
    : gzipSync(body, { level: 6 });
}

/**
 * Vite plugin that compresses text-like preview responses (the server
 * Render runs). Vite already gzips static files there, but provider
 * (API) answers end before that middleware and went out identity
 * (/api/cctv/sources ~209 KB, /api/osint/framework ~111 KB per visitor),
 * and nothing offered brotli (Cesium.js 5.7 MB identity, 1.70 MB gzip,
 * 1.52 MB brotli). Compressed static variants are cached in memory
 * keyed by URL + encoding and validated against the origin ETag, so the
 * CPU cost is paid once per file per deploy, not per visitor.
 *
 * Safety rails: GET only; never a Range answer, an already-encoded body,
 * a non-200, a streaming/media type (video, audio, images, SSE are not
 * in the allowlist), a `no-transform` response, or a body outside
 * 1 KB..20 MB (larger answers flush through raw). The ETag gains an
 * encoding suffix and Vary is set, so shared caches never serve a brotli
 * body to a gzip-only client; the suffix is stripped from incoming
 * If-None-Match so origin 304 revalidation keeps working. Preview only:
 * the dev server serves transformed modules and HMR traffic.
 */
export function compressionPlugin() {
  const cache = new Map();
  let cacheBytes = 0;
  const CACHE_MAX_ENTRIES = 64;
  const CACHE_MAX_BYTES = 64 * 1024 * 1024;
  const install = (server) => {
    server.middlewares.use((req, res, next) => {
      const encoding =
        req.method === 'GET' && !req.headers.range
          ? pickContentEncoding(req.headers['accept-encoding'])
          : null;
      if (!encoding) return next();
      // Vite's preview server already gzips static files, but provider
      // (API) answers end before that middleware and went out identity,
      // and nothing offered brotli. When brotli is chosen, hide
      // Accept-Encoding downstream so static files arrive identity and
      // this plugin brotli-compresses them; gzip-only clients keep the
      // downstream gzip for static files and get gzip here for APIs.
      if (encoding === 'br') delete req.headers['accept-encoding'];
      const ifNoneMatch = req.headers['if-none-match'];
      if (ifNoneMatch)
        req.headers['if-none-match'] = String(ifNoneMatch).replace(
          /-(?:br|gzip)"/g,
          '"',
        );
      const chunks = [];
      let total = 0;
      let passthrough = false;
      const write = res.write.bind(res);
      const end = res.end.bind(res);
      const flushHeaders = res.flushHeaders?.bind(res);
      const writeHead = res.writeHead.bind(res);
      let headersSentByUs = false;
      // Node's implicit-header path calls this.writeHead, which is the
      // interceptor below, so the real header line must be sent through
      // the saved original before the first real write/end.
      const sendHeaders = () => {
        if (headersSentByUs || res.headersSent) return;
        headersSentByUs = true;
        writeHead(res.statusCode);
      };
      // Hold writeHead back: Node marks headers sent the moment it is
      // called, which would block adding Content-Encoding at end time.
      // Status and headers are recorded instead; the implicit header on
      // the first real write/end sends exactly the same line and fields.
      res.writeHead = (statusCode, ...args) => {
        res.statusCode = statusCode;
        const headers = args.find(
          (arg) => arg && typeof arg === 'object',
        );
        if (Array.isArray(headers)) {
          for (let i = 0; i + 1 < headers.length; i += 2)
            res.setHeader(headers[i], headers[i + 1]);
        } else if (headers) {
          for (const [name, value] of Object.entries(headers))
            if (value !== undefined) res.setHeader(name, value);
        }
        return res;
      };
      if (flushHeaders)
        res.flushHeaders = () => {
          if (!passthrough) flushRaw();
          flushHeaders();
        };
      const flushRaw = () => {
        passthrough = true;
        sendHeaders();
        for (const chunk of chunks) write(chunk);
        chunks.length = 0;
      };
      res.write = (chunk, chunkEncoding, callback) => {
        if (passthrough) return write(chunk, chunkEncoding, callback);
        const buffer = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk, typeof chunkEncoding === 'string' ? chunkEncoding : undefined);
        chunks.push(buffer);
        total += buffer.length;
        if (total > COMPRESSION_MAX_BYTES) flushRaw();
        const done = typeof chunkEncoding === 'function' ? chunkEncoding : callback;
        done?.();
        return true;
      };
      res.end = (chunk, chunkEncoding, callback) => {
        if (passthrough) return end(chunk, chunkEncoding, callback);
        const done = typeof chunkEncoding === 'function' ? chunkEncoding : callback;
        if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') {
          const buffer = Buffer.isBuffer(chunk)
            ? chunk
            : Buffer.from(chunk, typeof chunkEncoding === 'string' ? chunkEncoding : undefined);
          chunks.push(buffer);
          total += buffer.length;
        }
        const body = Buffer.concat(chunks, total);
        const cacheControl = String(res.getHeader('cache-control') || '');
        const compressible =
          res.statusCode === 200 &&
          !res.headersSent &&
          total >= COMPRESSION_MIN_BYTES &&
          total <= COMPRESSION_MAX_BYTES &&
          !res.getHeader('content-encoding') &&
          !res.getHeader('content-range') &&
          !/no-transform/i.test(cacheControl) &&
          isCompressibleContentType(res.getHeader('content-type'));
        if (!compressible) { sendHeaders(); return end(body, done); }
        const isApi = isApiPath(req.url);
        const etag = res.getHeader('etag');
        const cacheKey = !isApi && etag ? `${req.url}\n${encoding}` : null;
        let compressed = null;
        if (cacheKey) {
          const hit = cache.get(cacheKey);
          if (hit && hit.etag === etag) compressed = hit.body;
        }
        if (!compressed) {
          compressed = compressBody(body, encoding, isApi ? 4 : 5);
          if (cacheKey && compressed.length < body.length) {
            const previous = cache.get(cacheKey);
            if (previous) cacheBytes -= previous.body.length;
            cache.set(cacheKey, { etag, body: compressed });
            cacheBytes += compressed.length;
            while (
              cache.size > CACHE_MAX_ENTRIES ||
              cacheBytes > CACHE_MAX_BYTES
            ) {
              const oldest = cache.keys().next().value;
              if (oldest === undefined) break;
              cacheBytes -= cache.get(oldest).body.length;
              cache.delete(oldest);
            }
          }
        }
        if (compressed.length >= body.length) { sendHeaders(); return end(body, done); }
        res.setHeader('Content-Encoding', encoding);
        res.setHeader('Content-Length', compressed.length);
        const vary = String(res.getHeader('vary') || '');
        if (!/accept-encoding/i.test(vary))
          res.setHeader('Vary', vary ? `${vary}, Accept-Encoding` : 'Accept-Encoding');
        if (etag)
          res.setHeader('ETag', String(etag).replace(/"$/, `-${encoding}"`));
        sendHeaders();
        return end(compressed, done);
      };
      next();
    });
  };
  return {
    name: 'response-compression',
    enforce: 'pre',
    configurePreviewServer: install,
  };
}

/** Build browser assets with explicit inputs; never load environment or providers. */
export function createBrowserViteConfig({
  plugins = [],
  publicDir,
  googleApiKey,
  cesiumToken,
  mapillaryToken,
  host = 'localhost',
  port = 4173,
  allowedHosts = DEFAULT_ALLOWED_HOSTS,
  command,
} = {}) {
  return {
    plugins: [
      // First, so every API response, including a Host refusal, carries them.
      apiResponseHeadersPlugin(),
      // Next, so no provider route answers a Host the server does not allow.
      hostCheckPlugin(),
      // Next, so a refused Host never gets a cacheable answer, and the
      // immutable header is set before the preview static middleware.
      immutableAssetCachePlugin(),
      // Next, the one-day cache for unhashed static files (never /assets/).
      staticCachePlugin(),
      // Next, compression wraps every later middleware's response.
      compressionPlugin(),
      cesium(),
      applicationHtmlPlugin(),
      ...plugins,
      embedFramingPlugin(),
      panelBuildPlugin(),
    ],
    ...(publicDir === undefined ? {} : { publicDir }),
    // A production build must not clean the dependency cache a running dev
    // server is still serving optimized module URLs from.
    ...(command === 'build' ? { cacheDir: 'node_modules/.vite-build' } : {}),
    optimizeDeps: {
      // First reached through the SDR worker or a dynamic import. Pre-bundle
      // them at startup so first use cannot invalidate already-transformed
      // URLs with Vite's "Outdated Optimize Dep" 504 response.
      include: [
        '@jtarrio/signals/demod/demodulator.js',
        '@jtarrio/signals/demod/modes.js',
        '@jtarrio/webrtlsdr/rtlsdr.js',
        'egm96-universal',
        // Loaded on demand when the first street-level image opens.
        'mapillary-js',
      ],
    },
    server: {
      host: host || 'localhost',
      port: parseInt(port, 10) || 4173,
      // A wildcard bind only chooses interfaces; it never disables Vite's
      // Host-header check. LAN hostnames are added explicitly (see
      // build/allowedHosts.js); IP addresses are always accepted.
      allowedHosts: [...allowedHosts],
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/ENVIRONMENT'],
      },
      // These headers protect the document containing Provider Settings and
      // give the whole page a real Content-Security-Policy (BROWSER_CSP).
      // Embed-mode documents are framable instead: embed-framing.js rewrites
      // only the frame-ancestors directive and keeps the rest of the policy.
      headers: BROWSER_HEADERS,
    },
    // The preview server serves the same documents, so it carries the same
    // framing + CSP hardening (one constant, no drift).
    preview: { headers: BROWSER_HEADERS },
    define: {
      'import.meta.env.GOOGLE_MAPS_API_KEY': JSON.stringify(googleApiKey),
      'import.meta.env.CESIUM_ION_TOKEN': JSON.stringify(cesiumToken),
      // Mapillary client tokens are public by design (see SECURITY.md).
      'import.meta.env.MAPILLARY_CLIENT_TOKEN': JSON.stringify(
        mapillaryToken ?? '',
      ),
    },
    build: { chunkSizeWarningLimit: 1500 },
  };
}
