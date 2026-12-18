import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeCwfisSnapshot,
  normalizeEffisSnapshot,
  normalizeFirePerimeterSnapshot,
} from './records.js';

const ring = [
  [-108.1, 35.2],
  [-108.0, 35.2],
  [-108.0, 35.3],
  [-108.1, 35.2],
];

function feature(overrides = {}) {
  return {
    id: 1,
    geometry: { type: 'Polygon', coordinates: [ring] },
    properties: {
      poly_IncidentName: 'Fixture Fire',
      attr_UniqueFireIdentifier: '2026-NMGNF-000123',
      attr_IncidentSize: 512.5,
      attr_PercentContained: 40,
      attr_POOState: 'US-NM',
      attr_IncidentTypeCategory: 'WF',
      attr_FireDiscoveryDateTime: 1757900000000,
      poly_DateCurrent: 1757950000000,
      attr_FireCause: 'Natural',
      attr_FireBehaviorGeneral: 'Active',
      attr_TotalIncidentPersonnel: 380,
      attr_POOCounty: 'Sandoval',
      attr_EstimatedCostToDate: 4200000,
      attr_IncidentComplexityLevel: 'Type 3 Incident',
      attr_CpxName: 'ROWE CREEK COMPLEX',
      ...overrides.properties,
    },
    ...overrides,
  };
}

test('a valid snapshot yields one row per incident with polygons preserved', () => {
  const rows = normalizeFirePerimeterSnapshot({
    features: [
      feature(),
      feature({
        id: 2,
        geometry: {
          type: 'MultiPolygon',
          coordinates: [[ring], [ring]],
        },
        properties: { attr_UniqueFireIdentifier: '2026-AZASF-000456' },
      }),
    ],
  });
  assert.equal(rows.length, 2);
  assert.deepEqual(rows[0], {
    stableId: '2026-NMGNF-000123',
    source: 'wfigs',
    name: 'Fixture Fire',
    acres: 512.5,
    containedPct: 40,
    state: 'US-NM',
    category: 'WF',
    discoveredTime: 1757900000000,
    updatedTime: 1757950000000,
    cause: 'Natural',
    behavior: 'Active',
    personnel: 380,
    county: 'Sandoval',
    costToDate: 4200000,
    complexity: 'Type 3 Incident',
    complexName: 'ROWE CREEK COMPLEX',
    polygons: [[ring]],
  });
  assert.equal(rows[1].polygons.length, 2);
});

test('a missing unique fire identifier falls back to the feature id', () => {
  const rows = normalizeFirePerimeterSnapshot({
    features: [feature({ properties: { attr_UniqueFireIdentifier: null } })],
  });
  assert.equal(rows[0].stableId, '1');
});

test('optional attributes normalize to null rather than leaking undefined', () => {
  const rows = normalizeFirePerimeterSnapshot({
    features: [
      feature({
        properties: {
          poly_IncidentName: null,
          attr_IncidentSize: null,
          attr_PercentContained: null,
          attr_POOState: null,
          attr_IncidentTypeCategory: null,
          attr_FireDiscoveryDateTime: null,
          poly_DateCurrent: null,
          attr_FireCause: null,
          attr_FireBehaviorGeneral: null,
          attr_TotalIncidentPersonnel: null,
          attr_POOCounty: null,
          attr_EstimatedCostToDate: null,
          attr_IncidentComplexityLevel: null,
          attr_CpxName: null,
        },
      }),
    ],
  });
  assert.deepEqual(
    {
      name: rows[0].name,
      acres: rows[0].acres,
      containedPct: rows[0].containedPct,
      state: rows[0].state,
      category: rows[0].category,
      discoveredTime: rows[0].discoveredTime,
      updatedTime: rows[0].updatedTime,
      cause: rows[0].cause,
      behavior: rows[0].behavior,
      personnel: rows[0].personnel,
      county: rows[0].county,
      costToDate: rows[0].costToDate,
      complexity: rows[0].complexity,
      complexName: rows[0].complexName,
    },
    {
      name: null,
      acres: null,
      containedPct: null,
      state: null,
      category: null,
      discoveredTime: null,
      updatedTime: null,
      cause: null,
      behavior: null,
      personnel: null,
      county: null,
      costToDate: null,
      complexity: null,
      complexName: null,
    },
  );
});

test('a feed that is not a feature collection is rejected as a whole', () => {
  for (const payload of [null, {}, { features: null }, { features: {} }]) {
    assert.equal(normalizeFirePerimeterSnapshot(payload), null);
  }
});

test('an invalid feature is skipped so one bad incident cannot blank the layer', () => {
  const good = feature({
    id: 2,
    properties: { attr_UniqueFireIdentifier: 'good' },
  });
  for (const bad of [
    feature({ geometry: null }),
    feature({ geometry: { type: 'Point', coordinates: [0, 1] } }),
    feature({
      geometry: {
        type: 'Polygon',
        coordinates: [[[Infinity, 35.2], ...ring.slice(1)]],
      },
    }),
    feature({
      geometry: {
        type: 'Polygon',
        coordinates: [[[-200, 35.2], ...ring.slice(1)]],
      },
    }),
    feature({ geometry: { type: 'Polygon', coordinates: [ring.slice(0, 2)] } }),
    feature({ properties: null }),
    feature({ id: null, properties: { attr_UniqueFireIdentifier: null } }),
  ]) {
    const rows = normalizeFirePerimeterSnapshot({ features: [bad, good] });
    assert.equal(rows.length, 1, 'bad feature must be skipped, not fatal');
    assert.equal(rows[0].stableId, 'good');
  }
});

