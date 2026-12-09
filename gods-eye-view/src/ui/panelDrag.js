/** Draggable layer panels (desktop).
 *
 * $shamz's 2026-12-08 report: on desktop the layer boxes/panels are FIXED
 * and cannot be moved, and text overlaps when certain layers are on. There
 * are two fixed panel worlds here — the rail panels (`.panel-collapsible`
 * in `#left-panel-stack` / `#right-context-rail`, laid out in flow by the
 * rail engine) and the body layer panels (the 14 OSINT panels + the
 * shamz-markets panel, `position:fixed` on `<body>` in grid slots from
 * `osint-panel-layout.js`). This controller makes both draggable by their
 * header handle (pointer + touch), persists each position per panel, and
 * auto-offsets a panel that would land on top of an already-floating one.
 *
 * A floating rail panel leaves its rail (into `#panel-float-layer`), so the
 * rail engine stops counting it and the gap closes; double-clicking its
 * header docks it back to its recorded home. A body panel floats in place
 * (left-based instead of right-based) and `placeOsintPanel` skips it while
 * `dataset.panelDragged` is set, so a resize never yanks it back to its
 * grid slot. Dragging is a desktop behaviour: below 721px (the mobile-shell
 * threshold) panels stay in their sheets/rails, and crossing into mobile
 * docks floating rail panels back (their stored positions are kept, so they
 * re-float when the viewport goes wide again). The phone borrow flow in
 * `mobileShell.js` is parent-agnostic and is not touched.
 *
 * @module ui/panelDrag
 */
import { t, msg } from '../i18n/index.js';
import {
  OSINT_PANEL_ORDER,
  placeOsintPanel,
} from '../layers/osint-panel-layout.js';

/** Versioned localStorage namespace for dragged positions (v8 keys are retired). */
export const PANEL_DRAG_STORAGE_PREFIX = 'godsEyeView.v9.panelPos.';
/** Above the mobile-shell media query (max-width: 720px). */
export const PANEL_DRAG_DESKTOP_MIN_WIDTH = 721;
/** Pointer travel before a press becomes a drag; below it, a click still clicks. */
export const PANEL_DRAG_THRESHOLD_PX = 4;
/** Cascade step when a floated panel would land on an already-floating one. */
export const PANEL_DRAG_CASCADE_STEP_PX = 28;
export const PANEL_DRAG_CASCADE_MAX_STEPS = 24;
/** Keep at least this much of a panel on screen so its header stays grabbable. */
export const PANEL_DRAG_VISIBLE_MIN_PX = 48;
export const PANEL_FLOAT_LAYER_ID = 'panel-float-layer';
/** Marker a body layer panel carries while it holds a user position. */
export const PANEL_DRAGGED_DATASET_KEY = 'panelDragged';
export const PANEL_DRAG_BOUND_DATASET_KEY = 'panelDragBound';

/** Body-mounted layer panels, in grid order: markets first, then the OSINT set. */
export const BODY_LAYER_PANEL_IDS = Object.freeze([
  'shamz-markets-panel',
  ...OSINT_PANEL_ORDER,
]);

const BODY_LAYER_PANEL_SELECTOR = BODY_LAYER_PANEL_IDS.map(
  (id) => `#${id}`,
).join(', ');
const RAIL_STACK_IDS = Object.freeze(['left-panel-stack', 'right-context-rail']);
const INTERACTIVE_SELECTOR =
  'button, input, select, textarea, a, [data-no-drag]';
/** Inner wrappers whose non-header children hide when a floated panel collapses. */
const FLOAT_COLLAPSE_INNER_SELECTOR =
  '.data-panel-inner, .cctv-panel-inner, .scene-panel-inner, ' +
  '.street-level-panel-inner, .weather-panel-inner, ' +
  '.recent-imagery-panel-inner, .global-context-panel-inner';

/**
 * Clamp a panel rect's top-left so at least PANEL_DRAG_VISIBLE_MIN_PX of it
 * stays inside the viewport on every side.
 */
export function clampPanelPosition({
  left,
  top,
  width,
  height,
  viewportWidth,
  viewportHeight,
}) {
  const minVisible = PANEL_DRAG_VISIBLE_MIN_PX;
  const minLeft = Math.min(0, minVisible - width);
  const maxLeft = Math.max(0, viewportWidth - minVisible);
  const minTop = Math.min(0, minVisible - height);
  const maxTop = Math.max(0, viewportHeight - minVisible);
  return {
    left: Math.min(Math.max(left, minLeft), maxLeft),
    top: Math.min(Math.max(top, minTop), maxTop),
  };
}

