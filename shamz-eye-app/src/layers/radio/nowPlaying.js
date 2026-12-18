import {
  RADIO_NOW_PLAYING_MAX_STATIONS,
  RADIO_NOW_PLAYING_REFRESH_MS,
} from './policy.js';

/**
 * Icecast now-playing for the stations in view. The server matches the
 * stations' stream URLs (then names) against the Icecast directory and
 * returns only the songs that matched; anything unmatched simply has no
 * now-playing line, never a guessed song.
 */
export function createNowPlaying({
  state: layerState,
  services,
  parts,
  source,
}) {
  function selectedNowPlayingSong() {
    const selected = parts.queries.selectedStation();
    if (!selected?.streamUrl) return null;
    return layerState._nowPlaying.get(selected.streamUrl) || null;
  }

  function nowPlayingSongFor(station) {
    if (!station?.streamUrl) return null;
    return layerState._nowPlaying.get(station.streamUrl) || null;
  }

  /** Refresh now-playing for the selected station first, then the visible list. */
  async function updateNowPlaying() {
    if (!layerState._enabled || !layerState._stations.length) return false;
    const generation = ++layerState._nowPlayingRequestGeneration;
    const sessionGeneration = layerState._sessionGeneration;
    const selected = parts.queries.selectedStation();
    const visible = parts.queries.visibleStations();
    const stations = [];
    const seen = new Set();
    const take = (station) => {
      if (
        !station?.streamUrl ||
        seen.has(station.streamUrl) ||
        stations.length >= RADIO_NOW_PLAYING_MAX_STATIONS
      )
        return;
      seen.add(station.streamUrl);
      stations.push(station);
    };
    take(selected);
    const playing = layerState._audioStationId
      ? layerState._stationById.get(layerState._audioStationId)
      : null;
    take(playing);
    for (const station of visible) take(station);
    if (!stations.length) return false;
    try {
      const body = await source.getNowPlaying(stations);
      if (
        generation !== layerState._nowPlayingRequestGeneration ||
        sessionGeneration !== layerState._sessionGeneration ||
        !layerState._enabled
      )
        return false;
      const songs = new Map();
      for (const [url, song] of Object.entries(body.songs || {})) {
        if (typeof song === 'string' && song) songs.set(url, song);
      }
      layerState._nowPlaying = songs;
      layerState._nowPlayingUpdatedAt = body.updatedAt;
      layerState._nowPlayingStale = body.stale;
      parts.presentation.emitState();
      return true;
    } catch {
      // Now-playing is decoration on the directory, never a layer error:
      // a failed refresh keeps the previous songs (or none) and the
      // directory keeps working. The next minute retries.
      return false;
    }
  }

  function startNowPlayingRefresh() {
    stopNowPlayingRefresh();
    layerState._nowPlayingTimer = setInterval(() => {
      void updateNowPlaying();
    }, RADIO_NOW_PLAYING_REFRESH_MS);
    if (typeof layerState._nowPlayingTimer?.unref === 'function')
      layerState._nowPlayingTimer.unref();
    void updateNowPlaying();
  }

  function stopNowPlayingRefresh() {
    if (layerState._nowPlayingTimer) {
      clearInterval(layerState._nowPlayingTimer);
      layerState._nowPlayingTimer = null;
    }
    layerState._nowPlayingRequestGeneration += 1;
  }

  return {
    selectedNowPlayingSong,
    nowPlayingSongFor,
    updateNowPlaying,
    startNowPlayingRefresh,
    stopNowPlayingRefresh,
  };
}
