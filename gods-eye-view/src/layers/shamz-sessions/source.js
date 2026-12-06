// Typical session windows in UTC. Session hours shift with daylight saving;
// the layer labels them as typical hours and computes open/closed from the
// UTC clock, so the state is observed clock math, not exchange data.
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
];

function isOpen(nowMin, openMin, closeMin) {
  if (openMin < closeMin) return nowMin >= openMin && nowMin < closeMin;
  return nowMin >= openMin || nowMin < closeMin;
}

/** Compute session open/closed state from the UTC clock. No network. */
export function createShamzSessionsSource() {
  return {
    async getSnapshot() {
      const now = new Date();
      const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
      return SESSIONS.map((session) => ({
        ...session,
        open: isOpen(nowMin, session.openMin, session.closeMin),
      }));
    },
  };
}
