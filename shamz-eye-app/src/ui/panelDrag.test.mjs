// Draggable layer panels: pure geometry + controller behaviour.
//
// The controller runs against a minimal fake DOM in this file (same style as
// railTestFixture.mjs). One behaviour is NOT unit-tested here and is covered
// by the headless verify instead: the post-drag click suppressor. Node's
// EventTarget does not propagate events through a parent chain, so a
// capture-phase stopPropagation on the document cannot be exercised
// faithfully here; the verify drags a real OSINT panel header and proves its
// body does not toggle.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PanelDragController,
  PANEL_DRAG_STORAGE_PREFIX,
  clampPanelPosition,
  cascadeOffset,
  rectsOverlap,
  resolveFloatingRect,
} from './panelDrag.js';

function makeClassList(node) {
  const read = () => new Set((node.className || '').split(' ').filter(Boolean));
  return {
    contains: (name) => read().has(name),
    add: (...names) => {
      const next = read();
      names.forEach((name) => next.add(name));
      node.className = [...next].join(' ');
    },
    remove: (...names) => {
      const next = read();
      names.forEach((name) => next.delete(name));
      node.className = [...next].join(' ');
    },
    toggle: (name, force) => {
      const next = read();
      const on = force !== undefined ? force : !next.has(name);
      if (on) next.add(name);
      else next.delete(name);
      node.className = [...next].join(' ');
      return on;
    },
  };
}

function matchesSimple(el, selector) {
  const sel = selector.trim();
  if (sel.startsWith('#')) return el.id === sel.slice(1);
  if (sel.startsWith('.')) return el.classList.contains(sel.slice(1));
  if (sel === '[data-panel-id]') return el.dataset?.panelId !== undefined;
  if (/^\[data-panel-id="[^"]+"\]$/.test(sel)) {
    return el.dataset?.panelId === sel.match(/"([^"]+)"/)[1];
  }
  return el.tagName?.toLowerCase() === sel;
}

function matchesSelector(el, selector) {
  for (const part of selector.split(',')) {
    const sel = part.trim();
    if (!sel) continue;
    if (sel.includes('>')) {
      const [parentSel, childSel] = sel.split('>').map((s) => s.trim());
      if (
        matchesSimple(el, childSel) &&
        el.parentElement &&
        matchesSimple(el.parentElement, parentSel)
      ) {
        return true;
      }
      continue;
    }
    if (matchesSimple(el, sel)) return true;
  }
  return false;
}

