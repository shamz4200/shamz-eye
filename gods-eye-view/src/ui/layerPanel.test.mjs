import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('panel presentation places Transit between Street Traffic and Bike Share in Movement', () => {
  const source = readFileSync(
    new URL('./layerPanel.js', import.meta.url),
    'utf8',
  );
  const declarations = source.slice(
    source.indexOf('const PANEL_GROUPS ='),
    source.indexOf('const PANEL_POSITIONS ='),
  );
  const order = JSON.parse(
    runInNewContext(
      `const msg = (text) => text;\n${declarations}\nJSON.stringify(PANEL_ORDER)`,
    ),
  );
  assert.deepEqual(
    order.filter(({ label }) => label === 'Movement').map(({ id }) => id),
    [
      'satellites',
      'flights',
      'military',
      'local-adsb',
      'ais-live-vessels',
      'traffic',
      'transit',
      'bikeshare',
    ],
  );
  assert.equal(order.filter(({ id }) => id === 'transit').length, 1);
});

test('partial feed controls distinguish incomplete records from stale data and outages', async () => {
  const { LayerPanel, layerFeedState } = await import('./layerPanel.js');
  const classes = new Map();
  const attrs = new Map();
  const button = {
    classList: { toggle: (key, value) => classes.set(key, value) },
    dataset: {},
    setAttribute: (key, value) => attrs.set(key, value),
  };
  const layer = {
    id: 'ais-live-vessels',
    name: 'Live Vessels',
    source: 'Open Waters AIS',
    enabled: true,
    stats: {
      partial: true,
      stale: false,
      count: 2,
      acceptedRowCount: 2,
      rawRowCount: 3,
      lastUpdate: Date.now(),
    },
  };
  const panel = LayerPanel.prototype;
  panel._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'PARTIAL');
  assert.equal(button.dataset.feedState, 'partial');
  assert.equal(classes.get('feed-partial'), true);
  assert.equal(classes.get('feed-stale'), false);
  assert.match(attrs.get('aria-label'), /PARTIAL/);
  assert.match(
    panel._buildMetaText(layer),
    /^PARTIAL · Open Waters AIS · 2 of 3 records accepted · /,
  );
  assert.match(
    panel._buildMetaText({
      ...layer,
      stats: { ...layer.stats, rawRowCount: 2 },
    }),
    /incomplete snapshot/,
  );
  assert.equal(layerFeedState({ ...layer.stats, stale: true }), 'stale');
  assert.equal(
    layerFeedState({ ...layer.stats, error: 'Connection lost' }),
    'degraded',
  );
  assert.equal(
    layerFeedState({ ...layer.stats, status: 'unavailable' }),
    'unavailable',
  );
  assert.equal(layerFeedState({ ...layer.stats, loading: true }), 'loading');
  layer.stats = { ...layer.stats, partial: false };
  panel._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'ON');
  assert.equal(classes.get('feed-partial'), false);
  layer.enabled = false;
  panel._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'OFF');
});

test('a switched-off layer clears its stale feed error from the row subtext', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const panel = LayerPanel.prototype;
  // The CapMetro case: the feed went unavailable while Transit was on, so
  // the stats still carry the error after the layer is switched off.
  const stale = {
    id: 'transit',
    name: 'Transit',
    source: 'GTFS-RT',
    enabled: false,
    stats: {
      status: 'unavailable',
      error: 'CapMetro feed unavailable',
      retryInSec: 202,
      count: 0,
      lastUpdate: null,
    },
  };
  assert.equal(panel._buildMetaText(stale), 'GTFS-RT · never');
  assert.equal(
    panel._buildMetaText({ ...stale, enabled: true }),
    'UNAVAILABLE · GTFS-RT · CapMetro feed unavailable · retry 202s',
    'the same stats still report the fault while the layer is on',
  );
});

