import test from 'node:test';
import assert from 'node:assert/strict';
import { osintExiftoolProxy, parseDataUrl, pickMetadata } from './osint-exiftool.js';

// Real exiftool runs (12.76, installed on this VM) against tiny fixtures
// generated for this suite — a 1x1 PNG, the same PNG with GPS/camera/date
// written in by exiftool itself, a hand-built one-page PDF, and a 1s
// ffmpeg clip. No file is ever stored: the provider writes to a temp file
// and deletes it. No network, no credits.

const PLAIN_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
// Same 1x1 PNG with GPS 48.8566, 2.3522, altitude 35, DateTimeOriginal
// 2026:01:02 12:00:00, Make TestCam, Model X100.
const GPS_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADHRFWHRNYWtlAFRlc3RDYW2YX/wNAAAACnRFWHRNb2RlbABYMTAwPl4EUAAAAVBlWElmTU0AKgAAAAgACAEPAAIAAAAIAAAAbgEQAAIAAAAFAAAAdgEaAAUAAAABAAAAfAEbAAUAAAABAAAAhAEoAAMAAAABAAIAAAITAAMAAAABAAEAAIdpAAQAAAABAAAAjIglAAQAAAABAAAA4gAAAABUZXN0Q2FtAFgxMDAAAAAAAEgAAAABAAAASAAAAAEABZAAAAcAAAAEMDIzMpADAAIAAAAUAAAAzpEBAAcAAAAEAQIDAKAAAAcAAAAEMDEwMKABAAMAAAAB//8AAAAAAAAyMDI2OjAxOjAyIDEyOjAwOjAwAAAEAAAAAQAAAAQCAwAAAAIABQAAAAMAAAEYAAQABQAAAAMAAAEwAAYABQAAAAEAAAFIAAAAAAAAADAAAAABAAAAMwAAAAEAAAJSAAAAGQAAAAIAAAABAAAAFQAAAAEAAADGAAAAGQAAACMAAAABnqysEgAAAA1JREFUeNpj/M/AUA8ABIUBgISpjCEAAAAASUVORK5CYII=';
// One-page PDF, Title "Test Doc", Author "Shamz", CreateDate 2026:01:02.
const TEST_PDF =
  'JVBERi0xLjQKMSAwIG9iago8PCAvVHlwZSAvQ2F0YWxvZyAvUGFnZXMgMiAwIFIgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL1R5cGUgL1BhZ2VzIC9LaWRzIFszIDAgUl0gL0NvdW50IDEgPj4KZW5kb2JqCjMgMCBvYmoKPDwgL1R5cGUgL1BhZ2UgL1BhcmVudCAyIDAgUiAvTWVkaWFCb3ggWzAgMCA2MTIgNzkyXSA+PgplbmRvYmoKNCAwIG9iago8PCAvVGl0bGUgKFRlc3QgRG9jKSAvQXV0aG9yIChTaGFteikgL0NyZWF0b3IgKHRlc3QpIC9DcmVhdGlvbkRhdGUgKEQ6MjAyNjAxMDIxMjAwMDArMDAnMDAnKSA+PgplbmRvYmoKeHJlZgowIDUKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDA5IDAwMDAwIG4gCjAwMDAwMDAwNTggMDAwMDAgbiAKMDAwMDAwMDExNSAwMDAwMCBuIAowMDAwMDAwMTg2IDAwMDAwIG4gCnRyYWlsZXIKPDwgL1Jvb3QgMSAwIFIgL0luZm8gNCAwIFIgL1NpemUgNSA+PgpzdGFydHhyZWYKMjk3CiUlRU9GCg==';
// 1s 64x64 H.264 clip, MediaCreateDate 2026:01:02 12:00:00, duration 1s.
const TEST_MP4 =
  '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';

