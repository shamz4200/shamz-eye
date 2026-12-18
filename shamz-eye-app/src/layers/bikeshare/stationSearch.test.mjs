// BIKESHARE STATION SEARCH — the STATIONS chip opens a name search over the
// stations currently loaded, and clicking a result selects that station on
// the globe exactly like clicking its dot.
//
// These cases pin the search contract: substring matching over station and
// city names, alphabetical order with a cap, honest empty/truncated notes,
// param validation, and the row-controls repaint on every param write.
//
// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createState } from './state.js';
import { createControls } from './controls.js';
import { createQueries } from './queries.js';
import { STATION_SEARCH_LIMIT } from './policy.js';

function makeLayer() {
  const services = {
    overlays: {
      setOverlayEntries() {},
      setOverlaySourceVisible() {},
      clearOverlaySource() {},
    },
  };
  const state = createState({ services });
  const parts = {};
  parts.queries = createQueries({ state, services, parts, source: {} });
  const selected = [];
  parts.selection = {
    _selectStation(key) {
      selected.push(key);
    },
  };
  const { methods } = createControls({ state, services, parts, source: {} });
  return { state, methods, parts, selected };
}

/** Stand in for rendered stations without reaching into the renderer. */
function renderStations(state, stations) {
  for (const station of stations) {
    const key = `${station.cityId}:${station.stationId}`;
    state._stationRenderMap.set(key, {
      key,
      cityId: station.cityId,
      stationId: station.stationId,
      stationName: station.stationName,
      point: null,
      capacity: station.capacity ?? 20,
      bikesAvailable: station.bikesAvailable ?? 5,
      docksAvailable: station.docksAvailable ?? 15,
    });
  }
  state._count = state._stationRenderMap.size;
}

const TORONTO = 'toronto-bike-share';
const BARCELONA = 'barcelona-bicing';
const MADRID = 'madrid-bicimad';

test('search matches a station-name substring, case-insensitively', () => {
  const { state, parts } = makeLayer();
  renderStations(state, [
    { cityId: TORONTO, stationId: '1', stationName: 'King St W / Bay St' },
    { cityId: TORONTO, stationId: '2', stationName: 'Queen St E / Broadview Ave' },
    { cityId: BARCELONA, stationId: '3', stationName: 'Plaça de Catalunya' },
  ]);

  const matches = parts.queries.searchStations('king');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].stationName, 'King St W / Bay St');
  assert.equal(matches[0].cityName, 'Toronto, ON');

  assert.equal(parts.queries.searchStations('KING').length, 1);
  assert.equal(parts.queries.searchStations('catalunya').length, 1);
});

test('search matches the city display name too', () => {
  const { state, parts } = makeLayer();
  renderStations(state, [
    { cityId: TORONTO, stationId: '1', stationName: 'King St W / Bay St' },
    { cityId: MADRID, stationId: '2', stationName: 'Puerta del Sol' },
  ]);

  const matches = parts.queries.searchStations('toronto');
  assert.equal(matches.length, 1);
  assert.equal(matches[0].cityId, TORONTO);
});

test('an empty query returns the alphabetical head, capped', () => {
  const { state, parts } = makeLayer();
  const stations = [];
  for (let i = 0; i < STATION_SEARCH_LIMIT + 5; i += 1) {
    stations.push({
      cityId: TORONTO,
      stationId: String(i),
      stationName: `Station ${String.fromCharCode(65 + (i % 26))}${i}`,
    });
  }
  renderStations(state, stations);

  const matches = parts.queries.searchStations('');
  assert.equal(matches.length, STATION_SEARCH_LIMIT);
  const names = matches.map((match) => match.stationName);
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, 'en')));
});

test('search returns nothing for a query no loaded station matches', () => {
  const { state, parts } = makeLayer();
  renderStations(state, [
    { cityId: TORONTO, stationId: '1', stationName: 'King St W / Bay St' },
  ]);

  assert.deepEqual(parts.queries.searchStations('zzz-no-such-station'), []);
});

test('setParams stores a trimmed station search and rejects a non-string', () => {
  const { state, methods } = makeLayer();

  assert.equal(methods.setParams({ stationSearch: '  king  ' }), true);
  assert.equal(state._stationSearch, 'king');
  assert.deepEqual(methods.getParams(), {
    stationSearch: 'king',
    stationListOpen: false,
  });

  assert.equal(methods.setParams({ stationSearch: 42 }), false);
  assert.equal(state._stationSearch, 'king');
});

