import {
  RADIO_BITRATE_MINIMUMS,
  RADIO_FAVOURITES_MAX,
  RADIO_FAVOURITES_STORAGE_KEY,
  RADIO_RECENT_MAX,
  RADIO_RECENT_STORAGE_KEY,
} from './policy.js';

/**
 * Favourites, recently played and the bitrate filter. Favourites and recents
 * persist in localStorage (per browser); a station the directory no longer
 * serves simply drops out of the resolved lists. Nothing here plays audio.
 */
export function createLibrary({
  state: layerState,
  services,
  parts,
  source,
}) {
  const storage =
    typeof globalThis.localStorage === 'object' &&
    globalThis.localStorage !== null
      ? globalThis.localStorage
      : null;

  function readStoredIds(key, max) {
    if (!storage) return [];
    try {
      const raw = storage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((id) => typeof id === 'string' && id)
        .slice(0, max);
    } catch {
      return [];
    }
  }

  function writeStoredIds(key, ids) {
    if (!storage) return;
    try {
      storage.setItem(key, JSON.stringify(ids));
    } catch {
      // Private mode / quota: favourites stay in memory for this session.
    }
  }

  /** Load persisted favourites and recents into layer state (called on init). */
  function loadRadioLibrary() {
    layerState._favourites = new Set(
      readStoredIds(RADIO_FAVOURITES_STORAGE_KEY, RADIO_FAVOURITES_MAX),
    );
    layerState._recentlyPlayed = readStoredIds(
      RADIO_RECENT_STORAGE_KEY,
      RADIO_RECENT_MAX,
    );
  }

  function persistFavourites() {
    writeStoredIds(
      RADIO_FAVOURITES_STORAGE_KEY,
      [...layerState._favourites],
    );
  }

  function persistRecent() {
    writeStoredIds(RADIO_RECENT_STORAGE_KEY, layerState._recentlyPlayed);
  }

  function isRadioFavourite(id) {
    return layerState._favourites.has(String(id));
  }

  /** Toggle a known station's favourite; unknown ids are ignored. */
  function toggleRadioFavourite(id) {
    const stationId = String(id);
    if (!layerState._stationById.has(stationId)) return false;
    if (layerState._favourites.has(stationId)) {
      layerState._favourites.delete(stationId);
    } else {
      if (layerState._favourites.size >= RADIO_FAVOURITES_MAX) return false;
      layerState._favourites.add(stationId);
    }
    persistFavourites();
    parts.presentation.emitState();
    return true;
  }

  /** Record a played station at the head of the recent list. */
  function recordRadioRecent(id) {
    const stationId = String(id);
    if (!layerState._stationById.has(stationId)) return false;
    layerState._recentlyPlayed = [
      stationId,
      ...layerState._recentlyPlayed.filter((entry) => entry !== stationId),
    ].slice(0, RADIO_RECENT_MAX);
    persistRecent();
    parts.presentation.emitState();
    return true;
  }

  /** Resolve favourite ids to stations the directory still serves. */
  function favouriteRadioStations() {
    return [...layerState._favourites]
      .map((id) => layerState._stationById.get(id))
      .filter(Boolean);
  }

  /** Resolve recent ids to stations the directory still serves. */
  function recentRadioStations() {
    return layerState._recentlyPlayed
      .map((id) => layerState._stationById.get(id))
      .filter(Boolean);
  }

  /** Whether a station passes the minimum-bitrate filter. */
  function stationMatchesRadioBitrate(station, minimum = 0) {
    const floor = Number(minimum) || 0;
    if (floor <= 0) return true;
    const bitrate = Number(station?.bitrate);
    return Number.isFinite(bitrate) && bitrate >= floor;
  }

  /** Change the minimum-bitrate filter without interrupting playback. */
  function setRadioBitrateFilter(minimum) {
    const next = Number(minimum);
    if (
      !Number.isFinite(next) ||
      !RADIO_BITRATE_MINIMUMS.includes(next)
    )
      return false;
    if (next === layerState._bitrateMinimum) return true;
    layerState._bitrateMinimum = next;
    parts.clustering.resetRadioClusterOverlayIdentities();
    parts.rendering.updateRenderVisibility();
    parts.rendering.scheduleRadioOverlayPublish();
    parts.presentation.emitState();
    return true;
  }

  return {
    loadRadioLibrary,
    isRadioFavourite,
    toggleRadioFavourite,
    recordRadioRecent,
    favouriteRadioStations,
    recentRadioStations,
    stationMatchesRadioBitrate,
    setRadioBitrateFilter,
  };
}
