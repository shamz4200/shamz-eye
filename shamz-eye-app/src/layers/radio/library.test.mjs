import test from 'node:test';
import assert from 'node:assert/strict';
import { createLibrary } from './library.js';
import { createState } from './state.js';

function station(id, name, bitrate = 128) {
  return {
    id,
    name,
    lat: 0,
    lon: 0,
    streamUrl: `https://stream.example.org/${id}.mp3`,
    homepage: null,
    tags: [],
    languages: [],
    state: '',
    country: '',
    countryCode: '',
    metadataTrust: 'untrusted-community',
    codec: 'MP3',
    bitrate,
  };
}

function memoryStorage() {
  const store = new Map();
  return {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  };
}

function createLibraryHarness({ storage = null } = {}) {
  const previousStorage = globalThis.localStorage;
  if (storage === null) {
    delete globalThis.localStorage;
  } else {
    globalThis.localStorage = storage;
  }
  const state = createState({ services: {} });
  const emitted = [];
  const parts = {
    presentation: {
      emitState: () => emitted.push(true),
    },
    clustering: {
      resetRadioClusterOverlayIdentities: () => {},
    },
    rendering: {
      updateRenderVisibility: () => {},
      scheduleRadioOverlayPublish: () => {},
    },
  };
  const library = createLibrary({
    state,
    services: {},
    parts,
    source: {},
  });
  return {
    state,
    parts,
    library,
    emitted,
    restore: () => {
      if (previousStorage === undefined) delete globalThis.localStorage;
      else globalThis.localStorage = previousStorage;
    },
  };
}

test('radio favourites toggle only known stations and persist', () => {
  const storage = memoryStorage();
  const { state, library, restore } = createLibraryHarness({ storage });
  try {
    const first = station('00000000-0000-4000-8000-000000000001', 'One FM');
    const second = station('00000000-0000-4000-8000-000000000002', 'Two FM');
    state._stationById.set(first.id, first);
    state._stationById.set(second.id, second);
    library.loadRadioLibrary();
    assert.equal(library.toggleRadioFavourite('unknown-id'), false);
    assert.equal(library.toggleRadioFavourite(first.id), true);
    assert.equal(library.isRadioFavourite(first.id), true);
    assert.deepEqual(
      library.favouriteRadioStations().map((entry) => entry.id),
      [first.id],
    );
    // A fresh harness over the same storage reloads the favourite.
    const reloaded = createLibraryHarness({ storage });
    try {
      reloaded.state._stationById.set(first.id, first);
      reloaded.state._stationById.set(second.id, second);
      reloaded.library.loadRadioLibrary();
      assert.equal(reloaded.library.isRadioFavourite(first.id), true);
    } finally {
      reloaded.restore();
    }
    assert.equal(library.toggleRadioFavourite(first.id), true);
    assert.equal(library.isRadioFavourite(first.id), false);
    assert.deepEqual(library.favouriteRadioStations(), []);
  } finally {
    restore();
  }
});

test('radio recents keep play order, dedupe and cap at twenty', () => {
  const { state, library, restore } = createLibraryHarness();
  try {
    const stations = Array.from({ length: 22 }, (_, index) =>
      station(
        `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
        `Station ${index}`,
      ),
    );
    for (const entry of stations) state._stationById.set(entry.id, entry);
    for (const entry of stations) library.recordRadioRecent(entry.id);
    assert.equal(library.recentRadioStations().length, 20);
    assert.equal(
      library.recentRadioStations()[0].id,
      stations[21].id,
    );
    // Replaying an older station moves it to the head without duplicating.
    library.recordRadioRecent(stations[5].id);
    const recent = library.recentRadioStations();
    assert.equal(recent.length, 20);
    assert.equal(recent[0].id, stations[5].id);
    assert.equal(
      recent.filter((entry) => entry.id === stations[5].id).length,
      1,
    );
    // Stations the directory no longer serves drop out of the list.
    state._stationById.delete(stations[21].id);
    assert.equal(
      library
        .recentRadioStations()
        .some((entry) => entry.id === stations[21].id),
      false,
    );
    assert.equal(library.recordRadioRecent('unknown-id'), false);
  } finally {
    restore();
  }
});

test('radio bitrate filter accepts only the published minimums', () => {
  const { state, library, restore } = createLibraryHarness();
  try {
    const low = station('00000000-0000-4000-8000-000000000001', 'Low', 64);
    const high = station(
      '00000000-0000-4000-8000-000000000002',
      'High',
      320,
    );
    assert.equal(library.stationMatchesRadioBitrate(low, 0), true);
    assert.equal(library.stationMatchesRadioBitrate(low, 128), false);
    assert.equal(library.stationMatchesRadioBitrate(high, 192), true);
    assert.equal(
      library.stationMatchesRadioBitrate({ ...high, bitrate: null }, 64),
      false,
    );
    assert.equal(library.setRadioBitrateFilter(96), false);
    assert.equal(library.setRadioBitrateFilter(128), true);
    assert.equal(state._bitrateMinimum, 128);
    assert.equal(library.setRadioBitrateFilter(128), true);
    assert.equal(library.setRadioBitrateFilter(0), true);
    assert.equal(state._bitrateMinimum, 0);
  } finally {
    restore();
  }
});

test('radio library survives missing or corrupt storage', () => {
  const { library, restore } = createLibraryHarness({ storage: null });
  try {
    // No localStorage at all (server render, private mode): in-memory only.
    library.loadRadioLibrary();
    assert.equal(library.toggleRadioFavourite('x'), false);
  } finally {
    restore();
  }
  const corrupt = memoryStorage();
  corrupt.setItem('shamz-eye:radio:favourites', '{not json');
  corrupt.setItem('shamz-eye:radio:recent', '["ok"]');
  const second = createLibraryHarness({ storage: corrupt });
  try {
    second.library.loadRadioLibrary();
    assert.deepEqual(second.library.favouriteRadioStations(), []);
    assert.deepEqual(second.state._recentlyPlayed, ['ok']);
  } finally {
    second.restore();
  }
});