test('setParams toggles the station list open', () => {
  const { state, methods } = makeLayer();

  assert.equal(methods.setParams({ stationListOpen: true }), true);
  assert.equal(state._stationListOpen, true);
  assert.equal(methods.getParams().stationListOpen, true);
  assert.equal(methods.setParams({ stationListOpen: false }), true);
  assert.equal(state._stationListOpen, false);
});

test('setParams rejects a selection naming no loaded station', () => {
  const { state, methods, selected } = makeLayer();
  renderStations(state, [
    { cityId: TORONTO, stationId: '1', stationName: 'King St W / Bay St' },
  ]);

  assert.equal(methods.setParams({ selectedStationKey: 'nowhere:9' }), false);
  assert.deepEqual(selected, []);

  assert.equal(
    methods.setParams({ selectedStationKey: `${TORONTO}:1` }),
    true,
  );
  assert.deepEqual(selected, [`${TORONTO}:1`]);
});

test('setParams notifies the row-controls listener on every write', () => {
  const { state, methods } = makeLayer();
  let notifications = 0;
  methods.setRowControlsListener(() => {
    notifications += 1;
  });

  methods.setParams({ stationSearch: 'king' });
  methods.setParams({ stationListOpen: true });
  assert.equal(notifications, 2);

  methods.setRowControlsListener(null);
  methods.setParams({ stationSearch: 'queen' });
  assert.equal(notifications, 2);
  assert.equal(state._stationSearch, 'queen');
});

test('getRowControls offers only the chip while the list is closed', () => {
  const { methods } = makeLayer();

  const controls = methods.getRowControls();
  assert.equal(controls.chips.length, 1);
  assert.equal(controls.chips[0].id, 'stations');
  assert.equal(controls.chips[0].label, 'STATIONS');
  assert.equal(controls.chips[0].active, false);
  assert.deepEqual(controls.chips[0].params, { stationListOpen: true });
  assert.equal(controls.search, undefined);
  assert.equal(controls.list, undefined);
});

test('getRowControls lists matching stations with select params while open', () => {
  const { state, methods } = makeLayer();
  renderStations(state, [
    { cityId: TORONTO, stationId: '1', stationName: 'King St W / Bay St', bikesAvailable: 3, capacity: 20 },
    { cityId: TORONTO, stationId: '2', stationName: 'Queen St E / Broadview Ave', bikesAvailable: 0, capacity: 15 },
  ]);
  methods.setParams({ stationListOpen: true, stationSearch: 'king' });

  const controls = methods.getRowControls();
  assert.equal(controls.chips[0].active, true);
  assert.equal(controls.search.param, 'stationSearch');
  assert.equal(controls.search.value, 'king');
  assert.equal(controls.list.items.length, 1);
  const [item] = controls.list.items;
  assert.equal(item.id, `${TORONTO}:1`);
  assert.equal(item.lead, '🚲 3/20');
  assert.equal(item.text, 'King St W / Bay St · Toronto, ON');
  assert.deepEqual(item.params, { selectedStationKey: `${TORONTO}:1` });
});

test('getRowControls says plainly when nothing is loaded or nothing matches', () => {
  const { methods } = makeLayer();
  methods.setParams({ stationListOpen: true });

  const empty = methods.getRowControls();
  assert.equal(empty.list.items.length, 1);
  assert.equal(empty.list.items[0].disabled, true);
  assert.match(empty.list.items[0].text, /No stations loaded yet/);

  methods.setParams({ stationSearch: 'zzz-no-such-station' });
  const noMatch = methods.getRowControls();
  assert.equal(noMatch.list.items.length, 1);
  assert.match(noMatch.list.items[0].text, /No stations match/);
});

test('getRowControls caps a long list and says so', () => {
  const { state, methods } = makeLayer();
  const stations = [];
  for (let i = 0; i < STATION_SEARCH_LIMIT + 5; i += 1) {
    stations.push({
      cityId: TORONTO,
      stationId: String(i),
      stationName: `Station ${i}`,
    });
  }
  renderStations(state, stations);
  methods.setParams({ stationListOpen: true });

  const controls = methods.getRowControls();
  assert.equal(controls.list.items.length, STATION_SEARCH_LIMIT + 1);
  const note = controls.list.items.at(-1);
  assert.equal(note.disabled, true);
  assert.match(
    note.text,
    new RegExp(`first ${STATION_SEARCH_LIMIT} matches`),
  );
});