test('readout rows contain only toggles and metadata; ordinary rows retain controls', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const ids = [
    'wind',
    'weather-radar',
    'weather-satellite',
    'weather-lightning',
    'weather-cyclones',
    'other',
  ];
  let refresh;
  const layers = ids.map((id) => ({
    id,
    name: id,
    icon: '*',
    source: 'Source',
    enabled: true,
    showInTogglePanel: true,
    stats: {},
  }));
  const calls = [];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled: (...args) => calls.push(args),
    setLayerParams: (...args) => calls.push(args),
    hasRowControls: () => true,
    subscribeRowControls: (_id, callback) => {
      refresh = callback;
    },
    getRowControls: (id) => ({
      readout: id !== 'other',
      summary: { status: 'Loading' },
      info: 'Detailed time',
      chips: [{ id: 'config', label: 'Soft', params: { opacity: 'light' } }],
      legend: [{ label: 'Rain', color: '#abcdef' }],
      list: {
        items: [{ id: 'storm', text: 'Storm', params: { focus: true } }],
      },
    }),
  });
  try {
    panel.mount(f.container);
    for (const id of ids.slice(0, -1)) {
      const row = f.find((n) => n.dataset.layerId === id);
      assert.equal(row.children.length, 2);
      assert.ok(row.querySelector('.data-name'));
      assert.ok(row.querySelector('.data-toggle-meta'));
      for (const cls of [
        'data-toggle-chip',
        'data-count',
        'data-toggle-controls',
        'data-toggle-controls-status',
        'data-row-list',
      ])
        assert.equal(row.querySelector(`.${cls}`), null);
      row.querySelector('.data-toggle-btn').click();
    }
    assert.deepEqual(
      calls.map(([id]) => id),
      ids.slice(0, -1),
    );
    const ordinary = f.find((n) => n.dataset.layerId === 'other');
    assert.equal(
      ordinary.querySelector('.data-toggle-controls-info').textContent,
      'Detailed time',
    );
    assert.ok(ordinary.querySelector('.data-toggle-legend-item'));
    ordinary.querySelector('.data-toggle-chip').click();
    assert.deepEqual(calls.at(-1), [
      'other',
      { opacity: 'light' },
      { origin: 'user' },
    ]);
    assert.equal(typeof refresh, 'function');
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('the Recent Imagery readout mounts in its rail body like the weather readout and is rebuilt or released with the panel', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const body = f.document.createElement('div');
  f.document.getElementById = (id) =>
    id === 'recent-imagery-panel-body' ? body : null;
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const mounted = [];
  const factory = (container) => {
    const readout = {
      container,
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
    };
    mounted.push(readout);
    return readout;
  };
  const panel = new LayerPanel({
    getLayers: () => [],
    isEnabled: () => false,
    setEnabled() {},
    setLayerParams() {},
    hasRowControls: () => false,
    subscribeRowControls() {},
    getRowControls: () => null,
  });
  try {
    panel.attachRecentImagery(factory);
    assert.equal(mounted.length, 0, 'no body before the panel mounts');
    panel.mount(f.container);
    assert.equal(mounted.length, 1);
    assert.equal(mounted[0].container, body);
    panel.mount(f.container);
    assert.equal(mounted[0].destroyed, true, 'a remount rebuilds it');
    assert.equal(mounted.length, 2);
    panel.attachRecentImagery(null);
    assert.equal(mounted[1].destroyed, true);
    panel.attachRecentImagery(factory);
    assert.equal(mounted.length, 3);
    panel.destroy();
    assert.equal(mounted[2].destroyed, true);
    panel.attachRecentImagery(factory);
    assert.equal(mounted.length, 3, 'a destroyed panel mounts nothing');
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('an omitted source is visibly unavailable and cannot be toggled on', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const attrs = new Map();
  const button = {
    classList: { toggle() {} },
    dataset: {},
    setAttribute: (key, value) => attrs.set(key, value),
  };
  const layer = {
    id: 'flights',
    name: 'Flights',
    enabled: false,
    stats: {
      sourceUnavailable: true,
      status: 'unavailable',
      error: 'Data source not configured: flights',
    },
  };
  LayerPanel.prototype._syncToggleButton(button, layer);
  assert.equal(button.textContent, 'UNAVAILABLE');
  assert.equal(attrs.get('aria-disabled'), 'true');
  assert.match(button.title, /not configured/);
  LayerPanel.prototype._syncToggleButton(button, { ...layer, enabled: true });
  assert.equal(
    attrs.get('aria-disabled'),
    'false',
    'an active layer can always be switched off',
  );
});

test('row text keeps a hyphenated code whole and never starts a line with the separator', async () => {
  const { setRowText } = await import('./layerPanel.js');
  const previousDocument = globalThis.document;
  const element = () => ({
    className: '',
    textContent: '',
    children: [],
    appendChild(child) {
      this.children.push(child);
      return child;
    },
  });
  globalThis.document = { createElement: element };
  try {
    const text = (node) =>
      node.children.length
        ? node.children.map((child) => child.textContent).join('')
        : node.textContent;
    const kept = (node) =>
      node.children
        .filter((child) => child.className === 'data-keep')
        .map((child) => child.textContent);

    const name = element();
    setRowText(name, 'Локальный ADS-B');
    assert.equal(text(name), 'Локальный ADS-B');
    assert.deepEqual(kept(name), ['ADS-B']);

    const meta = element();
    setRowText(meta, 'UNAVAILABLE · NASA FIRMS · LIVE · KEY REQUIRED');
    assert.equal(text(meta), 'UNAVAILABLE · NASA FIRMS · LIVE · KEY REQUIRED');
    assert.deepEqual(kept(meta), [' ·', ' ·', ' ·']);
    assert.ok(
      meta.children.every((child) => !child.textContent.startsWith('·')),
      'the space before each dot is held to the piece it closes',
    );

    const plain = element();
    setRowText(plain, 'Satellites');
    assert.equal(plain.textContent, 'Satellites');
    assert.equal(plain.children.length, 0);

    const long = element();
    setRowText(long, 'see https-proxy-endpoint-config-x');
    assert.deepEqual(kept(long), [], 'a long hyphenated run may still wrap');
  } finally {
    globalThis.document = previousDocument;
  }
});

test('the unavailable chip may abbreviate, but its accessible name keeps the full state', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const attrs = new Map();
  const button = {
    classList: { toggle() {} },
    dataset: {},
    setAttribute: (key, value) => attrs.set(key, value),
  };
  LayerPanel.prototype._syncToggleButton(button, {
    id: 'local-firms',
    name: 'FIRMS Active Fires',
    enabled: false,
    stats: { sourceUnavailable: true, error: 'KEY REQUIRED' },
  });
  assert.equal(button.textContent, 'UNAVAILABLE');
  assert.equal(button.dataset.feedState, 'unavailable');
  assert.match(attrs.get('aria-label'), /^Active Fires: UNAVAILABLE\./);
});

test('the Weather readout receives enabled air-quality alongside weather layers', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const layers = ['wind', 'air-quality', 'other'].map((id) => ({
    id,
    icon: '*',
    enabled: true,
  }));
  layers.push({ id: 'weather-radar', icon: '*', enabled: false });
  const panel = new LayerPanel({
    getLayers: () => layers,
    getRowControls: (id) => ({ readout: true, summary: { label: id } }),
  });
  let entries = null;
  panel._weatherPanel = {
    update: (next) => {
      entries = next;
    },
  };
  panel._refreshWeatherPanel();
  assert.deepEqual(
    entries.map(({ id, summary }) => [id, summary.label]),
    [
      ['wind', 'wind'],
      ['air-quality', 'air-quality'],
    ],
  );
});

