import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OSINT_PANEL_BOTTOM_RESERVE_PX,
  OSINT_PANEL_ORDER,
  osintPanelColumns,
  osintPanelSlot,
  placeOsintPanel,
} from './osint-panel-layout.js';

// Every slot must be fully inside the viewport: the panel is 300px wide,
// the grid reserves the markets column at right:16px, and each row is
// capped so its bottom stays OSINT_PANEL_BOTTOM_RESERVE_PX above the
// viewport bottom, clearing the persistent command dock (Fix 6).
function assertAllSlotsInside(viewportWidth, viewportHeight) {
  for (let index = 0; index < OSINT_PANEL_ORDER.length; index += 1) {
    const slot = osintPanelSlot(index, viewportWidth, viewportHeight);
    const left = viewportWidth - slot.right - 300;
    assert.ok(
      left >= 0,
      `panel ${index} left edge ${left} < 0 at ${viewportWidth}x${viewportHeight}`,
    );
    assert.ok(
      slot.right >= 16,
      `panel ${index} right ${slot.right} < 16 at ${viewportWidth}x${viewportHeight}`,
    );
    assert.ok(slot.top >= 16, `panel ${index} top ${slot.top} < 16`);
    assert.ok(
      slot.top + slot.maxHeight <=
        viewportHeight - OSINT_PANEL_BOTTOM_RESERVE_PX,
      `panel ${index} bottom ${slot.top + slot.maxHeight} exceeds ${viewportHeight - OSINT_PANEL_BOTTOM_RESERVE_PX}`,
    );
    // Rows stay tall enough to use: 79px shows a panel header plus
    // content, and every panel scrolls internally. At the smallest
    // desktop viewport (1024x768, 7 rows with 13 panels) the Fix 6
    // dock reserve costs ~14px a row versus the pre-fix layout, so
    // the old 100px floor no longer holds there — dock clearance is
    // the correctness property; this floor only guards against
    // degenerate rows. (13th panel, SpiderFoot, 2026-12-07: 7 rows
    // at 1024x768 gives 79px rows; 1440x600 and 1280x800 give 84px.)
    assert.ok(slot.maxHeight >= 79, `panel ${index} row too short to use`);
  }
}

test('desktop OSINT grid fits 1440px (3 columns, 4 rows)', () => {
  assert.equal(osintPanelColumns(1440), 3);
  assertAllSlotsInside(1440, 900);
  // No two slots overlap.
  const slots = OSINT_PANEL_ORDER.map((_, i) => osintPanelSlot(i, 1440, 900));
  for (let a = 0; a < slots.length; a += 1) {
    for (let b = a + 1; b < slots.length; b += 1) {
      const ax0 = 1440 - slots[a].right - 300;
      const ax1 = 1440 - slots[a].right;
      const bx0 = 1440 - slots[b].right - 300;
      const bx1 = 1440 - slots[b].right;
      const ay0 = slots[a].top;
      const ay1 = slots[a].top + slots[a].maxHeight;
      const by0 = slots[b].top;
      const by1 = slots[b].top + slots[b].maxHeight;
      const overlaps = ax0 < bx1 && bx0 < ax1 && ay0 < by1 && by0 < ay1;
      assert.equal(overlaps, false, `panels ${a} and ${b} overlap at 1440px`);
    }
  }
});

test('desktop OSINT grid fits 1920px (4 columns, 3 rows)', () => {
  assert.equal(osintPanelColumns(1920), 4);
  assertAllSlotsInside(1920, 900);
  assertAllSlotsInside(1920, 1080);
});

test('desktop OSINT grid fits short and narrow desktop viewports', () => {
  assertAllSlotsInside(1440, 600);
  assertAllSlotsInside(1280, 800);
  assertAllSlotsInside(1024, 768);
});

test('the bottom row clears the collapsed command dock (Fix 6)', () => {
  // Collapsed dock geometry measured live 2026-12-07 (probe log):
  // 62px tall, bottom offset 2vh — dock top = H - 0.02H - 62. The
  // grid must stop at least 16px above it, or the last row's content
  // (e.g. the voter-records Ohio link at 1536x784) sits under the dock
  // and cannot be clicked.
  const dockTop = (viewportHeight) =>
    viewportHeight - Math.round(0.02 * viewportHeight) - 62;
  for (const [width, height] of [
    [1440, 900],
    [1536, 784],
    [1920, 1080],
    [1920, 900],
    [1280, 800],
  ]) {
    const bottom = Math.max(
      ...OSINT_PANEL_ORDER.map(
        (_, i) => osintPanelSlot(i, width, height).top + osintPanelSlot(i, width, height).maxHeight,
      ),
    );
    assert.ok(
      bottom <= dockTop(height) - 16,
      `grid bottom ${bottom} clears dock top ${dockTop(height)} by <16px at ${width}x${height}`,
    );
  }
});

test('placeOsintPanel skips a panel the user dragged (it keeps its own spot)', () => {
  // placeOsintPanel reads the live viewport; stub it for this test only.
  const previousWindow = globalThis.window;
  globalThis.window = { innerWidth: 1440, innerHeight: 900 };
  try {
    const dragged = { dataset: { panelDragged: '1' }, style: {} };
    assert.equal(placeOsintPanel(dragged, 0), false);
    assert.equal(dragged.style.right, undefined);
    const free = { dataset: {}, style: {} };
    assert.equal(placeOsintPanel(free, 0), true);
    assert.equal(free.style.right, '964px');
    assert.equal(free.style.top, '16px');
  } finally {
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('the webcams slot never meets the title bar or the collapsed sheets (Fix 6)', () => {
  // Title bar rect and collapsed DATA LAYERS / SCENES rects measured
  // live 2026-12-07 (probe log): title 36..455 x 32..105; the sheets
  // are 176px wide at left 52..228. The webcams slot (index 4) must
  // not intersect either, at either desktop width.
  const webcams = OSINT_PANEL_ORDER.indexOf('osint-webcams-panel');
  const title = { left: 36, top: 32, right: 455, bottom: 105 };
  const sheets = { left: 52, right: 228, top: 266, bottom: 800 };
  const intersects = (a, b) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  for (const [width, height] of [
    [1440, 900],
    [1920, 1080],
  ]) {
    const slot = osintPanelSlot(webcams, width, height);
    const rect = {
      left: width - slot.right - 300,
      right: width - slot.right,
      top: slot.top,
      bottom: slot.top + slot.maxHeight,
    };
    assert.equal(intersects(rect, title), false, `webcams slot meets title at ${width}x${height}`);
    assert.equal(intersects(rect, sheets), false, `webcams slot meets sheets at ${width}x${height}`);
  }
});
