import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, inflateSync } from 'node:zlib';
import {
  WWLLN_BAND_COLORS,
  WWLLN_KMZ_MAX_BYTES,
  encodePngRgba,
  extractKmlFromKmz,
  parseWwllnKml,
  renderWwllnPng,
} from './wwlln.js';

/** Minimal ZIP writer: one stored entry and one deflated entry, central
 * directory included, so the extractor is tested against real ZIP layout. */
function zip(entries) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const { name, data, method } of entries) {
    const nameBytes = Buffer.from(name, 'utf-8');
    const payload = method === 8 ? deflateRawSync(data) : data;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0, 6);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(payload.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    local.push(header, nameBytes, payload);
    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    record.writeUInt16LE(20, 6);
    record.writeUInt16LE(0, 8);
    record.writeUInt16LE(method, 10);
    record.writeUInt32LE(payload.length, 20);
    record.writeUInt32LE(data.length, 24);
    record.writeUInt16LE(nameBytes.length, 28);
    record.writeUInt32LE(offset, 42);
    central.push(record, nameBytes);
    offset += 30 + nameBytes.length + payload.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

function kmlPlacemark({ time, lon, lat, residual = 12.5, stations = 7 }) {
  return `<Placemark>
<name>${time} UTC</name>
<description><![CDATA[<ul>
<li>Lat: ${lat}</li>
<li>Lon: ${lon}</li>
<li>Residual: ${residual} us</li>
<li>Stroke detected at ${stations} WWLLN stations</li>
</ul>
]]></description>
<styleUrl>#r1</styleUrl>
<Point>
<coordinates>${lon},${lat},10000</coordinates>
</Point>
</Placemark>`;
}

const NOW = Date.UTC(2026, 11, 8, 3, 50);
const KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <Folder>
    <name>WWLLN Data</name>
${kmlPlacemark({ time: '2026/12/07 20:40', lon: 113.516, lat: -1.013 })}
${kmlPlacemark({ time: '2026/12/07 21:05', lon: -55.78, lat: -2.4711 })}
${kmlPlacemark({ time: '2026/12/07 21:39', lon: -78.6018, lat: 0.2774 })}
  </Folder>
</Document>
</kml>`;

test('extractKmlFromKmz returns the deflated .kml entry and ignores the icon', () => {
  const kmz = zip([
    { name: 'square.png', data: Buffer.from([1, 2, 3]), method: 0 },
    { name: 'lightning_src.kml', data: Buffer.from(KML, 'utf-8'), method: 8 },
  ]);
  assert.equal(extractKmlFromKmz(kmz), KML);
});

test('extractKmlFromKmz reads a stored .kml entry and rejects bad archives', () => {
  const kmz = zip([
    { name: 'doc.kml', data: Buffer.from(KML, 'utf-8'), method: 0 },
  ]);
  assert.equal(extractKmlFromKmz(kmz), KML);
  for (const bad of [
    Buffer.alloc(0),
    Buffer.from('not a zip at all, far too short'),
    Buffer.alloc(WWLLN_KMZ_MAX_BYTES + 1),
    zip([{ name: 'square.png', data: Buffer.from([1]), method: 0 }]),
  ])
    assert.throws(() => extractKmlFromKmz(bad), /invalid_wwlln_kmz/);
  const truncated = zip([
    { name: 'doc.kml', data: Buffer.from(KML, 'utf-8'), method: 8 },
  ]);
  assert.throws(
    () => extractKmlFromKmz(truncated.subarray(0, truncated.length - 10)),
    /invalid_wwlln_kmz/,
  );
});

test('parseWwllnKml derives the hour window, six band ends and per-strike bands', () => {
  const parsed = parseWwllnKml(KML, NOW);
  assert.equal(parsed.windowStart, '2026-12-07T20:40:00.000Z');
  assert.equal(parsed.windowEnd, '2026-12-07T21:40:00.000Z');
  assert.deepEqual(parsed.bandEnds, [
    '2026-12-07T20:50:00.000Z',
    '2026-12-07T21:00:00.000Z',
    '2026-12-07T21:10:00.000Z',
    '2026-12-07T21:20:00.000Z',
    '2026-12-07T21:30:00.000Z',
    '2026-12-07T21:40:00.000Z',
  ]);
  assert.equal(parsed.strikes.length, 3);
  assert.equal(parsed.strikes[0].band, 5);
  assert.equal(parsed.strikes[0].lon, 113.516);
  assert.equal(parsed.strikes[0].residual, 12.5);
  assert.equal(parsed.strikes[0].stations, 7);
  assert.equal(parsed.strikes[1].band, 3);
  assert.equal(parsed.strikes[2].band, 0);
  assert.equal(parsed.skipped, 0);
  assert.equal(parsed.dropped, 0);
});

test('parseWwllnKml skips one malformed placemark but rejects an empty file', () => {
  const mixed = KML.replace(
    kmlPlacemark({ time: '2026/12/07 21:05', lon: -55.78, lat: -2.4711 }),
    '<Placemark><name>no time here</name></Placemark>',
  );
  const parsed = parseWwllnKml(mixed, NOW);
  assert.equal(parsed.strikes.length, 2);
  assert.equal(parsed.skipped, 1);
  for (const bad of [
    '',
    '<kml></kml>',
    KML.replaceAll('2026/12/07', '3026/12/07'),
    KML.replaceAll(/<coordinates>[^<]+<\/coordinates>/g, ''),
  ])
    assert.throws(() => parseWwllnKml(bad, NOW), /invalid_wwlln_kml/);
});

function decodePng(png) {
  assert.deepEqual(
    [...png.subarray(0, 8)],
    [137, 80, 78, 71, 13, 10, 26, 10],
  );
  let offset = 8;
  let width;
  let height;
  const idat = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('ascii', offset + 4, offset + 8);
    if (type === 'IHDR') {
      width = png.readUInt32BE(offset + 8);
      height = png.readUInt32BE(offset + 12);
      assert.equal(png[offset + 17], 6, 'RGBA colour type');
    }
    if (type === 'IDAT')
      idat.push(png.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * 4 + 1;
  assert.equal(raw.length, height * stride);
  const pixels = [];
  for (let y = 0; y < height; y++) {
    assert.equal(raw[y * stride], 0, 'filter 0 per scanline');
    pixels.push(raw.subarray(y * stride + 1, (y + 1) * stride));
  }
  return { width, height, pixels };
}

const pixel = ({ pixels }, x, y) => {
  const row = pixels[y];
  return [row[x * 4], row[x * 4 + 1], row[x * 4 + 2], row[x * 4 + 3]];
};

test('renderWwllnPng paints cumulative strikes in band colours and omits later ones', () => {
  const { strikes } = parseWwllnKml(KML, NOW);
  const bbox = [-180, -90, 180, 90];
  // 360x180: 1px per degree; strike at lon 113.516, lat -1.013 lands near (293, 91).
  const png = renderWwllnPng({
    strikes,
    untilMs: Date.parse('2026-12-07T21:10:00.000Z'),
    bbox,
    width: 360,
    height: 180,
  });
  const decoded = decodePng(png);
  assert.equal(decoded.width, 360);
  assert.equal(decoded.height, 180);
  assert.deepEqual(
    pixel(decoded, 293, 91),
    [...WWLLN_BAND_COLORS[5]],
    'oldest band paints its strike',
  );
  assert.deepEqual(pixel(decoded, 0, 0), [0, 0, 0, 0], 'empty stays transparent');
  const early = decodePng(
    renderWwllnPng({
      strikes,
      untilMs: Date.parse('2026-12-07T20:45:00.000Z'),
      bbox,
      width: 360,
      height: 180,
    }),
  );
  assert.deepEqual(
    pixel(early, 293, 91),
    [...WWLLN_BAND_COLORS[5]],
    'strike at its own minute is included',
  );
  assert.deepEqual(
    pixel(early, 124, 92),
    [0, 0, 0, 0],
    'a 21:05 strike is absent before its minute',
  );
});

test('renderWwllnPng and encodePngRgba reject out-of-range windows and sizes', () => {
  const { strikes } = parseWwllnKml(KML, NOW);
  for (const bad of [
    { strikes, untilMs: Date.parse('2026-12-07T21:40:00.000Z'), bbox: [0, 0, 0, 10], width: 256, height: 256 },
    { strikes, untilMs: Number.NaN, bbox: [-180, -90, 180, 90], width: 256, height: 256 },
    { strikes, untilMs: Date.parse('2026-12-07T21:40:00.000Z'), bbox: [-180, -90, 180, 90], width: 8192, height: 4096 },
  ])
    assert.throws(() => renderWwllnPng(bad), /invalid_wwlln_image/);
  assert.throws(
    () => encodePngRgba(2, 2, new Uint8Array(8)),
    /invalid_wwlln_image/,
  );
  const tiny = encodePngRgba(2, 1, new Uint8Array([1, 2, 3, 4, 0, 0, 0, 0]));
  assert.equal(decodePng(tiny).width, 2);
});
