// Desktop layout for the OSINT tool panels (Fix 2, layer-test sweep 2026-12-06).
//
// The 12 OSINT panels used to sit on a fixed +316px `right:` grid
// (332–3808px), so at 1440px only three were fully on-screen and at 1920px
// six were off-screen entirely. This module lays them out in a grid that
// always fits the viewport: as many 300px columns as fit, wrapping into
// rows, each row capped so its bottom stays inside the viewport.
//
// Column 0 (right:16px) belongs to the shamz-markets panel, so the OSINT
// grid starts at right:332px. The phone sheet is untouched: below 720px
// (the mobile-shell media query) this module does nothing, and while a
// panel is borrowed into the sheet its CSS wins with !important anyway.
// Panels borrowed into the sheet are skipped by the resize pass because
// they are not parented to <body> while borrowed.

export const OSINT_PANEL_WIDTH = 300;
export const OSINT_PANEL_GAP = 16;
export const OSINT_PANEL_TOP = 16;
// First OSINT column: one panel width + gap past the markets column.
export const OSINT_PANEL_FIRST_RIGHT = 332;
// Above the mobile-shell media query (max-width: 720px).
export const OSINT_PANEL_DESKTOP_MIN_WIDTH = 721;

// Left-to-right order of the old fixed grid (right: 332 → 3808px).
export const OSINT_PANEL_ORDER = Object.freeze([
  'osint-exiftool-panel',
  'osint-sherlock-panel',
  'osint-holehe-panel',
  'osint-framework-panel',
  'osint-webcams-panel',
  'osint-hunter-panel',
  'osint-worldmonitor-panel',
  'osint-maigret-panel',
  'osint-amass-panel',
  'osint-subfinder-panel',
  'osint-theharvester-panel',
  'osint-voter-records-panel',
]);

export function osintPanelColumns(viewportWidth) {
  const usable = viewportWidth - OSINT_PANEL_FIRST_RIGHT - OSINT_PANEL_GAP;
  return Math.max(
    1,
    Math.floor(usable / (OSINT_PANEL_WIDTH + OSINT_PANEL_GAP)),
  );
}

/**
 * Grid slot for one OSINT panel. Every returned slot is fully inside the
 * viewport: right >= 16, right + 300 <= viewportWidth, top >= 16 and
 * top + maxHeight <= viewportHeight - 16.
 */
export function osintPanelSlot(index, viewportWidth, viewportHeight) {
  const columns = osintPanelColumns(viewportWidth);
  const rows = Math.ceil(OSINT_PANEL_ORDER.length / columns);
  const column = index % columns;
  const row = Math.floor(index / columns);
  const right =
    OSINT_PANEL_FIRST_RIGHT +
    (columns - 1 - column) * (OSINT_PANEL_WIDTH + OSINT_PANEL_GAP);
  const rowHeight =
    (viewportHeight - 2 * OSINT_PANEL_TOP - (rows - 1) * OSINT_PANEL_GAP) /
    rows;
  const top = OSINT_PANEL_TOP + row * (rowHeight + OSINT_PANEL_GAP);
  return {
    right: Math.round(right),
    top: Math.round(top),
    maxHeight: Math.max(0, Math.floor(rowHeight)),
    columns,
    rows,
  };
}

/** Position one panel in its desktop grid slot. No-op off-desktop. */
export function placeOsintPanel(panel, index) {
  if (!panel || typeof globalThis.window === 'undefined') return false;
  const { innerWidth, innerHeight } = globalThis.window;
  if (innerWidth < OSINT_PANEL_DESKTOP_MIN_WIDTH) return false;
  const slot = osintPanelSlot(index, innerWidth, innerHeight);
  panel.style.right = `${slot.right}px`;
  panel.style.top = `${slot.top}px`;
  panel.style.maxHeight = `${slot.maxHeight}px`;
  panel.style.overflowY = 'auto';
  return true;
}

/** Re-position every OSINT panel currently mounted on <body>. */
export function layoutOsintPanels() {
  if (typeof globalThis.document === 'undefined') return;
  for (const [index, id] of OSINT_PANEL_ORDER.entries()) {
    const panel = globalThis.document.getElementById(id);
    // A panel borrowed into the mobile sheet rail is not on <body>; the
    // sheet owns its geometry while borrowed, so skip it here.
    if (panel && panel.parentElement === globalThis.document.body)
      placeOsintPanel(panel, index);
  }
}

let resizeBound = false;

/** Re-run the layout on viewport resize. Safe to call from every layer. */
export function bindOsintPanelLayout() {
  if (resizeBound || typeof globalThis.window === 'undefined') return;
  resizeBound = true;
  globalThis.window.addEventListener('resize', layoutOsintPanels);
}
