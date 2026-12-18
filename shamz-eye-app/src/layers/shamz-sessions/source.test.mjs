import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SESSIONS,
  computeSessionStates,
  createShamzSessionsSource,
  formatCountdownMinutes,
  formatWindow,
  isOpen,
  minutesUntil,
} from './source.js';

const ids = (states) => states.filter((row) => row.open).map((row) => row.id);
const byId = (states, id) => states.find((row) => row.id === id);

test('sessions: ten sessions, unique ids, audit set present', () => {
  assert.equal(SESSIONS.length, 10);
  const seen = new Set(SESSIONS.map((session) => session.id));
  assert.equal(seen.size, 10);
  for (const id of [
    'sydney',
    'tokyo',
    'london',
    'new-york',
    'frankfurt',
    'singapore',
    'hong-kong',
    'shanghai',
    'sao-paulo',
    'toronto',
  ]) {
    assert.ok(seen.has(id), `missing session ${id}`);
  }
  for (const session of SESSIONS) {
    assert.ok(
      session.openMin >= 0 && session.openMin < 24 * 60,
      `${session.id} openMin in range`,
    );
    assert.ok(
      session.closeMin >= 0 && session.closeMin < 24 * 60,
      `${session.id} closeMin in range`,
    );
    assert.notEqual(session.openMin, session.closeMin);
  }
});

test('isOpen: boundaries are open-inclusive, close-exclusive', () => {
  // Sydney wraps midnight: 21:00-06:00.
  assert.equal(isOpen(21 * 60 - 1, 21 * 60, 6 * 60), false);
  assert.equal(isOpen(21 * 60, 21 * 60, 6 * 60), true);
  assert.equal(isOpen(6 * 60 - 1, 21 * 60, 6 * 60), true);
  assert.equal(isOpen(6 * 60, 21 * 60, 6 * 60), false);
  // Tokyo: 00:00-09:00.
  assert.equal(isOpen(0, 0, 9 * 60), true);
  assert.equal(isOpen(9 * 60 - 1, 0, 9 * 60), true);
  assert.equal(isOpen(9 * 60, 0, 9 * 60), false);
});

test('minutesUntil: wraps past midnight, same minute is a full day', () => {
  assert.equal(minutesUntil(23 * 60 + 30, 1 * 60), 90);
  assert.equal(minutesUntil(0, 23 * 60 + 59), 23 * 60 + 59);
  assert.equal(minutesUntil(10 * 60, 9 * 60), 23 * 60);
  assert.equal(minutesUntil(1 * 60, 1 * 60), 24 * 60);
});

test('formatCountdownMinutes: sub-hour, hours, zero', () => {
  assert.equal(formatCountdownMinutes(0), '0m');
  assert.equal(formatCountdownMinutes(45), '45m');
  assert.equal(formatCountdownMinutes(59), '59m');
  assert.equal(formatCountdownMinutes(60), '1h 00m');
  assert.equal(formatCountdownMinutes(125), '2h 05m');
  assert.equal(formatCountdownMinutes(976), '16h 16m');
});

test('formatWindow: zero-padded HH:MM pairs', () => {
  assert.equal(formatWindow(7 * 60, 16 * 60), '07:00–16:00');
  assert.equal(formatWindow(13 * 60, 20 * 60 + 55), '13:00–20:55');
  assert.equal(formatWindow(0, 9 * 60), '00:00–09:00');
});

test('computeSessionStates: 15:44 UTC — five open, all overlapping', () => {
  const states = computeSessionStates(15 * 60 + 44);
  assert.deepEqual(ids(states).sort(), [
    'frankfurt',
    'london',
    'new-york',
    'sao-paulo',
    'toronto',
  ]);
  for (const row of states.filter((entry) => entry.open)) {
    assert.equal(row.overlap, true);
    assert.equal(row.nextEvent, 'close');
    const otherCities = states
      .filter((entry) => entry.open && entry.id !== row.id)
      .map((entry) => entry.city);
    assert.deepEqual(row.overlapWith.sort(), otherCities.sort());
  }
  assert.equal(byId(states, 'london').minutesToEvent, 16);
  assert.equal(byId(states, 'frankfurt').minutesToEvent, 46);
  assert.equal(byId(states, 'toronto').minutesToEvent, 21 * 60 - 944);
  // Tokyo closed: opens at 00:00, 8h 16m away.
  assert.equal(byId(states, 'tokyo').nextEvent, 'open');
  assert.equal(byId(states, 'tokyo').minutesToEvent, 496);
  assert.equal(byId(states, 'tokyo').overlap, false);
});