function fakeElement(tag, { id = '', className = '' } = {}) {
  const el = new EventTarget();
  Object.assign(el, {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    id,
    className,
    children: [],
    parentElement: null,
    dataset: {},
    textContent: '',
    _attrs: {},
    _rect: { left: 0, top: 0, width: 300, height: 200 },
  });
  el.classList = makeClassList(el);
  const style = {};
  style.setProperty = (key, value) => {
    style[key] = value;
  };
  style.removeProperty = (key) => {
    delete style[key];
  };
  el.style = style;
  el.getAttribute = (key) => el._attrs[key] ?? null;
  el.setAttribute = (key, value) => {
    el._attrs[key] = String(value);
  };
  el.hasAttribute = (key) => key in el._attrs;
  el.appendChild = (child) => el.insertBefore(child, null);
  el.append = (...nodes) => {
    for (const child of nodes) el.appendChild(child);
  };
  el.insertBefore = (child, reference) => {
    if (child.parentElement) child.parentElement.removeChild(child);
    const index = reference ? el.children.indexOf(reference) : el.children.length;
    el.children.splice(index < 0 ? el.children.length : index, 0, child);
    child.parentElement = el;
    return child;
  };
  el.removeChild = (child) => {
    const index = el.children.indexOf(child);
    if (index >= 0) el.children.splice(index, 1);
    child.parentElement = null;
    return child;
  };
  el.remove = () => el.parentElement?.removeChild(el);
  el.contains = (node) => {
    let current = node;
    while (current) {
      if (current === el) return true;
      current = current.parentElement;
    }
    return false;
  };
  el.getBoundingClientRect = () => {
    // Inline left/top/width set by the drag (float/drag/drop) move the rect,
    // like the real layout does.
    const num = (value, fallback) => {
      const parsed = Number.parseInt(value, 10);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    const left = num(el.style.left, el._rect.left);
    const top = num(el.style.top, el._rect.top);
    const width = num(el.style.width, el._rect.width);
    const height = num(el.style.height, el._rect.height);
    return {
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
    };
  };
  el.matches = (selector) => matchesSelector(el, selector);
  el.closest = (selector) => {
    let current = el;
    while (current) {
      if (matchesSelector(current, selector)) return current;
      current = current.parentElement;
    }
    return null;
  };
  el.querySelector = (selector) => {
    const walk = (node) => {
      for (const child of node.children) {
        if (matchesSelector(child, selector)) return child;
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(el);
  };
  Object.defineProperty(el, 'nextSibling', {
    get() {
      if (!el.parentElement) return null;
      const siblings = el.parentElement.children;
      return siblings[siblings.indexOf(el) + 1] ?? null;
    },
  });
  Object.defineProperty(el, 'firstElementChild', {
    get() {
      return el.children[0] ?? null;
    },
  });
  return el;
}

function fakeDocument() {
  const body = fakeElement('body');
  const doc = new EventTarget();
  doc.body = body;
  doc.createElement = (tag) => fakeElement(tag);
  doc.getElementById = (id) => {
    const walk = (node) => {
      if (node.id === id) return node;
      for (const child of node.children) {
        const found = walk(child);
        if (found) return found;
      }
      return null;
    };
    return walk(body);
  };
  return doc;
}

function fakeWindow({ width = 1440, height = 900 } = {}) {
  const win = new EventTarget();
  win.innerWidth = width;
  win.innerHeight = height;
  win.getComputedStyle = () => ({ getPropertyValue: () => '' });
  return win;
}

function fakeStorage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    _map: map,
  };
}

class FakeMutationObserver {
  constructor(callback) {
    this._callback = callback;
    FakeMutationObserver.instances.push(this);
  }
  observe() {}
  disconnect() {}
  trigger(mutations) {
    this._callback(mutations);
  }
}
FakeMutationObserver.instances = [];

function dispatch(target, type, props = {}) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries(props)) {
    Object.defineProperty(event, key, { value });
  }
  target.dispatchEvent(event);
  return event;
}

/** One rail panel + one body panel, wired like the real templates. */
function harness({ width = 1440, height = 900, stored = {} } = {}) {
  const doc = fakeDocument();
  const win = fakeWindow({ width, height });
  const storage = fakeStorage();
  for (const [id, pos] of Object.entries(stored)) {
    storage.setItem(`${PANEL_DRAG_STORAGE_PREFIX}${id}`, JSON.stringify(pos));
  }
  FakeMutationObserver.instances.length = 0;

  const leftStack = fakeElement('div', { id: 'left-panel-stack' });
  const rightRail = fakeElement('div', { id: 'right-context-rail' });
  doc.body.append(leftStack, rightRail);

  const dataPanel = fakeElement('div', { id: 'data-panel', className: 'panel-collapsible' });
  dataPanel.dataset.panelId = 'data-panel';
  const dataInner = fakeElement('div', { className: 'data-panel-inner' });
  const dataHeader = fakeElement('div', { className: 'panel-header' });
  const dataTitle = fakeElement('span', { className: 'panel-title' });
  const dataCollapse = fakeElement('button', { className: 'panel-collapse-btn' });
  dataHeader.append(dataTitle, dataCollapse);
  const dataList = fakeElement('div', { className: 'data-toggle-list' });
  dataInner.append(dataHeader, dataList);
  dataPanel.append(dataInner);
  dataPanel._rect = { left: 52, top: 266, width: 280, height: 400 };
  leftStack.append(dataPanel);

  const weatherPanel = fakeElement('div', { id: 'weather-panel', className: 'panel-collapsible' });
  weatherPanel.dataset.panelId = 'weather-panel';
  const weatherInner = fakeElement('div', { className: 'weather-panel-inner' });
  const weatherHeader = fakeElement('div', { className: 'panel-header' });
  weatherInner.append(weatherHeader);
  weatherPanel.append(weatherInner);
  weatherPanel._rect = { left: 1094, top: 234, width: 330, height: 300 };
  rightRail.append(weatherPanel);

  const exifPanel = fakeElement('div', { id: 'osint-exiftool-panel' });
  const exifHeader = fakeElement('div');
  const exifInput = fakeElement('input');
  const exifBody = fakeElement('div');
  exifPanel.append(exifHeader, exifInput, exifBody);
  exifPanel._rect = { left: 824, top: 16, width: 300, height: 200 };
  exifPanel.style.position = 'fixed';
  exifPanel.style.right = '332px';
  exifPanel.style.zIndex = '50';
  doc.body.append(exifPanel);

  const controller = new PanelDragController({
    documentRef: doc,
    windowRef: win,
    storage,
    MutationObserverImpl: FakeMutationObserver,
  });
  return {
    doc,
    win,
    storage,
    controller,
    leftStack,
    rightRail,
    dataPanel,
    dataHeader,
    dataTitle,
    dataCollapse,
    weatherPanel,
    weatherHeader,
    exifPanel,
    exifHeader,
    observer: () => FakeMutationObserver.instances[0],
  };
}