test('a duplicate incident id keeps the first occurrence and skips the rest', () => {
  const rows = normalizeFirePerimeterSnapshot({
    features: [
      feature(),
      feature({
        properties: {
          attr_UniqueFireIdentifier: '2026-NMGNF-000123',
          attr_IncidentSize: 999,
        },
      }),
    ],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].acres, 512.5);
});

test('a perimeter with no rings is skipped rather than rendered empty', () => {
  const rows = normalizeFirePerimeterSnapshot({
    features: [
      feature({ geometry: { type: 'Polygon', coordinates: [] } }),
      feature({ id: 2, properties: { attr_UniqueFireIdentifier: 'other' } }),
    ],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stableId, 'other');
});

const NOW = Date.UTC(2026, 11, 9, 18, 0);

// EFFIS fixture shape is a real live response (maps.wild-fire.eu, 2026-12-09):
// fire_id 11212904, initialdate "2022-08-03 12:29:00", area "197" (hectares).
function effisFeature(overrides = {}) {
  return {
    type: 'Feature',
    properties: {
      id: '11212904',
      fire_id: '11212904',
      initialdate: '2026-12-01 12:29:00',
      finaldate: '2026-12-03 12:38:00',
      area: '197',
      ...overrides.properties,
    },
    geometry: { type: 'Polygon', coordinates: [ring] },
    ...overrides,
  };
}

test('EFFIS perimeters normalize to rows with hectares converted to acres', () => {
  const rows = normalizeEffisSnapshot(
    { type: 'FeatureCollection', features: [effisFeature()] },
    { nowMs: NOW },
  );
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0], {
    stableId: 'effis:11212904',
    source: 'effis',
    name: null,
    acres: 197 * 2.47105,
    containedPct: null,
    state: null,
    category: null,
    discoveredTime: Date.parse('2026-12-01T12:29:00Z'),
    updatedTime: Date.parse('2026-12-03T12:38:00Z'),
    cause: null,
    behavior: null,
    personnel: null,
    county: null,
    costToDate: null,
    complexity: null,
    complexName: null,
    polygons: [[ring]],
  });
});

test('EFFIS drops history outside the trailing year and undated features', () => {
  const rows = normalizeEffisSnapshot(
    {
      type: 'FeatureCollection',
      features: [
        effisFeature(), // 2026-12-01: current
        effisFeature({
          properties: { fire_id: '384188', initialdate: '2012-06-18 01:00:00', area: '160' },
        }),
        effisFeature({
          properties: { fire_id: 'nodate', initialdate: null, area: '10' },
        }),
        effisFeature({
          properties: { fire_id: 'nodate2', initialdate: 'not-a-date', area: '10' },
        }),
      ],
    },
    { nowMs: NOW },
  );
  assert.deepEqual(
    rows.map((row) => row.stableId),
    ['effis:11212904'],
  );
});

test('EFFIS rejects a non-collection and dedupes by fire id', () => {
  assert.equal(normalizeEffisSnapshot({}, { nowMs: NOW }), null);
  assert.equal(normalizeEffisSnapshot(null, { nowMs: NOW }), null);
  const rows = normalizeEffisSnapshot(
    {
      type: 'FeatureCollection',
      features: [effisFeature(), effisFeature()],
    },
    { nowMs: NOW },
  );
  assert.equal(rows.length, 1);
});

// CWFIS fixture is SHAPE-ASSUMED, not a live capture: the CWFIS GeoServer
// WFS returned 502 from this VM when the layer was built, and the M3
// metadata PDF path has moved, so the feature property names are unverified.
// What the test pins is the geometry-first contract: a polygon with a
// GeoServer feature id is a row, display fields are best-effort, and area is
// never guessed from unknown units.
function cwfisFeature(overrides = {}) {
  return {
    type: 'Feature',
    id: 'm3_polygons_current.42',
    properties: {
      fire_name: 'Fixture Lake',
      ...overrides.properties,
    },
    geometry: { type: 'Polygon', coordinates: [ring] },
    ...overrides,
  };
}

test('CWFIS perimeters normalize geometry-first with best-effort fields', () => {
  const rows = normalizeCwfisSnapshot({
    type: 'FeatureCollection',
    features: [cwfisFeature()],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stableId, 'cwfis:m3_polygons_current.42');
  assert.equal(rows[0].source, 'cwfis');
  assert.equal(rows[0].name, 'Fixture Lake');
  assert.equal(rows[0].acres, null);
  assert.equal(rows[0].containedPct, null);
  assert.deepEqual(rows[0].polygons, [[ring]]);
});

test('CWFIS drops features without geometry or without a feature id', () => {
  const rows = normalizeCwfisSnapshot({
    type: 'FeatureCollection',
    features: [
      cwfisFeature(),
      cwfisFeature({ id: null }),
      cwfisFeature({ geometry: null }),
      cwfisFeature({ id: 'm3_polygons_current.43', properties: {} }),
    ],
  });
  // The nameless feature still counts: name is optional, identity is not.
  assert.deepEqual(
    rows.map((row) => row.stableId),
    ['cwfis:m3_polygons_current.42', 'cwfis:m3_polygons_current.43'],
  );
  assert.equal(rows[0].name, 'Fixture Lake');
  assert.equal(rows[1].name, null);
  assert.equal(normalizeCwfisSnapshot({}), null);
});
