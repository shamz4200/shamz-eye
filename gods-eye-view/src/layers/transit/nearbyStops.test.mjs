// TRANSIT NEARBY STOPS — the STOPS chip opens a list of the stops near the
// camera centre, and clicking a stop shows its live departures board in the
// list, so the board is reachable without clicking a moving vehicle on the
// globe.
//
// These cases pin the list contract: stops come only from feeds with a
// departures route (TfL, Transitland — a GTFS-RT feed is never asked),
// nearest first with a cap, param validation, the board's rows under the
// selected stop, and honest loading / failure / empty lines. The board rows
// share the selected-vehicle card's formatting (policy.js
// departuresBoardRows / formatDeparturesBoardRow), so the two boards cannot
// disagree.
//
// Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { setLocale } from '../../i18n/index.js';
import { createState } from './state.js';
import { createControls } from './controls.js';
import {
  DEPARTURES_STOPS_LIMIT,
  departuresBoardRows,
  formatDeparturesBoardRow,
} from './policy.js';

setLocale('en');

const CENTRE = { lat: 51.5074, lon: -0.1278 };
const TFL = { id: 'tfl-london', kind: 'tfl', name: 'TfL London' };
const BOSTON = { id: 'mbta', kind: 'gtfsrt', name: 'MBTA' };

/** A resolved promise is not enough: the fetch settles across two ticks. */
async function flush() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

function makeLayer({ stops = {}, departures = {} } = {}) {
  const services = {
    overlays: {
      setOverlayEntries() {},
      setOverlaySourceVisible() {},
      clearOverlaySource() {},
    },
  };
  const state = createState({ services });
  const calls = { getStops: [], getDepartures: [] };
  const source = {
    async getStops(feedId, options) {
      calls.getStops.push({ feedId, options });
      if (typeof stops === 'function') return stops(feedId, options);
      if (stops instanceof Error) throw stops;
      return stops[feedId] || [];
    },
    async getDepartures(feedId, stopId) {
      calls.getDepartures.push({ feedId, stopId });
      if (typeof departures === 'function')
        return departures(feedId, stopId);
      if (departures instanceof Error) throw departures;
      return departures[`${feedId}:${stopId}`] || { departures: [] };
    },
  };
  const parts = {
    viewport: {
      getCameraCenterLatLon: () => ({ ...CENTRE }),
    },
  };
  const { methods } = createControls({ state, services, parts, source });
  return { state, methods, calls, source };
}

function activateFeeds(state, feeds) {
  for (const feed of feeds) state._activeFeeds.set(feed.id, feed);
}

function stop(id, name, lat, lon) {
  return { id, name, lat, lon };
}

test('getRowControls offers only the STOPS chip while the list is closed', () => {
  const { methods } = makeLayer();

  const controls = methods.getRowControls();
  assert.equal(controls.chips.length, 1);
  assert.equal(controls.chips[0].id, 'stops');
  assert.equal(controls.chips[0].label, 'STOPS');
  assert.equal(controls.chips[0].active, false);
  assert.deepEqual(controls.chips[0].params, { stopsListOpen: true });
  assert.equal(controls.list, undefined);
});

test('setParams toggles the stops list open and closed', () => {
  const { state, methods } = makeLayer();

  assert.equal(methods.setParams({ stopsListOpen: true }), true);
  assert.equal(state._stopsListOpen, true);
  assert.deepEqual(methods.getParams(), {
    stopsListOpen: true,
    selectedStopKey: null,
  });
  assert.equal(methods.setParams({ stopsListOpen: false }), true);
  assert.equal(state._stopsListOpen, false);
});

test('opening the list fetches stops near the camera centre, nearest first', async () => {
  const { state, methods, calls } = makeLayer({
    stops: {
      'tfl-london': [
        stop('490000173RF', 'Trafalgar Square', 51.508, -0.128),
        stop('490003059E', 'Abingdon Street', 51.49759, -0.12561),
        stop('490020287E', 'Addington Street', 51.50126, -0.1161),
      ],
    },
  });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });

  // The first render kicks the fetch off and says so honestly.
  const loading = methods.getRowControls();
  assert.equal(loading.list.items.length, 1);
  assert.match(loading.list.items[0].text, /Loading nearby stops/);
  await flush();

  const controls = methods.getRowControls();
  assert.equal(calls.getStops.length, 1);
  assert.equal(calls.getStops[0].feedId, 'tfl-london');
  assert.equal(calls.getStops[0].options.lat, CENTRE.lat);
  assert.equal(calls.getStops[0].options.lon, CENTRE.lon);
  const names = controls.list.items.map((item) => item.text);
  assert.deepEqual(names, [
    'Trafalgar Square · TfL London',
    'Addington Street · TfL London',
    'Abingdon Street · TfL London',
  ]);
  // The lead is the distance from the camera centre, nearest first.
  assert.equal(controls.list.items[0].lead, '0.1 km');
  assert.equal(controls.list.items[0].params.selectedStopKey, 'tfl-london:490000173RF');
});

