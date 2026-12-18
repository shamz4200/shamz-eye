import { PbfReader } from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';

/**
 * @file Mapbox traffic-flow vector-tile client: fetch + MVT decode.
 *
 * Fetches flow tiles from the local `/api/mapbox/flow/{z}/{x}/{y}.pbf` proxy
 * (the Mapbox access token never reaches the browser) and decodes the Mapbox
 * Vector Tile layer "traffic" (`mapbox.mapbox-traffic-v1`) into plain lon/lat
 * polylines with congestion attributes. Consumed by the traffic layer's live
 * mode for matching congestion onto OpenStreetMap roads.
 *
 * Segment shape: `{coords: [[lon,lat],…], trafficLevel: 0..1, roadType: string,
 * closure: boolean}` — `trafficLevel` is derived from Mapbox's categorical
 * `congestion` (see CONGESTION_LEVELS), mapped onto the layer's free/slow/jam
 * buckets (free ≥ 0.85, slow ≥ 0.55 in `trafficFlowStyle.js`): low is free
 * flow, moderate is slow, heavy and severe are jam. Features with a
 * missing/unknown `congestion` are skipped. Mapbox traffic tiles carry no
 * closure information, so `closure` is always false; `roadType` is the
 * Mapbox road `class` (motorway, trunk, primary, secondary, …).
 *
 * Schema verified against real tiles fetched live 2026-12-07 (London
 * z12 2047/1362, Austin z12 935/1686): one layer, "traffic", extent 4096,
 * LineString geometries, properties `congestion` (low/moderate/heavy/severe),
 * `class` (motorway/motorway_link/trunk/trunk_link/primary/secondary) and
 * optional `structure` (bridge/tunnel). Fixtures:
 * `src/data/fixtures/mapbox-traffic-{london,austin}-12-*.pbf` (gunzipped).
 *
 * Deps: `pbf@5` (PbfReader) + `@mapbox/vector-tile@3` — both tiny and
 * tree-shakeable; decoding happens client-side so the proxy stays a dumb
 * binary cache (it gunzips upstream gzip before serving).
 *
 * @module data/flowTiles
 */

const FLOW_LAYER_NAME = 'traffic';
/** Mapbox categorical congestion → layer traffic level (1 = free flow). */
export const CONGESTION_LEVELS = Object.freeze({
  low: 1,
  moderate: 0.7,
  heavy: 0.4,
  severe: 0.15,
});
/** Decode flow geometry; strict mode distinguishes damaged tiles from valid empty coverage. */
export function decodeFlowTile(data, z, x, y, { strict = false } = {}) {
  let layer;
  try {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    const tile = new VectorTile(new PbfReader(bytes));
    layer = tile.layers[FLOW_LAYER_NAME];
  } catch {
    if (strict) throw new Error('Malformed Mapbox flow tile');
    return [];
  }
  if (!layer) return [];

  const segments = [];
  for (let i = 0; i < layer.length; i++) {
    let feature;
    let geometry;
    try {
      feature = layer.feature(i);
      geometry = feature.toGeoJSON(x, y, z).geometry;
    } catch {
      continue; // one malformed feature must not drop the tile
    }
    const props = feature.properties || {};
    // Skip features we can't color — Mapbox tiles carry no closures, so a
    // feature without a known congestion value has nothing to render.
    const congestion = props.congestion;
    if (typeof congestion !== 'string' || !(congestion in CONGESTION_LEVELS))
      continue;
    const trafficLevel = CONGESTION_LEVELS[congestion];
    const roadType = typeof props.class === 'string' ? props.class : '';

    const lines =
      geometry.type === 'LineString'
        ? [geometry.coordinates]
        : geometry.type === 'MultiLineString'
          ? geometry.coordinates
          : [];
    for (const coords of lines) {
      if (!Array.isArray(coords) || coords.length < 2) continue;
      segments.push({
        coords,
        trafficLevel,
        congestion,
        roadType,
        roadCategory: null,
        roadSubcategory: null,
        closure: false,
        coverage: null,
        leftHandTraffic: false,
      });
    }
  }
  return segments;
}
