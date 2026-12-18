import * as Cesium from 'cesium';
import { msg } from '../../i18n/index.js';
import { satelliteClassColor } from '../../data/satelliteClass.js';

/**
 * Satellite Orbits — Real-time positions via CelesTrak TLE + SGP4 propagation.
 *
 * Loads the picked CelesTrak groups (default six, ~840 sats): stations,
 * visual, GPS, GLONASS, Galileo, and the geosynchronous belt. The group
 * picker (see PICKER_GROUPS) adds every other live CelesTrak group behind a
 * row-control list; unpicked groups load nothing. Optional dense mode
 * (setParams catalog:'dense') adds the Starlink shell as points-only extras.
 * Renders positions via PointPrimitiveCollection, orbital paths as polylines.
 * Click any satellite to track it with camera follow + orbital path.
 *
 * ISS gets special treatment: larger point, persistent host label, path shown by default.
 */

export const ISS_NORAD = 25544;

export const ISS_OVERLAY_SOURCE_ID = 'satellites-iss';

export const ISS_OVERLAY_SOURCE_OPTIONS = Object.freeze({
  cohortLimit: 1,
  collisionCapacity: 1,
  moving: true,
  solveIntervalMs: 125,
});

export const ORBIT_PATH_STEPS = 180;
// points per orbital path

export const POSITION_UPDATE_MS = 1000;
// re-propagate every 1s (SGP4 is smooth at this rate)

export const RING_ROTATION_MS = 1000;
// re-align baked orbit rings to current GMST every 1s

/**
 * CelesTrak groups loaded as the core catalog, in dedupe-priority order:
 * a satellite that appears in multiple groups keeps the FIRST (most specific)
 * tag. `path` is the upstream GROUP name forwarded by the /api/celestrak
 * proxy; `tag` is the internal group key used for POINT_STYLES lookup.
 * Note: CelesTrak's GLONASS group is named 'glo-ops' (not
 * 'glonass-operational' — that name 404s upstream).
 */

export const CATALOG_GROUPS = [
  { tag: 'stations', path: 'stations', label: msg('Space stations') },
  { tag: 'visual', path: 'visual', label: msg('Brightest objects') },
  { tag: 'gps-ops', path: 'gps-ops', label: msg('GPS') },
  { tag: 'glonass', path: 'glo-ops', label: msg('GLONASS') },
  { tag: 'galileo', path: 'galileo', label: msg('Galileo') },
  { tag: 'geo', path: 'geo', label: msg('Geostationary') },
];

/**
 * Full CelesTrak group set behind the group picker, in dedupe-priority order:
 * CATALOG_GROUPS first (the default selection — existing behaviour), then
 * every other live group. `label` is the picker text (translated at render).
 *
 * Verified live against gp.php 2026-12-07 (each GROUP returned HTTP 200 with
 * TLE lines; counts in satellites-build/NOTES.md). Deliberately NOT here:
 * - `starlink` (10,569 sats): loads only through the DENSE chip as
 *   points-only extras on the round-robin budget — the full shell at the 1s
 *   core-cadence propagation would stall mobile.
 * - `active` (15,798 sats): the whole active catalog, duplicating every
 *   other group; Space Missions reads it directly via getActiveTle.
 * - `noaa`, `iridium`, `cubesats`, `last-30-days`: CelesTrak answers
 *   "GROUP=… not found" for these — their satellites live in `weather`,
 *   `iridium-NEXT` and `cubesat` instead. Never add them to the proxy
 *   whitelist or this list without re-verifying upstream first.
 */

