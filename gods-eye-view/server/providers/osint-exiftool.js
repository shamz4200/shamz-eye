import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// OSINT photo metadata: run exiftool (12.76, verified 2026-12-05) on an
// uploaded photo and return only the fields Shamz Eye pins on the globe:
// GPS position, capture date, camera make/model, file facts. The photo
// itself is never stored: it is written to a workspace temp file, read
// by exiftool, and deleted in a finally block. No face data is ever
// read, matched, or returned — this tool is metadata only.
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const EXIFTOOL_TIMEOUT_MS = 15_000;
const ALLOWED_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/heic',
  'image/heif',
  'image/webp',
  'image/tiff',
]);

const tmpDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/tmp',
);

function runExiftool(filePath) {
  return new Promise((resolve, reject) => {
    execFile(
      'exiftool',
      ['-j', '-n', '-GPSLatitude', '-GPSLongitude', '-GPSAltitude',
        '-DateTimeOriginal', '-CreateDate', '-Make', '-Model', '-FileName',
        '-MIMEType', '-FileSize', '-ImageWidth', '-ImageHeight', filePath],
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

function pickMetadata(raw) {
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
          : null,
    camera:
      typeof raw?.Make === 'string' || typeof raw?.Model === 'string'
        ? [raw.Make, raw.Model].filter(Boolean).join(' ').trim() || null
        : null,
    pin: hasGps
      ? {
          lat,
          lon,
          altitude: finiteNumber(raw?.GPSAltitude),
        }
      : null,
  };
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
        if (size > MAX_IMAGE_BYTES + 1024) {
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
      const image = payload?.image;
      if (typeof image !== 'string' || !image.startsWith('data:image/')) {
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
      await mkdir(tmpDir, { recursive: true });
      const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
      const filePath = path.join(tmpDir, `${randomUUID()}.${ext}`);
      try {
        await writeFile(filePath, bytes);
        const parsed = await runExiftool(filePath);
        const raw = Array.isArray(parsed) ? parsed[0] : null;
        if (!raw || typeof raw !== 'object') {
          return json(200, { metadata: null, error: 'exiftool_no_output' });
        }
        return json(200, { metadata: pickMetadata(raw), error: null });
      } finally {
        await rm(filePath, { force: true });
      }
    } catch (error) {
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