function drag(win, doc, target, moves) {
  dispatch(doc, 'pointerdown', { target, clientX: moves[0][0], clientY: moves[0][1], button: 0, pointerId: 1 });
  for (const [x, y] of moves.slice(1)) {
    dispatch(win, 'pointermove', { clientX: x, clientY: y, pointerId: 1 });
  }
  dispatch(win, 'pointerup', { pointerId: 1 });
}

// ── Pure geometry ────────────────────────────────────────────────────────────

test('clamp keeps a panel inside the viewport with its header grabbable', () => {
  const size = { width: 300, height: 200, viewportWidth: 1440, viewportHeight: 900 };
  assert.deepEqual(clampPanelPosition({ left: 100, top: 100, ...size }), { left: 100, top: 100 });
  assert.deepEqual(clampPanelPosition({ left: -400, top: 100, ...size }), { left: -252, top: 100 });
  assert.deepEqual(clampPanelPosition({ left: 1400, top: 100, ...size }), { left: 1392, top: 100 });
  assert.deepEqual(clampPanelPosition({ left: 100, top: 900, ...size }), { left: 100, top: 852 });
  assert.deepEqual(clampPanelPosition({ left: 100, top: -300, ...size }), { left: 100, top: -152 });
});

test('rect overlap honours the margin', () => {
  const a = { left: 0, top: 0, width: 300, height: 200 };
  assert.equal(rectsOverlap(a, { left: 299, top: 0, width: 300, height: 200 }), true);
  assert.equal(rectsOverlap(a, { left: 300, top: 0, width: 300, height: 200 }), false);
  assert.equal(rectsOverlap(a, { left: 305, top: 0, width: 300, height: 200 }, 8), true);
  assert.equal(rectsOverlap(a, { left: 0, top: 500, width: 300, height: 200 }), false);
});

test('cascade steps down-right until clear, then stops at the budget', () => {
  const candidate = { left: 100, top: 100, width: 300, height: 200 };
  assert.deepEqual(cascadeOffset(candidate, []), { left: 100, top: 100 });
  // One placed panel: the candidate clears vertically once its top reaches
  // 100 + 200 + 8 = 308, i.e. after 8 steps (100 + 8 * 28 = 324).
  assert.deepEqual(
    cascadeOffset(candidate, [{ left: 100, top: 100, width: 300, height: 200 }]),
    { left: 324, top: 324 },
  );
  // A second placed panel extends the blocked band to top 336: 9 steps.
  assert.deepEqual(
    cascadeOffset(
      candidate,
      [
        { left: 100, top: 100, width: 300, height: 200 },
        { left: 128, top: 128, width: 300, height: 200 },
      ],
    ),
    { left: 352, top: 352 },
  );
  const capped = cascadeOffset(
    candidate,
    [{ left: 100, top: 100, width: 300, height: 200 }],
    { step: 28, maxSteps: 1 },
  );
  assert.deepEqual(capped, { left: 128, top: 128 });
});