export const PICKER_GROUPS = [
  ...CATALOG_GROUPS,
  { tag: 'weather', path: 'weather', label: msg('Weather') },
  { tag: 'goes', path: 'goes', label: msg('GOES') },
  { tag: 'resource', path: 'resource', label: msg('Earth resources') },
  { tag: 'sarsat', path: 'sarsat', label: msg('Search and rescue') },
  { tag: 'dmc', path: 'dmc', label: msg('Disaster monitoring') },
  { tag: 'tdrss', path: 'tdrss', label: msg('Tracking and data relay') },
  { tag: 'argos', path: 'argos', label: msg('Argos') },
  { tag: 'planet', path: 'planet', label: msg('Planet') },
  { tag: 'spire', path: 'spire', label: msg('Spire') },
  { tag: 'science', path: 'science', label: msg('Science') },
  { tag: 'analyst', path: 'analyst', label: msg('Analyst set') },
  { tag: 'intelsat', path: 'intelsat', label: msg('Intelsat') },
  { tag: 'ses', path: 'ses', label: msg('SES') },
  { tag: 'iridium-NEXT', path: 'iridium-NEXT', label: msg('Iridium NEXT') },
  { tag: 'oneweb', path: 'oneweb', label: msg('OneWeb') },
  { tag: 'orbcomm', path: 'orbcomm', label: msg('Orbcomm') },
  { tag: 'globalstar', path: 'globalstar', label: msg('Globalstar') },
  { tag: 'amateur', path: 'amateur', label: msg('Amateur radio') },
  { tag: 'satnogs', path: 'satnogs', label: msg('SatNOGS') },
  { tag: 'cubesat', path: 'cubesat', label: msg('CubeSats') },
  { tag: 'beidou', path: 'beidou', label: msg('BeiDou') },
  { tag: 'sbas', path: 'sbas', label: msg('SBAS') },
];

/**
 * LOD cap on the picked catalog: the full picker set is ~3,500 satellites
 * (live counts 2026-12-07), so 4,000 leaves headroom for CelesTrak growth
 * while bounding the 1s core-cadence propagation (~1.6 ms per 840 sats) and
 * the point-primitive count on mobile. Ingestion truncates in picker order
 * (defaults first) and records the cut groups on the picker.
 */

export const MAX_PICKER_SATELLITES = 4000;

/**
 * Resolve the picked groups from runtime params, in picker order. Anything
 * unknown is dropped (a stale snapshot naming a retired group still applies);
 * an empty or missing selection falls back to the default six so the layer
 * can never be left with no groups to load.
 * @param {{ groups?: Array<string> }} [params] Runtime params.
 * @returns {Array<string>} Group tags to load, in PICKER_GROUPS order.
 */

export function selectedGroups(params) {
  const picked = Array.isArray(params?.groups) ? params.groups : null;
  if (!picked) return CATALOG_GROUPS.map((group) => group.tag);
  const selected = [];
  for (const group of PICKER_GROUPS) {
    if (picked.includes(group.tag)) selected.push(group.tag);
  }
  return selected.length > 0
    ? selected
    : CATALOG_GROUPS.map((group) => group.tag);
}

// Dense-catalog mode (setParams({ catalog: 'dense' })): Starlink shell as
// points-only extras — no labels, no detection-overlay participation, and a
// relaxed propagation budget (round-robin, ~1/5 of core cadence per sat).

export const DENSE_GROUP_PATH = 'starlink';

export const DENSE_REFRESH_FRAMES = 300;
// full dense pass spread over ~300 frames (~5s @ 60fps)

export const DENSE_CREATE_CHUNK = 1500;
// satrec builds per macro-task while loading

/**
 * Tracked-entity camera offset, east-north-up meters (Entity.viewFrom).
 * Magnitude ≈ 726 km — the user-validated "slightly zoomed out" framing for
 * LEO: far enough that per-frame satellite motion doesn't stutter the camera
 * or smear the label, with +Z biasing the view down onto the satellite.
 * High orbits (MEO nav / GEO belt) scale this up so the ring stays in frame.
 */

export const TRACK_VIEW_FROM_LEO = new Cesium.Cartesian3(
  -450000,
  -450000,
  350000,
);