test('a GTFS-RT feed is never asked for stops', async () => {
  const { state, methods, calls } = makeLayer({
    stops: { 'tfl-london': [stop('490000173RF', 'Trafalgar Square', 51.508, -0.128)] },
  });
  activateFeeds(state, [TFL, BOSTON]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();

  assert.deepEqual(
    calls.getStops.map((call) => call.feedId),
    ['tfl-london'],
  );
  assert.equal(methods.getRowControls().list.items.length, 1);
});

test('with no departures feed the list says so instead of loading forever', () => {
  const { state, methods, calls } = makeLayer();
  activateFeeds(state, [BOSTON]);
  methods.setParams({ stopsListOpen: true });

  const controls = methods.getRowControls();
  assert.equal(calls.getStops.length, 0);
  assert.equal(controls.list.items.length, 1);
  assert.match(controls.list.items[0].text, /No departures feed covers/);
  assert.equal(controls.list.items[0].disabled, true);
});

test('a failed stops fetch is reported, not presented as no stops', async () => {
  const { state, methods } = makeLayer({ stops: new Error('upstream down') });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();

  const controls = methods.getRowControls();
  assert.equal(controls.list.items.length, 1);
  assert.match(controls.list.items[0].text, /Could not load nearby stops/);
  assert.equal(controls.list.items[0].disabled, true);
});

test('getRowControls caps a long list and says so', async () => {
  const many = [];
  for (let i = 0; i < DEPARTURES_STOPS_LIMIT + 5; i += 1) {
    many.push(stop(`49000000${i}`, `Stop ${i}`, 51.5074 + i * 0.0001, -0.1278));
  }
  const { state, methods } = makeLayer({ stops: { 'tfl-london': many } });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();

  const controls = methods.getRowControls();
  assert.equal(controls.list.items.length, DEPARTURES_STOPS_LIMIT + 1);
  const note = controls.list.items.at(-1);
  assert.equal(note.disabled, true);
  assert.match(note.text, /Showing the 30 nearest stops/);
});

test('clicking a stop shows its live departures board under it', async () => {
  const { state, methods, calls } = makeLayer({
    stops: {
      'tfl-london': [stop('490000173RF', 'Trafalgar Square', 51.508, -0.128)],
    },
    departures: {
      'tfl-london:490000173RF': {
        stop: '490000173RF',
        departures: [
          { lineId: '453', lineName: '453', destination: 'Deptford Bridge', timeToStation: 154 },
          { lineId: '88', lineName: '88', destination: 'Clapham Common', timeToStation: 45 },
        ],
      },
    },
  });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();

  assert.equal(
    methods.setParams({ selectedStopKey: 'tfl-london:490000173RF' }),
    true,
  );
  const loading = methods.getRowControls();
  assert.equal(loading.list.items.length, 2);
  assert.equal(loading.list.items[0].active, true);
  assert.match(loading.list.items[1].text, /Loading departures/);
  await flush();

  const controls = methods.getRowControls();
  assert.equal(calls.getDepartures.length, 1);
  assert.deepEqual(calls.getDepartures[0], {
    feedId: 'tfl-london',
    stopId: '490000173RF',
  });
  assert.deepEqual(
    controls.list.items.map((item) => [item.lead, item.text]),
    [
      ['0.1 km', 'Trafalgar Square · TfL London'],
      ['453', 'to Deptford Bridge · 2 min'],
      ['88', 'to Clapham Common · due'],
    ],
  );
  assert.equal(controls.list.items[0].active, true);
  assert.equal(controls.list.items[1].disabled, true);
  assert.equal(controls.list.items[2].disabled, true);
});

test('clicking the selected stop again closes its board', async () => {
  const { state, methods } = makeLayer({
    stops: {
      'tfl-london': [stop('490000173RF', 'Trafalgar Square', 51.508, -0.128)],
    },
    departures: {
      'tfl-london:490000173RF': { stop: '490000173RF', departures: [] },
    },
  });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();
  methods.setParams({ selectedStopKey: 'tfl-london:490000173RF' });
  await flush();
  assert.equal(methods.getRowControls().list.items.length, 2);

  assert.equal(
    methods.setParams({ selectedStopKey: null }),
    true,
  );
  assert.equal(methods.getParams().selectedStopKey, null);
  assert.equal(methods.getRowControls().list.items.length, 1);
});

test('setParams rejects a selection naming no listed stop', async () => {
  const { state, methods } = makeLayer({
    stops: {
      'tfl-london': [stop('490000173RF', 'Trafalgar Square', 51.508, -0.128)],
    },
  });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();

  assert.equal(methods.setParams({ selectedStopKey: 'tfl-london:nope' }), false);
  assert.equal(methods.setParams({ selectedStopKey: 42 }), false);
  assert.equal(methods.getParams().selectedStopKey, null);

  assert.equal(
    methods.setParams({ selectedStopKey: 'tfl-london:490000173RF' }),
    true,
  );
});

test('a failed board fetch is reported under the stop', async () => {
  const { state, methods } = makeLayer({
    stops: {
      'tfl-london': [stop('490000173RF', 'Trafalgar Square', 51.508, -0.128)],
    },
    departures: new Error('upstream down'),
  });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();
  methods.setParams({ selectedStopKey: 'tfl-london:490000173RF' });
  methods.getRowControls();
  await flush();

  const controls = methods.getRowControls();
  assert.equal(controls.list.items.length, 2);
  assert.match(
    controls.list.items[1].text,
    /Could not load departures for this stop/,
  );
});

test('a stop with no departures says so', async () => {
  const { state, methods } = makeLayer({
    stops: {
      'tfl-london': [stop('490000173RF', 'Trafalgar Square', 51.508, -0.128)],
    },
    departures: {
      'tfl-london:490000173RF': { stop: '490000173RF', departures: [] },
    },
  });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();
  methods.setParams({ selectedStopKey: 'tfl-london:490000173RF' });
  methods.getRowControls();
  await flush();

  const controls = methods.getRowControls();
  assert.equal(controls.list.items.length, 2);
  assert.match(controls.list.items[1].text, /No departures listed/);
});

test('closing the list clears the selection with it', async () => {
  const { state, methods } = makeLayer({
    stops: {
      'tfl-london': [stop('490000173RF', 'Trafalgar Square', 51.508, -0.128)],
    },
    departures: {
      'tfl-london:490000173RF': { stop: '490000173RF', departures: [] },
    },
  });
  activateFeeds(state, [TFL]);
  methods.setParams({ stopsListOpen: true });
  methods.getRowControls();
  await flush();
  methods.setParams({ selectedStopKey: 'tfl-london:490000173RF' });
  await flush();

  methods.setParams({ stopsListOpen: false });
  assert.equal(methods.getParams().selectedStopKey, null);
  assert.equal(state._selectedStopBoard, null);
});

test('setParams notifies the row-controls listener on every write', () => {
  const { methods } = makeLayer();
  let notifications = 0;
  methods.setRowControlsListener(() => {
    notifications += 1;
  });

  methods.setParams({ stopsListOpen: true });
  methods.setParams({ stopsListOpen: false });
  assert.equal(notifications, 2);

  methods.setRowControlsListener(null);
  methods.setParams({ stopsListOpen: true });
  assert.equal(notifications, 2);
});

test('departuresBoardRows caps at five and drops unusable rows', () => {
  const rows = departuresBoardRows({
    departures: [
      { lineName: '341', destination: 'Meridian Water', timeToStation: 329 },
      { lineName: '15', destination: 'Blackwall', timeToStation: 45 },
      { lineName: '76', destination: 'Tottenham Hale', timeToStation: 698 },
      { lineName: '26', destination: 'Hackney Wick', timeToStation: 900 },
      { lineName: '8', destination: 'Bow Church', timeToStation: 1200 },
      { lineName: '11', destination: 'Liverpool Street', timeToStation: 1500 },
      { lineName: '23', destination: 'Westbourne Park', timeToStation: 1800 },
      { lineName: '341' },
    ],
  });
  assert.equal(rows.length, 5);
  assert.deepEqual(rows[0], {
    line: '341',
    destination: 'Meridian Water',
    seconds: 329,
  });
  assert.equal(formatDeparturesBoardRow(rows[1]), '15 to Blackwall · due');
  assert.equal(
    formatDeparturesBoardRow(rows[0]),
    '341 to Meridian Water · 5 min',
  );
});