test('resolve clamps, cascades, then clamps again', () => {
  // Clearable: the candidate steps down until its top clears the placed panel.
  const out = resolveFloatingRect({
    left: 1200,
    top: 150,
    width: 300,
    height: 200,
    placed: [{ left: 1092, top: 100, width: 300, height: 200 }],
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.deepEqual(
    { left: out.left, top: out.top },
    { left: 1368, top: 318 },
  );
  assert.equal(
    rectsOverlap(out, { left: 1092, top: 100, width: 300, height: 200 }, 8),
    false,
  );
  // Unclearable corner: both panels cannot fit apart, so staying on-screen
  // wins and the clamped spot stands.
  const cornered = resolveFloatingRect({
    left: 1400,
    top: 850,
    width: 300,
    height: 200,
    placed: [{ left: 1092, top: 652, width: 300, height: 200 }],
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  assert.deepEqual(
    { left: cornered.left, top: cornered.top },
    { left: 1392, top: 852 },
  );
});

// ── Controller ───────────────────────────────────────────────────────────────

test('init marks handles and creates the float layer', () => {
  const h = harness();
  h.controller.init();
  const layer = h.doc.getElementById('panel-float-layer');
  assert.ok(layer);
  assert.equal(h.dataHeader.classList.contains('panel-drag-handle'), true);
  assert.equal(
    h.dataHeader.getAttribute('title'),
    'Drag to move · double-click to dock',
  );
  assert.equal(h.exifHeader.classList.contains('panel-drag-handle'), true);
});

test('dragging a rail panel floats it, moves it, and persists the position', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.dataTitle, [
    [100, 300],
    [110, 310],
    [300, 500],
  ]);
  assert.equal(h.dataPanel.parentElement.id, 'panel-float-layer');
  assert.equal(h.dataPanel.classList.contains('panel-floating'), true);
  assert.equal(h.dataPanel.style.left, '252px');
  assert.equal(h.dataPanel.style.top, '466px');
  const stored = JSON.parse(
    h.storage.getItem(`${PANEL_DRAG_STORAGE_PREFIX}data-panel`),
  );
  assert.equal(stored.left, 252);
  assert.equal(stored.top, 466);
  // A fresh controller restores the stored spot.
  const again = new PanelDragController({
    documentRef: h.doc,
    windowRef: h.win,
    storage: h.storage,
    MutationObserverImpl: FakeMutationObserver,
  });
  again.init();
  assert.equal(h.dataPanel.parentElement.id, 'panel-float-layer');
});

test('a click without movement never floats the panel', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.dataTitle, [[100, 300]]);
  assert.equal(h.dataPanel.parentElement.id, 'left-panel-stack');
  assert.equal(
    h.storage.getItem(`${PANEL_DRAG_STORAGE_PREFIX}data-panel`),
    null,
  );
});

test('a drag starting on the collapse button does not move the panel', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.dataCollapse, [
    [100, 300],
    [300, 500],
  ]);
  assert.equal(h.dataPanel.parentElement.id, 'left-panel-stack');
});

test('double-clicking a floated panel docks it back and clears the position', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.dataTitle, [
    [100, 300],
    [300, 500],
  ]);
  assert.equal(h.dataPanel.parentElement.id, 'panel-float-layer');
  dispatch(h.doc, 'dblclick', { target: h.dataTitle });
  assert.equal(h.dataPanel.parentElement.id, 'left-panel-stack');
  assert.equal(h.dataPanel.classList.contains('panel-floating'), false);
  assert.equal(h.dataPanel.style.left, undefined);
  assert.equal(
    h.storage.getItem(`${PANEL_DRAG_STORAGE_PREFIX}data-panel`),
    null,
  );
});

test('dragging a body layer panel switches it to a left-based user position', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.exifHeader, [
    [900, 50],
    [910, 60],
    [700, 400],
  ]);
  assert.equal(h.exifPanel.dataset.panelDragged, '1');
  assert.equal(h.exifPanel.classList.contains('panel-user-positioned'), true);
  assert.equal(h.exifPanel.style.left, '624px');
  assert.equal(h.exifPanel.style.top, '366px');
  assert.equal(h.exifPanel.style.right, undefined);
  const stored = JSON.parse(
    h.storage.getItem(`${PANEL_DRAG_STORAGE_PREFIX}osint-exiftool-panel`),
  );
  assert.equal(stored.left, 624);
});

