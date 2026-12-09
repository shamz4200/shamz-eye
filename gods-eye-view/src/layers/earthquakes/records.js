/** The default magnitude floor: the long-standing M2.5+ view. */
export const EARTHQUAKE_DEFAULT_MIN_MAG = 2.5;

/** Magnitude floors the panel offers. */
export const EARTHQUAKE_MIN_MAGS = Object.freeze([2.5, 1.0]);

function magnitudeFloor(minMag) {
  return Number.isFinite(minMag) ? minMag : EARTHQUAKE_DEFAULT_MIN_MAG;
}

/**
 * Validate a complete USGS GeoJSON feed before it can replace the last good
 * earthquake snapshot. A missing magnitude cannot establish that an event
 * meets the floor, so it is skipped; any malformed feature rejects the whole
 * feed (fail-closed: the last good snapshot stays on screen).
 * @param {object} geojson USGS summary feed (FeatureCollection).
 * @param {{ minMag?: number }} [options] Magnitude floor (default 2.5).
 * @returns {Array<object>|null} Rows, or null when the feed is malformed.
 */
export function normalizeEarthquakeSnapshot(
  geojson,
  { minMag = EARTHQUAKE_DEFAULT_MIN_MAG } = {},
) {
  if (!Array.isArray(geojson?.features)) return null;
  const floor = magnitudeFloor(minMag);
  const rows = [];
  const ids = new Set();
  for (const [index, feature] of geojson.features.entries()) {
    const coordinates = feature?.geometry?.coordinates;
    const properties = feature?.properties;
    if (
      !Array.isArray(coordinates) ||
      coordinates.length < 2 ||
      !properties ||
      typeof properties !== 'object' ||
      Array.isArray(properties) ||
      (feature.geometry.type != null && feature.geometry.type !== 'Point')
    )
      return null;
    const [lon, lat, depthKm] = coordinates;
    const mag = properties.mag;
    if (
      !Number.isFinite(lon) ||
      Math.abs(lon) > 180 ||
      !Number.isFinite(lat) ||
      Math.abs(lat) > 90 ||
      (depthKm != null && !Number.isFinite(depthKm)) ||
      (mag != null && (!Number.isFinite(mag) || mag > 10))
    )
      return null;
    // A missing magnitude cannot establish that this event meets the floor.
    if (mag == null || mag < floor) continue;
    const stableId =
      feature.id == null || feature.id === ''
        ? `event-${index + 1}`
        : String(feature.id);
    if (ids.has(stableId)) return null;
    ids.add(stableId);
    rows.push({
      stableId,
      usgsId: feature.id ?? null,
      source: 'usgs',
      lon,
      lat,
      depthKm: depthKm ?? null,
      mag,
      place: typeof properties.place === 'string' ? properties.place : null,
      time: Number.isFinite(properties.time) ? properties.time : null,
      // USGS flags tsunami potential per event (properties.tsunami === 1).
      tsunami: properties.tsunami === 1,
    });
  }
  return rows;
}

/**
 * Validate a complete EMSC FDSN event feed (seismicportal.eu) before it can
 * replace the last good snapshot. Same row shape as the USGS normalizer so
 * the layer renders either feed unchanged. EMSC differences handled here:
 * `time` is an ISO string (not epoch ms), the place is `flynn_region`,
 * geometry depth is negative (depth below the surface) while
 * `properties.depth` is positive, and EMSC carries no tsunami flag, so
 * those rows are never tsunami-badged.
 * @param {object} geojson EMSC FDSN query response (FeatureCollection).
 * @param {{ minMag?: number }} [options] Magnitude floor (default 2.5).
 * @returns {Array<object>|null} Rows, or null when the feed is malformed.
 */
export function normalizeEmscSnapshot(
  geojson,
  { minMag = EARTHQUAKE_DEFAULT_MIN_MAG } = {},
) {
  if (!Array.isArray(geojson?.features)) return null;
  const floor = magnitudeFloor(minMag);
  const rows = [];
  const ids = new Set();
  for (const [index, feature] of geojson.features.entries()) {
    const coordinates = feature?.geometry?.coordinates;
    const properties = feature?.properties;
    if (
      !Array.isArray(coordinates) ||
      coordinates.length < 2 ||
      !properties ||
      typeof properties !== 'object' ||
      Array.isArray(properties) ||
      (feature.geometry.type != null && feature.geometry.type !== 'Point')
    )
      return null;
    const [lon, lat, geometryDepth] = coordinates;
    const mag = properties.mag;
    if (
      !Number.isFinite(lon) ||
      Math.abs(lon) > 180 ||
      !Number.isFinite(lat) ||
      Math.abs(lat) > 90 ||
      (geometryDepth != null && !Number.isFinite(geometryDepth)) ||
      (mag != null && (!Number.isFinite(mag) || mag > 10))
    )
      return null;
    // A missing magnitude cannot establish that this event meets the floor.
    if (mag == null || mag < floor) continue;
    const stableId =
      feature.id == null || feature.id === ''
        ? `event-${index + 1}`
        : String(feature.id);
    if (ids.has(stableId)) return null;
    ids.add(stableId);
    // ISO time ("2026-12-09T13:15:45.0Z") → epoch ms; an unparseable time
    // is unknown, not a reason to drop the event.
    let time = null;
    if (typeof properties.time === 'string') {
      const parsed = Date.parse(properties.time);
      time = Number.isFinite(parsed) ? parsed : null;
    } else if (Number.isFinite(properties.time)) {
      time = properties.time;
    }
    // EMSC geometry depth is negative; properties.depth is positive.
    const depthKm = Number.isFinite(properties.depth)
      ? properties.depth
      : Number.isFinite(geometryDepth)
        ? Math.abs(geometryDepth)
        : null;
    rows.push({
      stableId,
      usgsId: null,
      source: 'emsc',
      lon,
      lat,
      depthKm,
      mag,
      place:
        typeof properties.flynn_region === 'string'
          ? properties.flynn_region
          : null,
      time,
      tsunami: false,
    });
  }
  return rows;
}
