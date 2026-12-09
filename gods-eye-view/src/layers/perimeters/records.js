/**
 * Normalize a WFIGS feed, skipping individually invalid features.
 * Only a payload that is not a feature collection at all rejects the whole
 * snapshot: a single degenerate incident (ArcGIS emits geometry:null when
 * maxAllowableOffset generalizes a tiny polygon away) must never blank the
 * layer — a failed first update makes the lifecycle disable it entirely.
 */

const finiteOrNull = (value) => (Number.isFinite(value) ? value : null);
const textOrNull = (value) => (typeof value === 'string' ? value : null);

function validRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  for (const position of ring) {
    if (!Array.isArray(position) || position.length < 2) return false;
    const [lon, lat] = position;
    if (!Number.isFinite(lon) || Math.abs(lon) > 180) return false;
    if (!Number.isFinite(lat) || Math.abs(lat) > 90) return false;
  }
  return true;
}

/** Normalize Polygon/MultiPolygon geometry to an array of polygons (each an
 * array of rings). Returns null on malformed geometry, [] when empty. */
function normalizePolygons(geometry) {
  if (!geometry || typeof geometry !== 'object') return null;
  let polygons;
  if (geometry.type === 'Polygon') polygons = [geometry.coordinates];
  else if (geometry.type === 'MultiPolygon') polygons = geometry.coordinates;
  else return null;
  if (!Array.isArray(polygons)) return null;
  const result = [];
  for (const rings of polygons) {
    if (!Array.isArray(rings)) return null;
    if (!rings.length) continue;
    if (!rings.every(validRing)) return null;
    result.push(rings);
  }
  return result;
}

export function normalizeFirePerimeterSnapshot(geojson) {
  if (!Array.isArray(geojson?.features)) return null;
  const rows = [];
  const ids = new Set();
  for (const feature of geojson.features) {
    const properties = feature?.properties;
    if (
      !properties ||
      typeof properties !== 'object' ||
      Array.isArray(properties)
    )
      continue;
    const polygons = normalizePolygons(feature.geometry);
    if (polygons === null || !polygons.length) continue;
    const uniqueId = properties.attr_UniqueFireIdentifier;
    const stableId =
      typeof uniqueId === 'string' && uniqueId !== ''
        ? uniqueId
        : feature.id == null || feature.id === ''
          ? null
          : String(feature.id);
    if (stableId == null || ids.has(stableId)) continue;
    ids.add(stableId);
    rows.push({
      stableId,
      source: 'wfigs',
      name:
        typeof properties.poly_IncidentName === 'string'
          ? properties.poly_IncidentName
          : null,
      acres: finiteOrNull(properties.attr_IncidentSize),
      containedPct: finiteOrNull(properties.attr_PercentContained),
      state:
        typeof properties.attr_POOState === 'string'
          ? properties.attr_POOState
          : null,
      category:
        typeof properties.attr_IncidentTypeCategory === 'string'
          ? properties.attr_IncidentTypeCategory
          : null,
      discoveredTime: finiteOrNull(properties.attr_FireDiscoveryDateTime),
      updatedTime: finiteOrNull(properties.poly_DateCurrent),
      cause: textOrNull(properties.attr_FireCause),
      behavior: textOrNull(properties.attr_FireBehaviorGeneral),
      personnel: finiteOrNull(properties.attr_TotalIncidentPersonnel),
      county: textOrNull(properties.attr_POOCounty),
      costToDate: finiteOrNull(properties.attr_EstimatedCostToDate),
      complexity: textOrNull(properties.attr_IncidentComplexityLevel),
      complexName: textOrNull(properties.attr_CpxName),
      polygons,
    });
  }
  return rows;
}

/** Hectares → acres (the card renders acres; EFFIS reports hectares). */
const HA_TO_ACRES = 2.47105;
/** EFFIS rows older than this are history, not current perimeters. */
const EFFIS_WINDOW_MS = 365 * 24 * 3600_000;
/** Forward slack for EFFIS dates (upstream/local clock skew). */
const EFFIS_FORWARD_SLACK_MS = 2 * 3600_000;

/**
 * Parse an EFFIS "YYYY-MM-DD HH:MM:SS" timestamp as UTC. Returns null on an
 * unreadable value — the caller drops undated features rather than showing
 * a fire of unknown age as current.
 */