test('the Layers sheet notes when a mobile restore held heavy layers back', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const { setMobileHeldBackLayerIds } =
    await import('../data/mobileLayerRestore.js');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const layers = [
    {
      id: 'satellites',
      name: 'Satellites',
      icon: '*',
      source: 'Source',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
    {
      id: 'flights',
      name: 'Flights',
      icon: '*',
      source: 'Source',
      enabled: false,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: (id) => id === 'satellites',
    setEnabled: () => {},
    setLayerParams: () => {},
    hasRowControls: () => false,
    subscribeRowControls: () => () => {},
    getRowControls: () => null,
  });
  try {
    setMobileHeldBackLayerIds(['flights', 'cctv']);
    panel.mount(f.container);
    const note = f.find((n) => n.className === 'data-mobile-held-back-note');
    assert.ok(note);
    assert.equal(note.tagName, 'P');
    assert.equal(
      note.textContent,
      'Heavy layers held back on mobile — enable them below when you need them.',
    );
    // The note sits above the first group heading.
    assert.equal(f.container.children[0], note);
  } finally {
    panel.destroy();
    setMobileHeldBackLayerIds([]);
    globalThis.document = previousDocument;
  }
});

test('the Layers sheet shows no held-back note when nothing was held back', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const { setMobileHeldBackLayerIds } =
    await import('../data/mobileLayerRestore.js');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const layers = [
    {
      id: 'satellites',
      name: 'Satellites',
      icon: '*',
      source: 'Source',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled: () => {},
    setLayerParams: () => {},
    hasRowControls: () => false,
    subscribeRowControls: () => () => {},
    getRowControls: () => null,
  });
  try {
    setMobileHeldBackLayerIds([]);
    panel.mount(f.container);
    assert.equal(
      f.find((n) => n.className === 'data-mobile-held-back-note'),
      null,
    );
  } finally {
    panel.destroy();
    setMobileHeldBackLayerIds([]);
    globalThis.document = previousDocument;
  }
});

