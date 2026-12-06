import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OSINT_PANEL_ORDER,
  osintPanelColumns,
  osintPanelSlot,
} from './osint-panel-layout.js';

// Every slot must be fully inside the viewport: the panel is 300px wide,
// the grid reserves the markets column at right:16px, and each row is
// capped so its bottom stays 16px above the viewport bottom.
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
      slot.top + slot.maxHeight <= viewportHeight - 16,
      `panel ${index} bottom ${slot.top + slot.maxHeight} exceeds ${viewportHeight - 16}`,
    );
    assert.ok(slot.maxHeight > 100, `panel ${index} row too short to use`);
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
