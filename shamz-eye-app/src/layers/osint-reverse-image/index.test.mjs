// Expandable Reverse Image Search panel (mobile fix, 2026-12-07): the gold
// panel was a thin box whose file chooser was clipped at its bottom edge,
// because the sheet's column flex shrank it below its content height and
// its header only hid the results body. It is now a real collapsible panel:
// a header button with a chevron toggles the whole content (file chooser,
// URL field, Run button, results). Phones start collapsed; desktop starts
// expanded, as before.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createOsintReverseImageLayer } from './index.js';

function fakeElement(tag, doc) {
  const listeners = new Map();
  const el = {
    tagName: tag.toUpperCase(),
    children: [],
    style: {},
    dataset: {},
    attributes: new Map(),
    textContent: '',
    disabled: false,
    value: '',
    hidden: false,
    parentElement: null,
    append(...kids) {
      for (const kid of kids) {
        kid.parentElement = el;
        el.children.push(kid);
      }
    },
    appendChild(kid) {
      el.append(kid);
      return kid;
    },
    remove() {
      const siblings = el.parentElement?.children;
      if (siblings) siblings.splice(siblings.indexOf(el), 1);
      el.parentElement = null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type) ?? [];
      listeners.set(
        type,
        list.filter((entry) => entry !== fn),
      );
    },
    dispatch(type) {
      for (const fn of listeners.get(type) ?? []) fn({});
    },
    setAttribute(key, value) {
      el.attributes.set(key, String(value));
    },
    getAttribute(key) {
      return el.attributes.get(key) ?? null;
    },
    querySelector() {
      return null;
    },
  };
  return el;
}

function setup({ mobile }) {
  const doc = {
    createElement: (tag) => fakeElement(tag, doc),
    body: fakeElement('body', null),
  };
  doc.body.ownerDocument = doc;
  const savedWindow = globalThis.window;
  const savedDocument = globalThis.document;
  globalThis.window = {
    innerWidth: mobile ? 390 : 1440,
    innerHeight: mobile ? 844 : 900,
    matchMedia: (query) => ({
      matches: mobile && query === '(max-width: 720px)',
      addEventListener() {},
      removeEventListener() {},
    }),
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.document = doc;
  const layer = createOsintReverseImageLayer({
    source: {
      startSearch: async () => ({ id: '1', status: 'done', results: [] }),
      getJob: async (id) => ({ id, status: 'done', results: [] }),
      getStatus: async () => ({
        visionAvailable: false,
        saucenaoAvailable: false,
      }),
    },
  });
  layer.init();
  const panel = doc.body.children[0];
  return {
    layer,
    doc,
    panel,
    header: panel.children[0],
    content: panel.children[1],
    teardown() {
      layer.destroy();
      if (savedWindow === undefined) delete globalThis.window;
      else globalThis.window = savedWindow;
      if (savedDocument === undefined) delete globalThis.document;
      else globalThis.document = savedDocument;
    },
  };
}

test('phone: panel starts collapsed as a thin header row', () => {
  const { panel, header, content, teardown } = setup({ mobile: true });
  try {
    assert.equal(panel.id, 'osint-reverse-image-panel');
    assert.equal(header.tagName, 'BUTTON');
    assert.equal(header.getAttribute('aria-expanded'), 'false');
    assert.equal(header.getAttribute('aria-controls'), content.id);
    assert.equal(content.style.display, 'none');
    // Collapsed shows only the header: the file chooser, URL field, Run
    // button and results all live inside the hidden content wrapper.
    assert.equal(panel.children.length, 2);
    assert.equal(content.children.length, 4);
    assert.equal(content.children[0].tagName, 'INPUT');
    assert.equal(content.children[0].type, 'file');
    assert.equal(content.children[1].type, 'text');
    assert.equal(content.children[2].tagName, 'BUTTON');
  } finally {
    teardown();
  }
});

test('phone: tapping the header expands the full content, tapping again collapses', () => {
  const { header, content, teardown } = setup({ mobile: true });
  try {
    header.dispatch('click');
    assert.equal(header.getAttribute('aria-expanded'), 'true');
    assert.equal(content.style.display, '');
    header.dispatch('click');
    assert.equal(header.getAttribute('aria-expanded'), 'false');
    assert.equal(content.style.display, 'none');
  } finally {
    teardown();
  }
});

test('desktop: panel starts expanded, as before', () => {
  const { header, content, teardown } = setup({ mobile: false });
  try {
    assert.equal(header.getAttribute('aria-expanded'), 'true');
    assert.equal(content.style.display, '');
  } finally {
    teardown();
  }
});

test('enable/disable still shows and hides the whole panel', () => {
  const { layer, panel, teardown } = setup({ mobile: true });
  try {
    layer.enable();
    assert.equal(panel.style.display, '');
    layer.disable();
    assert.equal(panel.style.display, 'none');
  } finally {
    teardown();
  }
});
