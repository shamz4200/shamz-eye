import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  WIKIDATA_BASE_CLASSES,
  WIKIDATA_TYPE_FILTERS,
  buildWikidataBasesQuery,
  classifyWikidataBaseType,
  installationClassForWikidataType,
  installationTypeOf,
  mergeWikidataBases,
  normalizeWikidataBases,
} from './wikidataInstallations.js';

test('query uses the verified class QIDs and the bbox filter, no transitive closure', () => {
  const query = buildWikidataBasesQuery({
    south: 50.5,
    west: -2,
    north: 51.7,
    east: 1.5,
  });
  for (const entry of WIKIDATA_BASE_CLASSES)
    assert.ok(query.includes(`wd:${entry.qid}`), entry.qid);
  // The monument-class closure (Q4989906) must never come back: it returns
  // tombstones and takes ~47 s. Direct instances only.
  assert.ok(!query.includes('Q4989906'));
  assert.ok(!query.includes('wdt:P279*'));
  assert.ok(query.includes('?lat >= 50.5'));
  assert.ok(query.includes('?lon <= 1.5'));
  assert.ok(query.includes('LIMIT 200'));
});

test('classifier: naval wins over air, air over army, unknown is other', () => {
  assert.equal(classifyWikidataBaseType(['naval air station']), 'naval');
  assert.equal(classifyWikidataBaseType(['air base']), 'airbase');
  assert.equal(classifyWikidataBaseType(['Air Force Base']), 'airbase');
  assert.equal(classifyWikidataBaseType(['barracks']), 'army');
  assert.equal(classifyWikidataBaseType(['army base']), 'army');
  assert.equal(classifyWikidataBaseType(['military base']), 'other');
  assert.equal(classifyWikidataBaseType([]), 'other');
});

test('normalizer groups rows per item, parses WKT points, keeps country', () => {
  const bases = normalizeWikidataBases([
    {
      item: { value: 'http://www.wikidata.org/entity/Q123' },
      itemLabel: { value: 'Horse Guards' },
      baseClassLabel: { value: 'barracks' },
      countryLabel: { value: 'United Kingdom' },
      coord: { value: 'Point(-0.127222 51.5047)' },
    },
    {
      item: { value: 'http://www.wikidata.org/entity/Q123' },
      itemLabel: { value: 'Horse Guards' },
      baseClassLabel: { value: 'military base' },
      countryLabel: { value: 'United Kingdom' },
      coord: { value: 'Point(-0.127222 51.5047)' },
    },
    {
      item: { value: 'http://www.wikidata.org/entity/Q999' },
      itemLabel: { value: 'No coords' },
      baseClassLabel: { value: 'air base' },
      coord: { value: '' },
    },
  ]);
  assert.equal(bases.length, 1);
  assert.equal(bases[0].id, 'wikidata:Q123');
  assert.equal(bases[0].name, 'Horse Guards');
  assert.equal(bases[0].latitude, 51.5047);
  assert.equal(bases[0].longitude, -0.127222);
  assert.equal(bases[0].type, 'army');
  assert.equal(bases[0].country, 'United Kingdom');
  assert.deepEqual(bases[0].typeLabels, ['barracks', 'military base']);
});

test('merge enriches a same-name OSM record and adds the rest as points', () => {
  const osm = [
    {
      id: 'osm:1',
      kind: 'installation',
      class: 'military_land',
      name: 'Horse Guards',
      latitude: 51.5047,
      longitude: -0.1272,
    },
    {
      id: 'osm:2',
      kind: 'installation',
      class: 'airfield',
      name: 'Far Away Field',
      latitude: 52.0,
      longitude: 0.0,
    },
  ];
  const bases = [
    {
      id: 'wikidata:Q1',
      name: 'Horse Guards',
      latitude: 51.5047,
      longitude: -0.127222,
      type: 'army',
      country: 'United Kingdom',
    },
    {
      id: 'wikidata:Q2',
      name: 'RAF Test',
      latitude: 51.5,
      longitude: 0.1,
      type: 'airbase',
      country: 'United Kingdom',
    },
  ];
  const merged = mergeWikidataBases(osm, bases, '2026-12-09T21:00:00.000Z');
  assert.equal(merged.length, 3);
  assert.equal(merged[0].id, 'osm:1');
  assert.equal(merged[0].wikidataType, 'army');
  assert.equal(merged[0].country, 'United Kingdom');
  assert.equal(merged[1].wikidataType, undefined);
  const point = merged[2];
  assert.equal(point.id, 'wikidata:Q2');
  assert.equal(point.class, 'airfield');
  assert.equal(point.wikidataType, 'airbase');
  assert.equal(point.sources[0].name, 'Wikidata');
  // Inputs are not mutated.
  assert.equal(osm[0].wikidataType, undefined);
});

test('installationTypeOf: Wikidata type wins, OSM class is the fallback', () => {
  assert.equal(
    installationTypeOf({ wikidataType: 'naval', class: 'barracks' }),
    'naval',
  );
  assert.equal(installationTypeOf({ class: 'airfield' }), 'airbase');
  assert.equal(installationTypeOf({ class: 'naval_base' }), 'naval');
  assert.equal(installationTypeOf({ class: 'barracks' }), 'army');
  assert.equal(installationTypeOf({ class: 'military_land' }), 'other');
  assert.equal(installationTypeOf({}), 'other');
  assert.equal(
    installationClassForWikidataType('airbase'),
    'airfield',
  );
  assert.deepEqual([...WIKIDATA_TYPE_FILTERS], [
    'all',
    'airbase',
    'naval',
    'army',
    'other',
  ]);
});
