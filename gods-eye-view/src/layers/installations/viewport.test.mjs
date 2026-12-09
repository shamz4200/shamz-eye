import test from 'node:test';
import assert from 'node:assert/strict';
import * as Cesium from 'cesium';
import { createViewport } from './viewport.js';

// GUARD SUITE — pins the finding of 2026-12-09 (military-tile-probe):
// the query box IS the computeViewRectangle() box, verbatim. A nadir-union
// "fix" was built, verified, and REVERTED the same day because a frustum
// probe (frustum-probe.mjs, same directory) proved the premise wrong:
//
//   Wide-Austin pose lat 30.29, lon -97.76, alt 10000, heading 15,
//   pitch -35: the app's effective fov is ~40° (the probe's corner-ray
//   replication reproduces the observed rectangle to <500 m at fov 40°).
//   At that pose the TRUE southernmost visible ground (bottom-center ray)
//   is lat 30.35103 — Camp Mabry (30.31918) sits 3.5 km SOUTH of the bottom
//   edge of the screen, projects to y=1981 px on a 900 px canvas, and is
//   OUTSIDE the frustum culling volume. It is NOT on screen; the live
//   check's "inside the visible frame" was a nadir-centred estimate that
//   ignored the oblique frustum's northward displacement. The rectangle's
//   south edge (30.33587) already extends ~1.8 km south of the true visible
//   edge, i.e. the box is generous, not deficient. Unioning the nadir
//   (30.29) into the box over-fetches off-screen sites: they never render
//   (phone count stayed 26, desktop 0 points on screen, 0 Camp Mabry DOM
//   hits after the union), and on the tile path they would be counted as
//   "in view" although they are not. Do NOT re-add a nadir union without a
//   frustum-projection measurement showing the site on screen.
//
// Camp Mabry (bundled pack): lat 30.31918, lon -97.7607, osmKey w27894251.
const MABRY = { latitude: 30.31918, longitude: -97.7607 };

function viewerFor(rectangle, nadir) {
  const camera = { computeViewRectangle: () => rectangle };
  if (nadir) {
    camera.positionCartographic = new Cesium.Cartographic(
      Cesium.Math.toRadians(nadir.longitude),
      Cesium.Math.toRadians(nadir.latitude),
      nadir.height ?? 10000,
    );
  }
  return {
    camera,
    scene: { globe: { ellipsoid: Cesium.Ellipsoid.WGS84 } },
  };
}

function boxOf(viewer) {
  const viewport = createViewport({ state: {}, parts: {}, services: {}, source: {} });
  return viewport.viewportBox(viewer);
}

function assertBoxClose(actual, expected, eps = 1e-9) {
  for (const key of ['south', 'west', 'north', 'east']) {
    assert.ok(
      Math.abs(actual[key] - expected[key]) < eps,
      `${key}: expected ${expected[key]}, got ${actual[key]}`,
    );
  }
}

test('oblique wide view: the queried box is the view rectangle verbatim — Camp Mabry is outside it, and that is correct', () => {
  const rectangle = Cesium.Rectangle.fromDegrees(-97.87123, 30.33587, -97.44683, 30.66543);
  const viewer = viewerFor(rectangle, { latitude: 30.29, longitude: -97.76 });
  const box = boxOf(viewer);
  assertBoxClose(box, { south: 30.33587, west: -97.87123, north: 30.66543, east: -97.44683 });
  // Camp Mabry is south of the box's south edge: the frustum probe proved
  // it is off-screen (3.5 km south of the bottom edge), so the layer
  // correctly does not fetch it at this pose.
  assert.ok(box.south > MABRY.latitude, `south ${box.south} must stay north of Camp Mabry ${MABRY.latitude}`);
});

test('oblique phone view: same rule — the box is the rectangle verbatim', () => {
  const rectangle = Cesium.Rectangle.fromDegrees(-97.77306, 30.32468, -97.09826, 31.49699);
  const viewer = viewerFor(rectangle, { latitude: 30.29, longitude: -97.76 });
  const box = boxOf(viewer);
  assertBoxClose(box, { south: 30.32468, west: -97.77306, north: 31.49699, east: -97.09826 });
  assert.ok(box.south > MABRY.latitude, `south ${box.south} must stay north of Camp Mabry ${MABRY.latitude}`);
});

test('straight-down view: the box is the rectangle verbatim', () => {
  const rectangle = Cesium.Rectangle.fromDegrees(-97.8, 30.25, -97.72, 30.33);
  const viewer = viewerFor(rectangle, { latitude: 30.29, longitude: -97.76 });
  const box = boxOf(viewer);
  assertBoxClose(box, { south: 30.25, west: -97.8, north: 30.33, east: -97.72 });
});

test('cameras without positionCartographic return the rectangle verbatim', () => {
  const rectangle = Cesium.Rectangle.fromDegrees(-97.87123, 30.33587, -97.44683, 30.66543);
  const viewer = viewerFor(rectangle, null);
  const box = boxOf(viewer);
  assertBoxClose(box, { south: 30.33587, west: -97.87123, north: 30.66543, east: -97.44683 });
});

test('dateline-crossing rectangles return the rectangle verbatim', () => {
  const rectangle = Cesium.Rectangle.fromDegrees(179.9, 30.25, -179.9, 30.33);
  const viewer = viewerFor(rectangle, { latitude: 30.29, longitude: 179.95 });
  const box = boxOf(viewer);
  assertBoxClose(box, { south: 30.25, west: 179.9, north: 30.33, east: -179.9 });
});