export const HIGH_ORBIT_ALTITUDE_M = 2000000;

export const TRACK_VIEW_FROM_HIGH_SCALE = 4;
// ≈ 2900 km back for MEO/GEO

/**
 * Shared per-group point styling — single source of truth used by BOTH the
 * creation site (update) and tracking restore (_clearTracking) so deselecting
 * a satellite never loses the original palette (WS-D3).
 *
 * Colors come from `satelliteClass.js` so the dot, the class label on the
 * card, and the legend swatch on the layer row can never disagree. Only
 * pixelSize/outline live here — those encode per-group prominence, not class.
 * Converted once at module load; per-point color is a plain primitive
 * attribute, so classification costs nothing per frame.
 */

const POINT_OUTLINE = Cesium.Color.WHITE.withAlpha(0.3);

const _classColor = (group) =>
  Cesium.Color.fromCssColorString(satelliteClassColor(group));

export const POINT_STYLES = {
  // The ISS keeps its own long-standing red hero styling rather than the
  // STATION class color: it is the object most users open this layer for, it
  // carries a permanent name label, and its size/outline already set it apart.
  // Its card still reads "STATION · ISS", so the class stays legible.
  iss: {
    pixelSize: 12,
    color: Cesium.Color.fromCssColorString('#ff4444'),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 2,
  },
  stations: {
    pixelSize: 8,
    color: _classColor('stations'),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 0,
  },
  visual: {
    pixelSize: 6,
    color: _classColor('visual'),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 0,
  },
  // Nav constellations (GPS / GLONASS / Galileo) resolve to one shared NAV
  // color; 6px so the MEO shells read as clearly as the old visual group did.
  'gps-ops': {
    pixelSize: 6,
    color: _classColor('gps-ops'),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 0,
  },
  glonass: {
    pixelSize: 6,
    color: _classColor('glonass'),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 0,
  },
  galileo: {
    pixelSize: 6,
    color: _classColor('galileo'),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 0,
  },
  geo: {
    pixelSize: 5,
    color: _classColor('geo'),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 0,
  },
  // Dense-mode extras (Starlink): dim, small, points-only.
  dense: {
    pixelSize: 3,
    color: _classColor('dense').withAlpha(0.9),
    outlineColor: POINT_OUTLINE,
    outlineWidth: 0,
  },
};

// Every picker group gets a point style: the 6px LEO treatment, color from
// the class table. Groups with an explicit entry above keep it (stations 8px,
// geo 5px); the loop only fills the gaps, so a new group can never render
// with the wrong class color through the visual fallback in _pointStyleFor.
for (const { tag } of PICKER_GROUPS) {
  if (!Object.hasOwn(POINT_STYLES, tag)) {
    POINT_STYLES[tag] = {
      pixelSize: 6,
      color: _classColor(tag),
      outlineColor: POINT_OUTLINE,
      outlineWidth: 0,
    };
  }
}

/**
 * Physically DOCKED vehicles are separate real tracks sharing one position: the
 * station and everything berthed to it sit within metres of each other. Their
 * ambient labels therefore stack underneath the tracked card, which is what the
 * owner saw. This radius is deliberately tight — it must catch a docked stack
 * and nothing else, so an unrelated satellite in a similar orbit is never
 * suppressed. Formation-flying pairs are km apart; a docked stack is ~100 m.
 */

export const DOCKED_COMPANION_RADIUS_M = 2000;

/** The scan is O(points); the tracked label is rebuilt every frame, so throttle. */

export const DOCKED_SCAN_INTERVAL_MS = 1000;

/**
 * Shared-context refresh interval. The tracked satellite is re-propagated
 * every rendered frame; the voice context only needs to be current to about
 * the propagation cadence, so this refreshes on the same 1 s beat instead of
 * allocating a record 60 times a second.
 */

export const CONTEXT_REFRESH_INTERVAL_MS = 1000;
