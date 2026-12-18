import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// OSINT file metadata: run exiftool (12.76, verified 2026-12-05) on
// uploaded files and return only the fields Shamz Eye pins on the
// globe: GPS position, capture date, camera make/model, file facts.
// Photos, PDFs and videos are all read by the same binary — PDFs
// carry CreateDate/Title/Author, videos carry CreateDate/Duration and
// sometimes GPS. A file itself is never stored: it is written to a
// workspace temp file, read by exiftool, and deleted in a finally
// block. No face data is ever read, matched, or returned — this tool
// is metadata only.
//
// Two shapes: the original single-photo {image} (kept for compat) and
// a batch {files: [dataUrl, ...]} of up to 10 files, answered with
// per-file results.
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 10;
const MAX_BODY_BYTES = MAX_FILES * MAX_FILE_BYTES + 1024;
const EXIFTOOL_TIMEOUT_MS = 15_000;
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
  'image/tiff',
  'application/pdf',
  'video/mp4',
  'video/quicktime',
  'video/x-msvideo',
  'video/x-matroska',
  'video/webm',
]);
const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/webp': 'webp',
  'image/tiff': 'tiff',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-msvideo': 'avi',
  'video/x-matroska': 'mkv',
  'video/webm': 'webm',
};

const tmpDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/tmp',
);

function runExiftool(filePath) {
  return new Promise((resolve, reject) => {
    execFile(
      'exiftool',
      ['-j', '-n', '-GPSLatitude', '-GPSLongitude', '-GPSAltitude',
        '-DateTimeOriginal', '-CreateDate', '-MediaCreateDate', '-Make',
        '-Model', '-FileName', '-MIMEType', '-FileSize', '-ImageWidth',
        '-ImageHeight', '-Duration', '-PageCount', '-Title', '-Author',
        filePath],
      { timeout: EXIFTOOL_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(error);
        try {
          resolve(JSON.parse(stdout));
        } catch {
          reject(new Error('exiftool output was not JSON'));
        }
      },
    );
  });
}

function finiteNumber(value) {
  const n = typeof value === 'string' ? Number(value) : value;
  return Number.isFinite(n) ? n : null;
}

export function pickMetadata(raw) {
  const lat = finiteNumber(raw?.GPSLatitude);
  const lon = finiteNumber(raw?.GPSLongitude);
  const hasGps =
    lat !== null && lon !== null && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180;
  return {
    fileName: typeof raw?.FileName === 'string' ? raw.FileName : null,
    mimeType: typeof raw?.MIMEType === 'string' ? raw.MIMEType : null,
    fileSize: finiteNumber(raw?.FileSize),
    width: finiteNumber(raw?.ImageWidth),
    height: finiteNumber(raw?.ImageHeight),
    dateTaken:
      typeof raw?.DateTimeOriginal === 'string'
        ? raw.DateTimeOriginal
        : typeof raw?.CreateDate === 'string'
          ? raw.CreateDate
          : typeof raw?.MediaCreateDate === 'string'
            ? raw.MediaCreateDate
            : null,
    camera:
      typeof raw?.Make === 'string' || typeof raw?.Model === 'string'
        ? [raw.Make, raw.Model].filter(Boolean).join(' ').trim() || null
        : null,
    duration: finiteNumber(raw?.Duration),
    pages: finiteNumber(raw?.PageCount),
    title: typeof raw?.Title === 'string' ? raw.Title : null,
    author: typeof raw?.Author === 'string' ? raw.Author : null,
    pin: hasGps
      ? {
          lat,
          lon,
          altitude: finiteNumber(raw?.GPSAltitude),
        }
      : null,
  };
}

/** Split a data URL into its MIME type and bytes, or return an error code. */
export function parseDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    return { error: 'invalid_file' };
  }
  const [header, base64] = dataUrl.split(',', 2);
  const mime = header?.slice(5, header.indexOf(';')) ?? '';
  if (!ALLOWED_MIME.has(mime) || !base64) {
    return { error: 'unsupported_file_type' };
  }
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0 || bytes.length > MAX_FILE_BYTES) {
    return { error: 'file_too_large' };
  }
  return { mime, bytes };
}

async function analyseOne(dataUrl) {
  const parsed = parseDataUrl(dataUrl);
  if (parsed.error) return { metadata: null, error: parsed.error };
  await mkdir(tmpDir, { recursive: true });
  const ext = EXT_BY_MIME[parsed.mime] ?? 'bin';
  const filePath = path.join(tmpDir, `${randomUUID()}.${ext}`);
  try {
    await writeFile(filePath, parsed.bytes);
    const result = await runExiftool(filePath);
    const raw = Array.isArray(result) ? result[0] : null;
    if (!raw || typeof raw !== 'object') {
      return { metadata: null, error: 'exiftool_no_output' };
    }
    return { metadata: pickMetadata(raw), error: null };
  } finally {
    await rm(filePath, { force: true });
  }
}

export function osintExiftoolProxy() {
  async function handler(req, res) {
    const json = (status, value) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          return json(413, { error: 'image_too_large' });
        }
        chunks.push(chunk);
      }
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return json(400, { error: 'invalid_json' });
      }
      if (Array.isArray(payload?.files)) {
        // Batch: up to 10 files, answered with per-file results.
        // One bad file fails only itself, never the whole batch.
        const files = payload.files;
        if (files.length === 0 || files.length > MAX_FILES) {
          return json(400, { error: 'too_many_files' });
        }
        const results = [];
        for (const file of files) {
          try {
            results.push(await analyseOne(file));
          } catch {
            results.push({ metadata: null, error: 'exiftool_unavailable' });
          }
        }
        return json(200, { results, error: null });
      }
      // Legacy single-photo shape, kept exactly as before.
      const image = payload?.image;
      if (typeof image !== 'string' || !image.startsWith('data:image/')) {
        return json(400, { error: 'invalid_image' });
      }
      const parsed = parseDataUrl(image);
      if (parsed.error === 'unsupported_file_type') {
        return json(400, { error: 'unsupported_image_type' });
      }
      if (parsed.error) {
        return json(413, { error: 'image_too_large' });
      }
      try {
        return json(200, await analyseOne(image));
      } catch {
        return json(200, { metadata: null, error: 'exiftool_unavailable' });
      }
    } catch {
      return json(200, { metadata: null, error: 'exiftool_unavailable' });
    }
  }

  return {
    name: 'osint-exiftool',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/exiftool', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/exiftool', handler);
    },
  };
}
