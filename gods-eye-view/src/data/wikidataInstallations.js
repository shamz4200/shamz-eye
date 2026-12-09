/**
 * Wikidata SPARQL for mapped military installations (tab-audit item 17).
 *
 * The layer's bundled OSM names carry no base type or country, so the panel
 * could not filter by type. Wikidata supplies both, keyless, via SPARQL:
 * direct instances of five base classes, with coordinates in the viewport
 * and an optional country (P17). The classes were resolved live against the
 * Wikidata API on 2026-12-09; the QIDs below are the verified class items.
 *
 * Two earlier query shapes were verified live and REJECTED, and must not be
 * reintroduced:
 *  - `wdt:P31/wdt:P279* wd:Q4989906` — Q4989906 is "monument", not a
 *    military base, so the transitive closure returns tombstones and
 *    headstones and takes ~47 s for 50 rows.
 *  - A bare transitive closure over the correct class is still slow and
 *    polluted by memorial subclasses. Direct `wdt:P31` against the five
 *    VALUES classes below returns real bases in ~3.5 s for a London bbox
 *    (89 rows: Horse Guards, Royal Artillery Barracks, …).
 *
 * Verified live 2026-12-09 ~21:03 GMT: VALUES query over UK-south bbox
 * (50.5,-2.0,51.7,1.5) → HTTP 200 in 3.5 s, 89 rows, all real bases with
 * type + country + coordinates.
 */

/** Wikidata classes queried, with the panel type each one maps to. */
export const WIKIDATA_BASE_CLASSES = Object.freeze([
  // Wikidata class labels: English data vocabulary the classifier matches
  // against, not UI copy (see the per-line i18n-ignore markers).
  { qid: 'Q245016', label: 'military base' }, // i18n-ignore
  { qid: 'Q12379387', label: 'air base' }, // i18n-ignore
  { qid: 'Q1324633', label: 'naval base' }, // i18n-ignore
  { qid: 'Q131263', label: 'barracks' }, // i18n-ignore
  { qid: 'Q136558797', label: 'army base' }, // i18n-ignore
]);

/** Panel type-filter values (also the `wikidataType` recorded on a base). */
export const WIKIDATA_TYPE_FILTERS = Object.freeze([
  'all',
  'airbase',
  'naval',
  'army',
  'other',
]);

export const WIKIDATA_SPARQL_ENDPOINT =
  'https://query.wikidata.org/sparql';

/** Map a Wikidata base type to the layer's OSM record class (for colour). */
export function installationClassForWikidataType(type) {
  switch (type) {
    case 'airbase':
      return 'airfield';
    case 'naval':
      return 'naval_base';
    case 'army':
      return 'barracks';
    default:
      return 'base';
  }
}

/**
 * Classify a base from its Wikidata type labels (class label + any extra
 * P31 labels the normalizer collected).
 * @param {string[]} typeLabels Type labels, any case.
 * @returns {'airbase'|'naval'|'army'|'other'}
 */
export function classifyWikidataBaseType(typeLabels = []) {
  const labels = (Array.isArray(typeLabels) ? typeLabels : [typeLabels])
    .map((label) => String(label || '').toLowerCase())
    .filter(Boolean);
  const joined = labels.join(' ');
  // Naval first: "naval air station" is a naval base, not an airbase.
  if (
    /\bnaval\b/.test(joined) ||
    /\bnavy\b/.test(joined) ||
    /\bmarine\b/.test(joined) ||
    /\bsubmarine\b/.test(joined)
  )
    return 'naval';
  if (
    /\bair base\b/.test(joined) ||
    /\bairbase\b/.test(joined) ||
    /\bairfield\b/.test(joined) ||
    /\bair force\b/.test(joined)
  )
    return 'airbase';
  if (
    /\barmy\b/.test(joined) ||
    /\bbarracks\b/.test(joined) ||
    /\bgarrison\b/.test(joined) ||
    /\binfantry\b/.test(joined) ||
    /\bartillery\b/.test(joined) ||
    /\bcavalry\b/.test(joined)
  )
    return 'army';
  return 'other';
}

/**
 * Build the SPARQL query for military bases inside a viewport box.
 * Direct instances only (no transitive closure — see the header note).
 * @param {{south:number, west:number, north:number, east:number}} box
 * @returns {string} SPARQL query text.
 */
export function buildWikidataBasesQuery(box) {
  const { south, west, north, east } = box;
  const values = WIKIDATA_BASE_CLASSES.map((entry) => `wd:${entry.qid}`).join(
    ' ',
  );
  return [
    'SELECT ?item ?itemLabel ?baseClassLabel ?countryLabel ?coord WHERE {',
    `  VALUES ?baseClass { ${values} }`,
    '  ?item wdt:P31 ?baseClass .',
    '  ?item wdt:P625 ?coord .',
    '  BIND(geof:latitude(?coord) AS ?lat)',
    '  BIND(geof:longitude(?coord) AS ?lon)',
    `  FILTER(?lat >= ${south} && ?lat <= ${north} && ?lon >= ${west} && ?lon <= ${east})`,
    '  OPTIONAL { ?item wdt:P17 ?country . }',
    "  SERVICE wikibase:label { bd:serviceParam wikibase:language 'en'. }",
    '} LIMIT 200',
  ].join('\n');
}