function parseEffisDate(value) {
  if (typeof value !== 'string' || !value) return null;
  const ms = Date.parse(`${value.replace(' ', 'T')}Z`);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Normalize an EFFIS `nrt.ba.poly` WFS response into the shared perimeter
 * row shape. EFFIS publishes burnt-area polygons, not incident reports, so
 * rows carry no name, containment, state or cause — only the burnt area
 * (hectares → acres) and the first/last observed dates. Features outside the
 * trailing 365 days, or with an unreadable start date, are dropped: the WFS
 * returns the whole history inside the bbox and the layer shows current
 * perimeters only.
 * @param {Object} geojson - EFFIS WFS GetFeature response.
 * @param {{ nowMs?: number }} [options]
 * @returns {?Array<Object>} Normalized rows, or null when not a feature collection.
 */
export function normalizeEffisSnapshot(geojson, { nowMs = Date.now() } = {}) {
  if (!Array.isArray(geojson?.features)) return null;
  const rows = [];
  const ids = new Set();
  const oldest = nowMs - EFFIS_WINDOW_MS;
  const newest = nowMs + EFFIS_FORWARD_SLACK_MS;
  for (const feature of geojson.features) {
    const properties = feature?.properties;
    if (
      !properties ||
      typeof properties !== 'object' ||
      Array.isArray(properties)
    )
      continue;
    const polygons = normalizePolygons(feature.geometry);
    if (polygons === null || !polygons.length) continue;
    const discoveredTime = parseEffisDate(properties.initialdate);
    if (
      discoveredTime === null ||
      discoveredTime < oldest ||
      discoveredTime > newest
    )
      continue;
    const fireId =
      properties.fire_id == null || properties.fire_id === ''
        ? null
        : String(properties.fire_id);
    const stableId = fireId == null ? null : `effis:${fireId}`;
    if (stableId == null || ids.has(stableId)) continue;
    ids.add(stableId);
    const areaHa = Number(properties.area);
    rows.push({
      stableId,
      source: 'effis',
      name: null,
      acres: Number.isFinite(areaHa) ? areaHa * HA_TO_ACRES : null,
      containedPct: null,
      state: null,
      category: null,
      discoveredTime,
      updatedTime: parseEffisDate(properties.finaldate),
      cause: null,
      behavior: null,
      personnel: null,
      county: null,
      costToDate: null,
      complexity: null,
      complexName: null,
      polygons,
    });
  }
  return rows;
}

/**
 * CWFIS `public:m3_polygons_current` property names are UNVERIFIED — the
 * GeoServer WFS was returning 502 from this VM when the layer was built
 * (see fire-perimeters-build/NOTES.md), and the M3 metadata PDF path has
 * moved. This normalizer is therefore geometry-first: a polygon with a
 * GeoServer feature id is a row, and every display field is best-effort.
 * Area is deliberately NOT mapped — the M3 attribute name and its units are
 * both unknown, and a mislabelled size is worse than no size.
 */
const CWFIS_NAME_KEYS = ['fire_name', 'FIRE_NAME', 'name', 'NAME', 'fireName'];
const CWFIS_DATE_KEYS = ['date', 'DATE', 'start_date', 'first_date'];

/**
 * Normalize a CWFIS M3 perimeter-estimate WFS response into the shared
 * perimeter row shape.
 * @param {Object} geojson - CWFIS WFS GetFeature response.
 * @returns {?Array<Object>} Normalized rows, or null when not a feature collection.
 */
export function normalizeCwfisSnapshot(geojson) {
  if (!Array.isArray(geojson?.features)) return null;
  const rows = [];
  const ids = new Set();
  for (const feature of geojson.features) {
    const properties = feature?.properties;
    if (
      !properties ||
      typeof properties !== 'object' ||
      Array.isArray(properties)
    )
      continue;
    const polygons = normalizePolygons(feature.geometry);
    if (polygons === null || !polygons.length) continue;
    const featureId =
      feature.id == null || feature.id === '' ? null : String(feature.id);
    const stableId = featureId == null ? null : `cwfis:${featureId}`;
    if (stableId == null || ids.has(stableId)) continue;
    ids.add(stableId);
    let name = null;
    for (const key of CWFIS_NAME_KEYS) {
      if (typeof properties[key] === 'string' && properties[key] !== '') {
        name = properties[key];
        break;
      }
    }
    let discoveredTime = null;
    let updatedTime = null;
    for (const key of CWFIS_DATE_KEYS) {
      const ms = Date.parse(properties[key]);
      if (Number.isFinite(ms)) {
        discoveredTime = ms;
        updatedTime = ms;
        break;
      }
    }
    rows.push({
      stableId,
      source: 'cwfis',
      name,
      acres: null,
      containedPct: null,
      state: null,
      category: null,
      discoveredTime,
      updatedTime,
      cause: null,
      behavior: null,
      personnel: null,
      county: null,
      costToDate: null,
      complexity: null,
      complexName: null,
      polygons,
    });
  }
  return rows;
}