function captureHandler() {
  let handler;
  osintExiftoolProxy().configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockReq(body, method = 'POST') {
  const data = Buffer.from(
    typeof body === 'string' ? body : JSON.stringify(body),
    'utf8',
  );
  return {
    method,
    async *[Symbol.asyncIterator]() {
      yield data;
    },
  };
}

function mockRes() {
  return {
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function callHandler(handler, body, method) {
  const res = mockRes();
  await handler(mockReq(body, method), res);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

const pngUrl = (b64) => `data:image/png;base64,${b64}`;
const pdfUrl = (b64) => `data:application/pdf;base64,${b64}`;
const mp4Url = (b64) => `data:video/mp4;base64,${b64}`;

test('pickMetadata returns a GPS pin with altitude and camera', () => {
  const meta = pickMetadata({
    FileName: 'gps.png',
    MIMEType: 'image/png',
    FileSize: 464,
    ImageWidth: 1,
    ImageHeight: 1,
    GPSLatitude: 48.8566,
    GPSLongitude: 2.3522,
    GPSAltitude: 35,
    DateTimeOriginal: '2026:01:02 12:00:00',
    Make: 'TestCam',
    Model: 'X100',
  });
  assert.equal(meta.pin.lat, 48.8566);
  assert.equal(meta.pin.lon, 2.3522);
  assert.equal(meta.pin.altitude, 35);
  assert.equal(meta.dateTaken, '2026:01:02 12:00:00');
  assert.equal(meta.camera, 'TestCam X100');
  assert.equal(meta.mimeType, 'image/png');
});

test('pickMetadata prefers DateTimeOriginal, then CreateDate, then MediaCreateDate', () => {
  assert.equal(
    pickMetadata({ CreateDate: '2026:01:02 12:00:00', MediaCreateDate: '2026:01:03 12:00:00' }).dateTaken,
    '2026:01:02 12:00:00',
  );
  assert.equal(
    pickMetadata({ MediaCreateDate: '2026:01:03 12:00:00' }).dateTaken,
    '2026:01:03 12:00:00',
  );
  assert.equal(pickMetadata({}).dateTaken, null);
});

test('pickMetadata drops an out-of-range GPS pin and keeps the rest', () => {
  const meta = pickMetadata({
    GPSLatitude: 91,
    GPSLongitude: 2.3522,
    Title: 'Test Doc',
    PageCount: 3,
    Duration: 12.5,
  });
  assert.equal(meta.pin, null);
  assert.equal(meta.title, 'Test Doc');
  assert.equal(meta.pages, 3);
  assert.equal(meta.duration, 12.5);
});

test('pickMetadata ignores non-finite numbers', () => {
  const meta = pickMetadata({ FileSize: 'not-a-number', Duration: 'NaN', GPSLatitude: 48, GPSLongitude: 2 });
  assert.equal(meta.fileSize, null);
  assert.equal(meta.duration, null);
  assert.equal(meta.pin.lat, 48);
});

test('parseDataUrl accepts an allowed type and rejects the rest', () => {
  const ok = parseDataUrl(pngUrl(PLAIN_PNG));
  assert.equal(ok.mime, 'image/png');
  assert.equal(ok.bytes.length, 70);
  assert.equal(parseDataUrl('not-a-data-url').error, 'invalid_file');
  assert.equal(parseDataUrl(null).error, 'invalid_file');
  assert.equal(parseDataUrl('data:text/plain;base64,aGk=').error, 'unsupported_file_type');
  assert.equal(parseDataUrl('data:image/png;base64,').error, 'unsupported_file_type');
  assert.equal(parseDataUrl(`data:image/png;base64,${'A'.repeat(14_000_000)}`).error, 'file_too_large');
});

test('legacy single photo returns GPS metadata from the real binary', async () => {
  const { status, body } = await callHandler(captureHandler(), {
    image: pngUrl(GPS_PNG),
  });
  assert.equal(status, 200);
  assert.equal(body.error, null);
  assert.equal(body.metadata.pin.lat, 48.8566);
  assert.equal(body.metadata.pin.lon, 2.3522);
  assert.equal(body.metadata.pin.altitude, 35);
  assert.equal(body.metadata.dateTaken, '2026:01:02 12:00:00');
  assert.equal(body.metadata.camera, 'TestCam X100');
  assert.equal(body.metadata.mimeType, 'image/png');
});

test('legacy single photo without GPS returns metadata and no pin', async () => {
  const { status, body } = await callHandler(captureHandler(), {
    image: pngUrl(PLAIN_PNG),
  });
  assert.equal(status, 200);
  assert.equal(body.error, null);
  assert.equal(body.metadata.pin, null);
  assert.equal(body.metadata.mimeType, 'image/png');
  assert.equal(body.metadata.fileSize, 70);
});

test('batch analyses a photo, a PDF and a video in one run', async () => {
  const { status, body } = await callHandler(captureHandler(), {
    files: [pngUrl(GPS_PNG), pdfUrl(TEST_PDF), mp4Url(TEST_MP4)],
  });
  assert.equal(status, 200);
  assert.equal(body.error, null);
  assert.equal(body.results.length, 3);
  assert.equal(body.results[0].metadata.pin.lat, 48.8566);
  assert.equal(body.results[0].error, null);
  assert.equal(body.results[1].metadata.title, 'Test Doc');
  assert.equal(body.results[1].metadata.author, 'Shamz');
  assert.equal(body.results[1].metadata.pages, 1);
  assert.equal(body.results[1].metadata.dateTaken, '2026:01:02 12:00:00+00:00');
  assert.equal(body.results[1].metadata.mimeType, 'application/pdf');
  assert.equal(body.results[2].metadata.duration, 1);
  assert.equal(body.results[2].metadata.dateTaken, '2026:01:02 12:00:00');
  assert.equal(body.results[2].metadata.mimeType, 'video/mp4');
});

test('batch isolates a bad file instead of failing the whole run', async () => {
  const { status, body } = await callHandler(captureHandler(), {
    files: [pngUrl(PLAIN_PNG), 'data:text/plain;base64,aGk=', pngUrl(GPS_PNG)],
  });
  assert.equal(status, 200);
  assert.equal(body.results.length, 3);
  assert.equal(body.results[0].error, null);
  assert.equal(body.results[1].metadata, null);
  assert.equal(body.results[1].error, 'unsupported_file_type');
  assert.equal(body.results[2].metadata.pin.lat, 48.8566);
});

test('batch rejects empty and oversized file lists', async () => {
  const empty = await callHandler(captureHandler(), { files: [] });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error, 'too_many_files');
  const many = await callHandler(captureHandler(), {
    files: Array.from({ length: 11 }, () => pngUrl(PLAIN_PNG)),
  });
  assert.equal(many.status, 400);
  assert.equal(many.body.error, 'too_many_files');
});

test('legacy shape rejects a non-image data URL', async () => {
  const { status, body } = await callHandler(captureHandler(), {
    image: pdfUrl(TEST_PDF),
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'invalid_image');
});

test('non-POST is 405 and invalid JSON is 400', async () => {
  const get = await callHandler(captureHandler(), {}, 'GET');
  assert.equal(get.status, 405);
  assert.equal(get.body.error, 'method_not_allowed');
  const bad = await callHandler(captureHandler(), '{not json');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'invalid_json');
});