const WKT_POINT = /^Point\(\s*(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s*\)$/;

/**
 * Normalize SPARQL JSON bindings into base records, one per Wikidata item.
 * Rows repeat per item (one per OPTIONAL match); they are grouped here.
 * @param {Array<object>} bindings SPARQL `results.bindings`.
 * @returns {Array<object>} {id, name, latitude, longitude, type, country, typeLabels}
 */
export function normalizeWikidataBases(bindings = []) {
  const byId = new Map();
  for (const row of Array.isArray(bindings) ? bindings : []) {
    const iri = row?.item?.value;
    if (typeof iri !== 'string' || !iri) continue;
    const qid = iri.split('/').pop();
    const coord = row?.coord?.value;
    const match =
      typeof coord === 'string' ? WKT_POINT.exec(coord.trim()) : null;
    if (!match) continue;
    const longitude = Number(match[1]);
    const latitude = Number(match[2]);
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    let record = byId.get(iri);
    if (!record) {
      record = {
        id: `wikidata:${qid}`,
        name: row?.itemLabel?.value || qid,
        latitude,
        longitude,
        typeLabels: new Set(),
        country: row?.countryLabel?.value || null,
      };
      byId.set(iri, record);
    }
    if (row?.baseClassLabel?.value)
      record.typeLabels.add(row.baseClassLabel.value);
    if (!record.country && row?.countryLabel?.value)
      record.country = row.countryLabel.value;
  }
  return [...byId.values()].map((record) => {
    const typeLabels = [...record.typeLabels];
    return {
      id: record.id,
      name: record.name,
      latitude: record.latitude,
      longitude: record.longitude,
      type: classifyWikidataBaseType(typeLabels),
      country: record.country,
      typeLabels,
    };
  });
}

function normalizeBaseName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function haversineM(latA, lonA, latB, lonB) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(latB - latA);
  const dLon = toRad(lonB - lonA);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(latA)) * Math.cos(toRad(latB)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Merge Wikidata bases into the OSM records for a view. A base whose
 * normalized name matches an OSM record within 2 km enriches that record
 * (verified type + country on the polygon) instead of adding a duplicate
 * point; anything else becomes its own point record. Never mutates inputs.
 * @param {Array<object>} records OSM installation records.
 * @param {Array<object>} bases Normalized Wikidata bases.
 * @param {string} [retrievedAt] ISO timestamp for the new point records.
 * @returns {Array<object>} Merged records.
 */
export function mergeWikidataBases(records = [], bases = [], retrievedAt) {
  const at = retrievedAt || new Date().toISOString();
  const merged = records.map((record) => ({ ...record }));
  const enriched = new Set();
  const extra = [];
  for (const base of Array.isArray(bases) ? bases : []) {
    if (!base || !Number.isFinite(base.latitude) || !Number.isFinite(base.longitude))
      continue;
    const baseName = normalizeBaseName(base.name);
    let matchIndex = -1;
    if (baseName) {
      for (let i = 0; i < merged.length; i++) {
        const record = merged[i];
        if (record.wikidataType || enriched.has(i)) continue;
        if (normalizeBaseName(record.name) !== baseName) continue;
        if (
          haversineM(
            base.latitude,
            base.longitude,
            record.latitude,
            record.longitude,
          ) > 2000
        )
          continue;
        matchIndex = i;
        break;
      }
    }
    if (matchIndex >= 0) {
      enriched.add(matchIndex);
      merged[matchIndex] = {
        ...merged[matchIndex],
        wikidataType: base.type,
        country: base.country || merged[matchIndex].country || null,
      };
    } else {
      extra.push({
        id: base.id,
        kind: 'installation',
        class: installationClassForWikidataType(base.type),
        name: base.name,
        latitude: base.latitude,
        longitude: base.longitude,
        footprint: null,
        wikidataType: base.type,
        country: base.country || null,
        sources: [{ name: 'Wikidata', id: base.id, retrievedAt: at }],
        validation: 'unreviewed',
        retrievedAt: at,
      });
    }
  }
  return [...merged, ...extra];
}

/**
 * The panel type-filter value for any installation record: a Wikidata-typed
 * base uses its verified type; an OSM record falls back to its class.
 * @param {object} record Installation record ({wikidataType?, class?}).
 * @returns {'airbase'|'naval'|'army'|'other'}
 */
export function installationTypeOf(record = {}) {
  if (WIKIDATA_TYPE_FILTERS.includes(record?.wikidataType))
    return record.wikidataType === 'all' ? 'other' : record.wikidataType;
  switch (record?.class) {
    case 'airfield':
      return 'airbase';
    case 'naval_base':
      return 'naval';
    case 'barracks':
      return 'army';
    default:
      return 'other';
  }
}