/** Whether two panel rects intersect (with an optional margin around each). */
export function rectsOverlap(a, b, margin = 0) {
  return (
    a.left < b.left + b.width + margin &&
    b.left < a.left + a.width + margin &&
    a.top < b.top + b.height + margin &&
    b.top < a.top + a.height + margin
  );
}

/**
 * Shift a candidate top-left down-right in cascade steps until it clears
 * every placed rect, or the step budget runs out (then the last spot stands).
 */
export function cascadeOffset(
  candidate,
  placed,
  {
    step = PANEL_DRAG_CASCADE_STEP_PX,
    maxSteps = PANEL_DRAG_CASCADE_MAX_STEPS,
  } = {},
) {
  let { left, top } = candidate;
  for (let stepIndex = 0; stepIndex < maxSteps; stepIndex += 1) {
    const rect = { left, top, width: candidate.width, height: candidate.height };
    if (!placed.some((other) => rectsOverlap(rect, other, 8))) {
      return { left, top };
    }
    left += step;
    top += step;
  }
  return { left, top };
}

/**
 * Clamp a floating rect into the viewport, cascade it off other floating
 * panels, then clamp again (the cascade can push it past an edge).
 *
 * The cascade steps are clamped as they go: a panel pinned at the right
 * edge can only clear by moving down, so testing overlap at the unclamped
 * step would stop early and the final clamp would push it back into the
 * panel it just cleared. When the viewport cannot fit both panels apart
 * (e.g. both wedged in the same corner), staying on-screen wins and the
 * clamped spot stands.
 */
export function resolveFloatingRect({
  left,
  top,
  width,
  height,
  placed = [],
  viewportWidth,
  viewportHeight,
}) {
  let pos = clampPanelPosition({
    left,
    top,
    width,
    height,
    viewportWidth,
    viewportHeight,
  });
  for (let stepIndex = 0; stepIndex < PANEL_DRAG_CASCADE_MAX_STEPS; stepIndex += 1) {
    const rect = { ...pos, width, height };
    if (!placed.some((other) => rectsOverlap(rect, other, 8))) {
      return { ...pos, width, height };
    }
    const stepped = clampPanelPosition({
      left: pos.left + PANEL_DRAG_CASCADE_STEP_PX,
      top: pos.top + PANEL_DRAG_CASCADE_STEP_PX,
      width,
      height,
      viewportWidth,
      viewportHeight,
    });
    if (stepped.left === pos.left && stepped.top === pos.top) {
      return { ...pos, width, height };
    }
    pos = stepped;
  }
  return { ...pos, width, height };
}