test('a row gains its controls on the first refresh after its lazy layer materializes', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const layers = [
    {
      id: 'satellites',
      name: 'Satellites',
      icon: '*',
      source: 'Source',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
    {
      id: 'wind',
      name: 'Wind',
      icon: '*',
      source: 'Source',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const calls = [];
  // Nothing materialized at mount: the lazy shells report no row controls.
  const materialized = new Set();
  let subscriptions = 0;
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled: () => {},
    setLayerParams: (...args) => calls.push(args),
    hasRowControls: (id) => materialized.has(id),
    subscribeRowControls: () => {
      subscriptions += 1;
      return () => {};
    },
    getRowControls: (id) => ({
      readout: id === 'wind',
      chips: [{ id: 'groups', label: 'Groups', params: { pickerOpen: true } }],
      legend: [{ label: 'Station', color: '#ffffff' }],
    }),
  });
  try {
    panel.mount(f.container);
    const satRow = f.find((n) => n.dataset.layerId === 'satellites');
    const windRow = f.find((n) => n.dataset.layerId === 'wind');
    assert.equal(satRow.querySelector('.data-toggle-controls'), null);
    assert.equal(windRow.querySelector('.data-toggle-controls'), null);
    assert.equal(subscriptions, 0, 'no subscription before materialize');

    // The chunks land: both layers now report row controls.
    materialized.add('satellites');
    materialized.add('wind');
    panel._refreshTogglePanel();

    // Satellites gains its div, list and legend, and the chip click applies
    // params through the delegated listener.
    const controls = satRow.querySelector('.data-toggle-controls');
    assert.ok(controls);
    assert.ok(satRow.querySelector('.data-row-list'));
    assert.ok(satRow.querySelector('.data-toggle-legend-item'));
    satRow.querySelector('.data-toggle-chip').click();
    assert.deepEqual(calls.at(-1), [
      'satellites',
      { pickerOpen: true },
      { origin: 'user' },
    ]);
    // Wind is a readout layer: no div, its card owns the display.
    assert.equal(windRow.querySelector('.data-toggle-controls'), null);
    assert.equal(subscriptions, 2, 'one subscription per materialized row');

    // A second refresh creates nothing twice and re-subscribes nothing.
    panel._refreshTogglePanel();
    assert.equal(subscriptions, 2, 'no re-subscription on refresh');
    assert.equal(
      satRow.children.filter(
        (child) => child.className === 'data-toggle-controls',
      ).length,
      1,
      'exactly one controls div',
    );
    assert.equal(
      satRow.children.filter((child) => child.className === 'data-row-list')
        .length,
      1,
      'exactly one row list',
    );
    assert.equal(windRow.querySelector('.data-toggle-controls'), null);
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('the held-back note appears when the restore lands after the panel mounts', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const { MOBILE_LAYERS_HELD_BACK_EVENT, setMobileHeldBackLayerIds } =
    await import('../data/mobileLayerRestore.js');
  const f = railFixture();
  const previousDocument = globalThis.document;
  const previousWindow = globalThis.window;
  globalThis.document = f.document;
  globalThis.window = new EventTarget();
  const layers = [
    {
      id: 'satellites',
      name: 'Satellites',
      icon: '*',
      source: 'Source',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled: () => {},
    setLayerParams: () => {},
    hasRowControls: () => false,
    subscribeRowControls: () => () => {},
    getRowControls: () => null,
  });
  try {
    setMobileHeldBackLayerIds([]);
    panel.mount(f.container);
    assert.equal(
      f.find((n) => n.className === 'data-mobile-held-back-note'),
      null,
    );
    setMobileHeldBackLayerIds(['flights']);
    globalThis.window.dispatchEvent(
      new CustomEvent(MOBILE_LAYERS_HELD_BACK_EVENT, {
        detail: { layerIds: ['flights'] },
      }),
    );
    assert.ok(f.find((n) => n.className === 'data-mobile-held-back-note'));
  } finally {
    panel.destroy();
    setMobileHeldBackLayerIds([]);
    globalThis.document = previousDocument;
    if (previousWindow === undefined) delete globalThis.window;
    else globalThis.window = previousWindow;
  }
});

test('a row search box writes its param on input and never clobbers focused typing', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  const calls = [];
  let descriptor = {
    chips: [{ id: 'stations', label: 'STATIONS', params: { stationListOpen: true } }],
    search: {
      id: 'station-search',
      param: 'stationSearch',
      placeholder: 'Search stations…',
      value: '',
    },
    list: {
      items: [
        { id: 'toronto-bike-share:1', text: 'King St W / Bay St', params: { selectedStationKey: 'toronto-bike-share:1' } },
      ],
    },
  };
  const layers = [
    {
      id: 'bikeshare',
      name: 'Bike Share',
      icon: '*',
      source: 'GBFS',
      enabled: true,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => true,
    setEnabled: () => {},
    setLayerParams: (...args) => calls.push(args),
    hasRowControls: () => true,
    subscribeRowControls: () => () => {},
    getRowControls: () => descriptor,
  });
  try {
    panel.mount(f.container);
    const row = f.find((n) => n.dataset.layerId === 'bikeshare');
    const search = row.querySelector('.data-row-search');
    assert.ok(search, 'no search box on a row whose descriptor has one');
    assert.equal(search.hidden, false);
    assert.equal(search.placeholder, 'Search stations…');
    assert.equal(search.value, '');

    // Typing writes the descriptor's param, not a hardcoded one.
    search.value = 'king';
    search.dispatchEvent(new Event('input'));
    assert.deepEqual(calls.at(-1), [
      'bikeshare',
      { stationSearch: 'king' },
      { origin: 'user' },
    ]);

    // A focused box keeps the text being typed when the layer echoes a
    // different value back on refresh.
    search.focus();
    descriptor = { ...descriptor, search: { ...descriptor.search, value: 'queen' } };
    panel._refreshTogglePanel();
    assert.equal(search.value, 'king');

    // Once blurred, the echo lands.
    f.document.activeElement = null;
    panel._refreshTogglePanel();
    assert.equal(search.value, 'queen');

    // A row with no search descriptor hides its box.
    descriptor = { chips: descriptor.chips };
    panel._refreshTogglePanel();
    assert.equal(search.hidden, true);
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('S4: layerMatchesFilter matches name, id and source, case-insensitively', async () => {
  const { layerMatchesFilter } = await import('./layerPanel.js');
  const layer = {
    id: 'satellites',
    name: 'Satellites',
    source: 'CelesTrak',
    enabled: false,
    stats: {},
  };
  assert.equal(layerMatchesFilter(layer, ''), true);
  assert.equal(layerMatchesFilter(layer, '   '), true);
  assert.equal(layerMatchesFilter(layer, 'sat'), true);
  assert.equal(layerMatchesFilter(layer, 'SATELLITES'), true);
  assert.equal(layerMatchesFilter(layer, 'celestrak'), true);
  assert.equal(layerMatchesFilter(layer, 'satellites'), true);
  assert.equal(layerMatchesFilter(layer, 'flights'), false);
  assert.equal(layerMatchesFilter(layer, 'zzz'), false);
  // A multi-source layer stays findable by any of its sources, not only
  // by the one active right now: lightning on nowCOAST still matches WWLLN.
  const lightning = {
    id: 'weather-lightning',
    name: 'Lightning density',
    source: 'NOAA nowCOAST · WWLLN · OBSERVED',
    enabled: true,
    stats: { source: 'NOAA nowCOAST' },
  };
  assert.equal(layerMatchesFilter(lightning, 'wwlln'), true);
  assert.equal(layerMatchesFilter(lightning, 'WWLLN'), true);
  assert.equal(layerMatchesFilter(lightning, 'nowcoast'), true);
  assert.equal(layerMatchesFilter(lightning, 'lightning'), true);
  assert.equal(layerMatchesFilter(lightning, 'zzz'), false);
});

test('S4: typing in the layer search filters rows and hides empty groups', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  // The fixture has no innerHTML clearing; the re-render relies on it.
  Object.defineProperty(f.container, 'innerHTML', {
    configurable: true,
    set(value) {
      if (value === '') f.container.children.length = 0;
    },
    get() {
      return '';
    },
  });
  const search = f.document.createElement('input');
  search.id = 'data-layer-search';
  search.value = '';
  f.document.getElementById = (id) =>
    id === 'data-layer-search' ? search : null;
  const layers = [
    {
      id: 'satellites',
      name: 'Satellites',
      icon: '*',
      source: 'CelesTrak',
      enabled: false,
      showInTogglePanel: true,
      stats: {},
    },
    {
      id: 'flights',
      name: 'Flights',
      icon: '*',
      source: 'Flights',
      enabled: false,
      showInTogglePanel: true,
      stats: {},
    },
    {
      id: 'cctv',
      name: 'CCTV',
      icon: '*',
      source: 'Windy',
      enabled: false,
      showInTogglePanel: true,
      stats: {},
    },
  ];
  const panel = new LayerPanel({
    getLayers: () => layers,
    isEnabled: () => false,
    setEnabled: () => {},
    setLayerParams: () => {},
    hasRowControls: () => false,
    subscribeRowControls: () => () => {},
    getRowControls: () => null,
  });
  const row = (id) => f.find((n) => n.dataset?.layerId === id);
  const heading = (text) =>
    f.find(
      (n) =>
        n.className === 'data-layer-group-heading' &&
        n.textContent === text,
    );
  try {
    panel.mount(f.container);
    assert.ok(row('satellites'));
    assert.ok(row('flights'));
    assert.ok(row('cctv'));
    search.value = 'sat';
    search.dispatchEvent(new Event('input'));
    assert.ok(row('satellites'), 'the matching row stays');
    assert.equal(row('flights'), null, 'non-matching rows leave');
    assert.equal(row('cctv'), null);
    assert.ok(heading('Movement'), 'its group heading stays');
    assert.equal(heading('Cameras'), null, 'an empty group shows no heading');
    // Clearing the query restores the full list.
    search.value = '';
    search.dispatchEvent(new Event('input'));
    assert.ok(row('satellites'));
    assert.ok(row('flights'));
    assert.ok(row('cctv'));
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});

test('S4: a query with no matches says so instead of leaving a blank list', async () => {
  const { LayerPanel } = await import('./layerPanel.js');
  const { railFixture } = await import('./railTestFixture.mjs');
  const f = railFixture();
  const previousDocument = globalThis.document;
  globalThis.document = f.document;
  Object.defineProperty(f.container, 'innerHTML', {
    configurable: true,
    set(value) {
      if (value === '') f.container.children.length = 0;
    },
    get() {
      return '';
    },
  });
  const search = f.document.createElement('input');
  search.id = 'data-layer-search';
  search.value = '';
  f.document.getElementById = (id) =>
    id === 'data-layer-search' ? search : null;
  const panel = new LayerPanel({
    getLayers: () => [
      {
        id: 'satellites',
        name: 'Satellites',
        icon: '*',
        source: 'CelesTrak',
        enabled: false,
        showInTogglePanel: true,
        stats: {},
      },
    ],
    isEnabled: () => false,
    setEnabled: () => {},
    setLayerParams: () => {},
    hasRowControls: () => false,
    subscribeRowControls: () => () => {},
    getRowControls: () => null,
  });
  try {
    panel.mount(f.container);
    search.value = 'zzz';
    search.dispatchEvent(new Event('input'));
    const empty = f.find((n) => n.className === 'data-layer-search-empty');
    assert.ok(empty);
    assert.equal(empty.tagName, 'P');
    assert.equal(empty.textContent, 'No layers match your search');
  } finally {
    panel.destroy();
    globalThis.document = previousDocument;
  }
});