test('a dragged body panel keeps its user position on dock (grid slot returns)', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.exifHeader, [
    [900, 50],
    [700, 400],
  ]);
  assert.equal(h.exifPanel.dataset.panelDragged, '1');
  dispatch(h.doc, 'dblclick', { target: h.exifHeader });
  assert.equal(h.exifPanel.dataset.panelDragged, undefined);
  assert.equal(
    h.storage.getItem(`${PANEL_DRAG_STORAGE_PREFIX}osint-exiftool-panel`),
    null,
  );
});

test('restoring two panels at the same stored spot cascades the second', () => {
  const h = harness({
    stored: {
      'data-panel': { left: 400, top: 300 },
      'weather-panel': { left: 400, top: 300 },
    },
  });
  h.controller.init();
  assert.equal(h.dataPanel.parentElement.id, 'panel-float-layer');
  assert.equal(h.weatherPanel.parentElement.id, 'panel-float-layer');
  const a = h.dataPanel.getBoundingClientRect();
  const b = h.weatherPanel.getBoundingClientRect();
  assert.equal(rectsOverlap(a, b, 8), false);
  // The first restored keeps its stored spot; the second steps down-right
  // until it clears the first (11 steps: left 400 -> 708, top 300 -> 608).
  assert.deepEqual(
    { left: h.dataPanel.style.left, top: h.dataPanel.style.top },
    { left: '400px', top: '300px' },
  );
  assert.equal(h.weatherPanel.style.left, '708px');
  assert.equal(h.weatherPanel.style.top, '608px');
});

test('a late-appearing body panel is bound and restored by the observer', () => {
  const h = harness({
    stored: { 'osint-sherlock-panel': { left: 500, top: 200 } },
  });
  h.controller.init();
  const panel = fakeElement('div', { id: 'osint-sherlock-panel' });
  const header = fakeElement('div');
  panel.append(header);
  panel._rect = { left: 500, top: 200, width: 300, height: 200 };
  h.doc.body.append(panel);
  h.observer().trigger([{ addedNodes: [panel] }]);
  assert.equal(header.classList.contains('panel-drag-handle'), true);
  assert.equal(panel.dataset.panelDragged, '1');
  assert.equal(panel.style.left, '500px');
  assert.equal(panel.style.top, '200px');
});

test('dragging is disabled on phone widths', () => {
  const h = harness({ width: 390, height: 844 });
  h.controller.init();
  assert.equal(h.controller.dragEnabled(), false);
  drag(h.win, h.doc, h.dataTitle, [
    [100, 300],
    [300, 500],
  ]);
  assert.equal(h.dataPanel.parentElement.id, 'left-panel-stack');
});

test('crossing into mobile docks rail panels and back out re-floats them', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.dataTitle, [
    [100, 300],
    [300, 500],
  ]);
  assert.equal(h.dataPanel.parentElement.id, 'panel-float-layer');
  h.win.innerWidth = 390;
  dispatch(h.win, 'resize');
  assert.equal(h.dataPanel.parentElement.id, 'left-panel-stack');
  // Stored position survives the dock…
  assert.notEqual(
    h.storage.getItem(`${PANEL_DRAG_STORAGE_PREFIX}data-panel`),
    null,
  );
  h.win.innerWidth = 1440;
  dispatch(h.win, 'resize');
  assert.equal(h.dataPanel.parentElement.id, 'panel-float-layer');
});

test('dragging far off-screen clamps the panel into the viewport', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.dataTitle, [
    [100, 300],
    [3000, 2000],
  ]);
  const left = Number.parseInt(h.dataPanel.style.left, 10);
  const top = Number.parseInt(h.dataPanel.style.top, 10);
  assert.ok(left <= 1440 - 48 && left >= -252);
  assert.ok(top <= 900 - 48 && top >= -152);
});

test('destroy docks floating panels and removes the layer', () => {
  const h = harness();
  h.controller.init();
  drag(h.win, h.doc, h.dataTitle, [
    [100, 300],
    [300, 500],
  ]);
  h.controller.destroy();
  assert.equal(h.dataPanel.parentElement.id, 'left-panel-stack');
  assert.equal(h.doc.getElementById('panel-float-layer'), null);
  // …but the stored position survives teardown.
  assert.notEqual(
    h.storage.getItem(`${PANEL_DRAG_STORAGE_PREFIX}data-panel`),
    null,
  );
});