test('computeSessionStates: 02:00 UTC — Asia-Pacific five open', () => {
  const states = computeSessionStates(2 * 60);
  assert.deepEqual(ids(states).sort(), [
    'hong-kong',
    'shanghai',
    'singapore',
    'sydney',
    'tokyo',
  ]);
  assert.equal(byId(states, 'singapore').minutesToEvent, 7 * 60);
  assert.equal(byId(states, 'london').nextEvent, 'open');
  assert.equal(byId(states, 'london').minutesToEvent, 5 * 60);
});

test('computeSessionStates: 10:00 UTC — London and Frankfurt overlap', () => {
  const states = computeSessionStates(10 * 60);
  assert.deepEqual(ids(states).sort(), ['frankfurt', 'london']);
  assert.equal(byId(states, 'london').overlap, true);
  assert.deepEqual(byId(states, 'london').overlapWith, ['Frankfurt']);
  assert.deepEqual(byId(states, 'frankfurt').overlapWith, ['London']);
  // Tokyo closed at 09:00; opens again at midnight, 14h away.
  assert.equal(byId(states, 'tokyo').minutesToEvent, 14 * 60);
});

test('computeSessionStates: 22:00 UTC — Sydney alone, no overlap', () => {
  const states = computeSessionStates(22 * 60);
  assert.deepEqual(ids(states), ['sydney']);
  assert.equal(byId(states, 'sydney').overlap, false);
  assert.deepEqual(byId(states, 'sydney').overlapWith, []);
  assert.equal(byId(states, 'sydney').minutesToEvent, 8 * 60);
});

test('computeSessionStates: midnight wraparound — 23:30 Sydney to close', () => {
  const states = computeSessionStates(23 * 60 + 30);
  assert.equal(byId(states, 'sydney').open, true);
  assert.equal(byId(states, 'sydney').minutesToEvent, 6 * 60 + 30);
  assert.equal(byId(states, 'tokyo').nextEvent, 'open');
  assert.equal(byId(states, 'tokyo').minutesToEvent, 30);
});

test('computeSessionStates: 06:00 UTC — Sydney closes exactly, Tokyo open', () => {
  const states = computeSessionStates(6 * 60);
  assert.equal(byId(states, 'sydney').open, false);
  assert.equal(byId(states, 'sydney').minutesToEvent, 15 * 60);
  assert.equal(byId(states, 'tokyo').open, true);
  assert.equal(byId(states, 'tokyo').minutesToEvent, 3 * 60);
});

test('getSnapshot: ten rows with a sane countdown and overlap shape', async () => {
  const rows = await createShamzSessionsSource().getSnapshot();
  assert.equal(rows.length, 10);
  for (const row of rows) {
    assert.equal(typeof row.open, 'boolean');
    assert.ok(row.nextEvent === 'open' || row.nextEvent === 'close');
    assert.ok(
      Number.isInteger(row.minutesToEvent) &&
        row.minutesToEvent >= 1 &&
        row.minutesToEvent <= 24 * 60,
    );
    assert.equal(typeof row.overlap, 'boolean');
    assert.ok(Array.isArray(row.overlapWith));
    if (row.overlap) assert.ok(row.open && row.overlapWith.length >= 1);
    else assert.equal(row.overlapWith.length, 0);
  }
  const openCount = rows.filter((row) => row.open).length;
  if (openCount >= 2) {
    assert.ok(rows.filter((row) => row.overlap).length === openCount);
  } else {
    assert.ok(rows.every((row) => !row.overlap));
  }
});