function storageOrNull(storage) {
  if (storage) return storage;
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** Owns drag-to-move for every layer panel. See the module header. */
export class PanelDragController {
  constructor({
    documentRef = globalThis.document,
    windowRef = globalThis.window,
    storage = null,
    MutationObserverImpl = globalThis.MutationObserver,
  } = {}) {
    this._documentRef = documentRef;
    this._windowRef = windowRef;
    this._storage = storageOrNull(storage);
    this._MutationObserverImpl = MutationObserverImpl;
    this._destroyed = false;
    this._homes = new Map();
    this._drag = null;
    this._floatLayer = null;
    this._observer = null;
    this._desktopMode = null;
    this._clickSuppressorTimer = null;
    this._boundPointerDown = (event) => this._onPointerDown(event);
    this._boundDblClick = (event) => this._onDblClick(event);
    this._boundResize = () => this._onResize();
    this._boundPointerMove = (event) => this._onPointerMove(event);
    this._boundPointerUp = (event) => this._onPointerUp(event);
    this._boundMutation = (mutations) => this._onMutations(mutations);
  }

  init() {
    if (this._destroyed || this._floatLayer) return;
    this._ensureFloatLayer();
    this._documentRef.addEventListener?.(
      'pointerdown',
      this._boundPointerDown,
    );
    this._documentRef.addEventListener?.('dblclick', this._boundDblClick);
    this._windowRef.addEventListener?.('resize', this._boundResize);
    this._desktopMode = this._isDesktopViewport() && !this._isMobileShell();
    for (const panel of this._railPanels()) {
      this._bindPanel(panel);
      this.restorePanel(panel);
    }
    for (const id of BODY_LAYER_PANEL_IDS) {
      const panel = this._documentRef.getElementById?.(id);
      if (panel) {
        this._bindPanel(panel);
        this.restorePanel(panel);
      }
    }
    if (typeof this._MutationObserverImpl === 'function') {
      this._observer = new this._MutationObserverImpl(this._boundMutation);
      this._observer.observe?.(this._documentRef.body, { childList: true });
    }
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._endDrag({ save: false });
    this._observer?.disconnect?.();
    this._observer = null;
    if (this._clickSuppressorTimer !== null) {
      clearTimeout(this._clickSuppressorTimer);
      this._clickSuppressorTimer = null;
    }
    this._documentRef.removeEventListener?.(
      'pointerdown',
      this._boundPointerDown,
    );
    this._documentRef.removeEventListener?.('dblclick', this._boundDblClick);
    this._windowRef.removeEventListener?.('resize', this._boundResize);
    if (this._floatLayer) {
      for (const panel of [...(this._floatLayer.children ?? [])]) {
        this.dockPanel(panel, { keepStored: true });
      }
      this._floatLayer.remove?.();
      this._floatLayer = null;
    }
  }

  /** Dragging runs only on desktop viewports outside the mobile shell. */
  dragEnabled() {
    return this._isDesktopViewport() && !this._isMobileShell();
  }

  _isDesktopViewport() {
    const width = this._windowRef?.innerWidth;
    if (typeof width !== 'number') return true;
    return width >= PANEL_DRAG_DESKTOP_MIN_WIDTH;
  }

  _isMobileShell() {
    const body = this._documentRef?.body;
    if (!body) return false;
    return (
      body.classList?.contains('mobile-shell') === true ||
      body.hasAttribute?.('data-mobile-sheet') === true
    );
  }

  _isRailPanel(panel) {
    if (!panel) return false;
    const parent = panel.parentElement;
    return (
      (panel.dataset?.panelId !== undefined ||
        panel.hasAttribute?.('data-panel-id') === true) &&
      (RAIL_STACK_IDS.includes(parent?.id) || parent === this._floatLayer)
    );
  }

  _isBodyLayerPanel(panel) {
    return (
      Boolean(panel) &&
      BODY_LAYER_PANEL_IDS.includes(panel.id) &&
      panel.parentElement === this._documentRef?.body
    );
  }

  isDraggablePanel(panel) {
    return this._isRailPanel(panel) || this._isBodyLayerPanel(panel);
  }

  _railPanels() {
    const out = [];
    for (const stackId of RAIL_STACK_IDS) {
      const stack = this._documentRef.getElementById?.(stackId);
      if (!stack) continue;
      for (const child of stack.children ?? []) {
        if (
          child.dataset?.panelId !== undefined ||
          child.hasAttribute?.('data-panel-id') === true
        ) {
          out.push(child);
        }
      }
    }
    return out;
  }

  /** The panel an event target belongs to, if it is a draggable one. */
  panelForTarget(target) {
    if (!target?.closest) return null;
    const railPanel = target.closest('[data-panel-id]');
    if (railPanel && this.isDraggablePanel(railPanel)) return railPanel;
    const bodyPanel = target.closest(BODY_LAYER_PANEL_SELECTOR);
    if (bodyPanel && this.isDraggablePanel(bodyPanel)) return bodyPanel;
    return null;
  }

  /** The header that starts a drag: the rail header, or a body panel's first child. */
  findHandle(panel) {
    if (!panel) return null;
    if (this._isBodyLayerPanel(panel) || BODY_LAYER_PANEL_IDS.includes(panel.id)) {
      return panel.firstElementChild ?? null;
    }
    return panel.querySelector?.('.panel-header, .pp-header-row') ?? null;
  }

  _bindPanel(panel) {
    if (!panel || panel.dataset?.[PANEL_DRAG_BOUND_DATASET_KEY] === '1') return;
    panel.dataset[PANEL_DRAG_BOUND_DATASET_KEY] = '1';
    const handle = this.findHandle(panel);
    if (!handle) return;
    handle.classList?.add('panel-drag-handle');
    if (!handle.getAttribute?.('title')) {
      handle.setAttribute?.(
        'title',
        t(msg('Drag to move · double-click to dock')),
      );
    }
  }

  _ensureFloatLayer() {
    if (this._floatLayer) return this._floatLayer;
    // Reuse a layer an earlier controller already made (never two).
    const existing = this._documentRef.getElementById?.(PANEL_FLOAT_LAYER_ID);
    if (existing) {
      this._floatLayer = existing;
      return existing;
    }
    const layer = this._documentRef.createElement?.('div');
    if (!layer) return null;
    layer.id = PANEL_FLOAT_LAYER_ID;
    this._documentRef.body?.appendChild?.(layer);
    this._floatLayer = layer;
    return layer;
  }

  _viewportSize() {
    return {
      viewportWidth: this._windowRef?.innerWidth ?? 0,
      viewportHeight: this._windowRef?.innerHeight ?? 0,
    };
  }

  /** Live rects of every floating panel except `exceptId`, for cascading. */
  _floatingRects(exceptId = null) {
    const rects = [];
    const collect = (panel) => {
      if (!panel || panel.id === exceptId) return;
      if (typeof panel.getBoundingClientRect !== 'function') return;
      const rect = panel.getBoundingClientRect();
      rects.push({
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });
    };
    for (const panel of this._floatLayer?.children ?? []) collect(panel);
    for (const id of BODY_LAYER_PANEL_IDS) {
      const panel = this._documentRef.getElementById?.(id);
      if (panel?.dataset?.[PANEL_DRAGGED_DATASET_KEY] === '1') collect(panel);
    }
    return rects;
  }

  _floatWidth(panel, rect) {
    // A collapsed rail panel measures its narrow launcher width; float it at
    // its expanded width so opening it later does not stay pinched.
    const computed = this._windowRef?.getComputedStyle?.(panel);
    const expanded = Number.parseFloat(
      computed?.getPropertyValue?.('--panel-expanded-width') ?? '',
    );
    if (Number.isFinite(expanded) && expanded > 0) return expanded;
    return rect.width || 300;
  }

  /**
   * Float a panel at a position (clamped + cascaded unless told otherwise).
   * Rail panels move into the float layer; body panels switch to left-based
   * inline positioning in place. Persists the position.
   */
  floatPanel(panel, { left, top, cascade = true } = {}) {
    if (!panel || !this.isDraggablePanel(panel)) return false;
    const rect =
      typeof panel.getBoundingClientRect === 'function'
        ? panel.getBoundingClientRect()
        : { left: 0, top: 0, width: 300, height: 200 };
    const width = this._isRailPanel(panel)
      ? this._floatWidth(panel, rect)
      : rect.width || 300;
    const resolved = resolveFloatingRect({
      left: left ?? rect.left,
      top: top ?? rect.top,
      width,
      height: rect.height || 200,
      placed: cascade ? this._floatingRects(panel.id) : [],
      ...this._viewportSize(),
    });
    if (this._isRailPanel(panel)) {
      if (!this._homes.has(panel.id)) {
        this._homes.set(panel.id, {
          parent: panel.parentElement,
          nextSibling: panel.nextSibling,
        });
      }
      const layer = this._ensureFloatLayer();
      if (!layer) return false;
      layer.appendChild(panel);
      panel.classList?.add('panel-floating');
      panel.style.width = `${Math.round(width)}px`;
    } else {
      panel.dataset[PANEL_DRAGGED_DATASET_KEY] = '1';
      panel.classList?.add('panel-user-positioned');
      panel.style.removeProperty?.('right');
    }
    panel.style.left = `${Math.round(resolved.left)}px`;
    panel.style.top = `${Math.round(resolved.top)}px`;
    this._savePosition(panel.id, resolved);
    return true;
  }

  /** Whether a panel currently holds a dragged position. */
  isFloating(panel) {
    if (!panel) return false;
    if (this._isRailPanel(panel)) return panel.parentElement === this._floatLayer;
    return panel.dataset?.[PANEL_DRAGGED_DATASET_KEY] === '1';
  }

  /**
   * Dock a panel back where it belongs: rail panels return to their recorded
   * home, body OSINT panels re-take their grid slot, markets resets to its
   * corner. Clears the stored position unless `keepStored` is set (mobile
   * transitions and teardown keep it so the panel re-floats on desktop).
   */
  dockPanel(panel, { keepStored = false } = {}) {
    if (!panel) return false;
    if (this._isRailPanel(panel)) {
      const home = this._homes.get(panel.id);
      if (home?.parent) {
        home.parent.insertBefore?.(panel, home.nextSibling ?? null);
      }
      this._homes.delete(panel.id);
      panel.classList?.remove('panel-floating');
      panel.style.removeProperty?.('left');
      panel.style.removeProperty?.('top');
      panel.style.removeProperty?.('width');
    } else if (BODY_LAYER_PANEL_IDS.includes(panel.id)) {
      if (panel.dataset) delete panel.dataset[PANEL_DRAGGED_DATASET_KEY];
      panel.classList?.remove('panel-user-positioned');
      panel.style.removeProperty?.('left');
      if (OSINT_PANEL_ORDER.includes(panel.id)) {
        placeOsintPanel(panel, OSINT_PANEL_ORDER.indexOf(panel.id));
      } else {
        // shamz-markets-panel: back to its corner.
        panel.style.right = '16px';
        panel.style.top = '16px';
      }
    } else {
      return false;
    }
    if (!keepStored) this._clearPosition(panel.id);
    return true;
  }

  /** Re-apply a stored position, if the panel has one and dragging is on. */
  restorePanel(panel) {
    if (!panel) return false;
    const stored = this._readPosition(panel.id);
    if (!stored) return false;
    if (!this.dragEnabled()) return false;
    return this.floatPanel(panel, {
      left: stored.left,
      top: stored.top,
      cascade: true,
    });
  }

  _readPosition(panelId) {
    if (!panelId || !this._storage) return null;
    try {
      const raw = this._storage.getItem?.(
        `${PANEL_DRAG_STORAGE_PREFIX}${panelId}`,
      );
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        !parsed ||
        !Number.isFinite(parsed.left) ||
        !Number.isFinite(parsed.top)
      ) {
        return null;
      }
      return { left: parsed.left, top: parsed.top };
    } catch {
      return null;
    }
  }

  _savePosition(panelId, { left, top }) {
    if (!panelId || !this._storage) return;
    try {
      this._storage.setItem?.(
        `${PANEL_DRAG_STORAGE_PREFIX}${panelId}`,
        JSON.stringify({ left: Math.round(left), top: Math.round(top) }),
      );
    } catch {
      // storage unavailable
    }
  }

  _clearPosition(panelId) {
    if (!panelId || !this._storage) return;
    try {
      this._storage.removeItem?.(`${PANEL_DRAG_STORAGE_PREFIX}${panelId}`);
    } catch {
      // storage unavailable
    }
  }

  _onPointerDown(event) {
    if (this._destroyed || this._drag) return;
    if (!this.dragEnabled()) return;
    if (typeof event.button === 'number' && event.button !== 0) return;
    const panel = this.panelForTarget(event.target);
    if (!panel) return;
    const handle = this.findHandle(panel);
    if (!handle || handle.contains?.(event.target) !== true) return;
    if (
      event.target !== handle &&
      event.target?.closest?.(INTERACTIVE_SELECTOR)
    ) {
      return;
    }
    this._drag = {
      panel,
      handle,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
      baseRect: null,
      prevZIndex: panel.style?.zIndex ?? '',
    };
    this._windowRef.addEventListener?.('pointermove', this._boundPointerMove);
    this._windowRef.addEventListener?.('pointerup', this._boundPointerUp);
    this._windowRef.addEventListener?.('pointercancel', this._boundPointerUp);
  }

  _onPointerMove(event) {
    const drag = this._drag;
    if (!drag) return;
    if (
      drag.pointerId !== undefined &&
      event.pointerId !== undefined &&
      event.pointerId !== drag.pointerId
    ) {
      return;
    }
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.dragging) {
      if (Math.hypot(dx, dy) <= PANEL_DRAG_THRESHOLD_PX) return;
      drag.dragging = true;
      this.floatPanel(drag.panel, { cascade: false });
      const rect = drag.panel.getBoundingClientRect();
      drag.baseRect = { left: rect.left, top: rect.top };
      drag.panel.classList?.add('panel-dragging');
      this._documentRef.body?.classList?.add('panel-drag-active');
      // Rise above the other panels while dragging, then hand the z-index back.
      drag.panel.style.zIndex = '130';
      // The float layer is last in DOM order, so a rail panel dragged again
      // also comes to the front of the floating stack.
      if (this._isRailPanel(drag.panel)) this._floatLayer?.appendChild?.(drag.panel);
    }
    const rect = drag.panel.getBoundingClientRect();
    const next = clampPanelPosition({
      left: drag.baseRect.left + dx,
      top: drag.baseRect.top + dy,
      width: rect.width,
      height: rect.height,
      ...this._viewportSize(),
    });
    drag.panel.style.left = `${Math.round(next.left)}px`;
    drag.panel.style.top = `${Math.round(next.top)}px`;
  }

  _onPointerUp() {
    const drag = this._drag;
    if (!drag) return;
    this._endDrag({ save: true });
  }

  _endDrag({ save }) {
    const drag = this._drag;
    this._drag = null;
    this._windowRef.removeEventListener?.(
      'pointermove',
      this._boundPointerMove,
    );
    this._windowRef.removeEventListener?.('pointerup', this._boundPointerUp);
    this._windowRef.removeEventListener?.(
      'pointercancel',
      this._boundPointerUp,
    );
    if (!drag || !drag.dragging) return;
    drag.panel.classList?.remove('panel-dragging');
    this._documentRef.body?.classList?.remove('panel-drag-active');
    drag.panel.style.zIndex = drag.prevZIndex;
    // The click that follows a real drag lands on the header right after
    // pointerup: arm the suppressor here, not at drag start, so a long
    // drag cannot outlast its window (body-panel headers toggle on click).
    this._armClickSuppressor(drag.panel);
    if (save) {
      const rect = drag.panel.getBoundingClientRect();
      this._savePosition(drag.panel.id, { left: rect.left, top: rect.top });
    }
  }

  _armClickSuppressor(panel) {
    if (this._clickSuppressorTimer !== null) {
      clearTimeout(this._clickSuppressorTimer);
      this._clickSuppressorTimer = null;
    }
    const handler = (event) => {
      if (panel.contains?.(event.target)) {
        event.preventDefault?.();
        event.stopPropagation?.();
      }
      this._documentRef.removeEventListener?.('click', handler, true);
      if (this._clickSuppressorTimer !== null) {
        clearTimeout(this._clickSuppressorTimer);
        this._clickSuppressorTimer = null;
      }
    };
    this._documentRef.addEventListener?.('click', handler, true);
    this._clickSuppressorTimer = setTimeout(() => {
      this._documentRef.removeEventListener?.('click', handler, true);
      this._clickSuppressorTimer = null;
    }, 400);
  }

  _onDblClick(event) {
    if (this._destroyed || !this.dragEnabled()) return;
    const panel = this.panelForTarget(event.target);
    if (!panel || !this.isFloating(panel)) return;
    const handle = this.findHandle(panel);
    if (!handle || handle.contains?.(event.target) !== true) return;
    if (
      event.target !== handle &&
      event.target?.closest?.(INTERACTIVE_SELECTOR)
    ) {
      return;
    }
    this.dockPanel(panel);
  }

  _onResize() {
    const nowDesktop = this._isDesktopViewport() && !this._isMobileShell();
    if (this._desktopMode === null) this._desktopMode = nowDesktop;
    if (nowDesktop !== this._desktopMode) {
      this._desktopMode = nowDesktop;
      if (!nowDesktop) {
        // Phone sheets own the rails now: dock floating rail panels back
        // (stored positions kept, so they re-float on desktop).
        for (const panel of [...(this._floatLayer?.children ?? [])]) {
          this.dockPanel(panel, { keepStored: true });
        }
      } else {
        for (const panel of this._railPanels()) this.restorePanel(panel);
      }
    }
    // Keep every floating panel inside the new viewport.
    const size = this._viewportSize();
    for (const panel of this._allFloatingPanels()) {
      if (typeof panel.getBoundingClientRect !== 'function') continue;
      const rect = panel.getBoundingClientRect();
      const next = clampPanelPosition({ ...rect, ...size });
      if (next.left !== rect.left) {
        panel.style.left = `${Math.round(next.left)}px`;
      }
      if (next.top !== rect.top) {
        panel.style.top = `${Math.round(next.top)}px`;
      }
    }
  }

  _allFloatingPanels() {
    const out = [...(this._floatLayer?.children ?? [])];
    for (const id of BODY_LAYER_PANEL_IDS) {
      const panel = this._documentRef.getElementById?.(id);
      if (panel?.dataset?.[PANEL_DRAGGED_DATASET_KEY] === '1') out.push(panel);
    }
    return out;
  }

  _onMutations(mutations) {
    for (const mutation of mutations ?? []) {
      for (const node of mutation.addedNodes ?? []) {
        if (!node || node.nodeType !== 1) continue;
        if (!this.isDraggablePanel(node)) continue;
        this._bindPanel(node);
        this.restorePanel(node);
      }
    }
  }
}

export { FLOAT_COLLAPSE_INNER_SELECTOR };
