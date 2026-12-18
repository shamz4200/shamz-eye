// Typical session windows in UTC. Session hours shift with daylight saving;
// the layer labels them as typical hours and computes open/closed from the
// UTC clock, so the state is observed clock math, not exchange data.
//
// The six added sessions (tab-audit item 6) use standard regular-session
// hours verified 2026-12-07: Frankfurt Xetra 09:00-17:30 CET, Singapore SGX
// 09:00-17:00 SGT, Hong Kong HKEX 09:30-16:00 HKT, Shanghai SSE 09:30-15:00
// CST, Sao Paulo B3 10:00-17:55 BRT (from 3 Nov 2026, B3 Circular
// 050/2026-VNC; closing call to 18:00), Toronto TSX 09:30-16:00 EST.
// Lunch breaks and pre-open auctions are excluded, as with the original
// four; the windows are the regular continuous session.
const SESSIONS = [
  {
    id: 'sydney',
    city: 'Sydney',
    lon: 151.2093,
    lat: -33.8688,
    openMin: 21 * 60,
    closeMin: 6 * 60,
  },
  {
    id: 'tokyo',
    city: 'Tokyo',
    lon: 139.6917,
    lat: 35.6895,
    openMin: 0,
    closeMin: 9 * 60,
  },
  {
    id: 'london',
    city: 'London',
    lon: -0.1276,
    lat: 51.5074,
    openMin: 7 * 60,
    closeMin: 16 * 60,
  },
  {
    id: 'new-york',
    city: 'New York',
    lon: -74.006,
    lat: 40.7128,
    openMin: 12 * 60,
    closeMin: 21 * 60,
  },
  {
    id: 'frankfurt',
    city: 'Frankfurt',
    lon: 8.6821,
    lat: 50.1109,
    openMin: 8 * 60,
    closeMin: 16 * 60 + 30,
  },
  {
    id: 'singapore',
    city: 'Singapore',
    lon: 103.8198,
    lat: 1.3521,
    openMin: 1 * 60,
    closeMin: 9 * 60,
  },
  {
    id: 'hong-kong',
    city: 'Hong Kong',
    lon: 114.1694,
    lat: 22.3193,
    openMin: 1 * 60 + 30,
    closeMin: 8 * 60,
  },
  {
    id: 'shanghai',
    city: 'Shanghai',
    lon: 121.4737,
    lat: 31.2304,
    openMin: 1 * 60 + 30,
    closeMin: 7 * 60,
  },
  {
    id: 'sao-paulo',
    city: 'São Paulo',
    lon: -46.6333,
    lat: -23.5505,
    openMin: 13 * 60,
    closeMin: 20 * 60 + 55,
  },
  {
    id: 'toronto',
    city: 'Toronto',
    lon: -79.3832,
    lat: 43.6532,
    openMin: 14 * 60 + 30,
    closeMin: 21 * 60,
  },
];

export { SESSIONS };

const DAY_MINUTES = 24 * 60;

export function isOpen(nowMin, openMin, closeMin) {
  if (openMin < closeMin) return nowMin >= openMin && nowMin < closeMin;
  return nowMin >= openMin || nowMin < closeMin;
}

/** Minutes from `fromMin` until `targetMin`, wrapping past midnight. */
export function minutesUntil(fromMin, targetMin) {
  const delta = (targetMin - fromMin) % DAY_MINUTES;
  return delta <= 0 ? delta + DAY_MINUTES : delta;
}

/** Format a countdown in minutes as `2h 05m` or `45m`. */
export function formatCountdownMinutes(minutes) {
  const total = Math.max(0, Math.floor(minutes));
  const hours = Math.floor(total / 60);
  const mins = total % 60;
  if (hours <= 0) return `${mins}m`;
  return `${hours}h ${String(mins).padStart(2, '0')}m`;
}

/** Format a session window as `07:00–16:00` (UTC). */
export function formatWindow(openMin, closeMin) {
  const fmt = (m) =>
    `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
  return `${fmt(openMin)}–${fmt(closeMin)}`;
}

/**
 * Pure session-state computation from a UTC minute-of-day. One row per
 * session: open/closed, which event is next (open/close) and in how many
 * minutes, and whether it overlaps another open session right now (with the
 * other open cities, so the label can name the overlap).
 */
export function computeSessionStates(nowMin) {
  const states = SESSIONS.map((session) => {
    const open = isOpen(nowMin, session.openMin, session.closeMin);
    return {
      ...session,
      open,
      nextEvent: open ? 'close' : 'open',
      minutesToEvent: open
        ? minutesUntil(nowMin, session.closeMin)
        : minutesUntil(nowMin, session.openMin),
      overlap: false,
      overlapWith: [],
    };
  });
  const openStates = states.filter((row) => row.open);
  if (openStates.length >= 2) {
    for (const row of openStates) {
      row.overlap = true;
      row.overlapWith = openStates
        .filter((other) => other.id !== row.id)
        .map((other) => other.city);
    }
  }
  return states;
}

/** Compute session open/closed state from the UTC clock. No network. */
export function createShamzSessionsSource() {
  return {
    async getSnapshot() {
      const now = new Date();
      return computeSessionStates(now.getUTCHours() * 60 + now.getUTCMinutes());
    },
  };
}
