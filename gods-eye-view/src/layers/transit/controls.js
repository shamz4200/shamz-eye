import { t } from '../../i18n/index.js';
import { greatCircleKm } from '../../geoDistance.js';
import {
  DEPARTURES_REFRESH_MS,
  DEPARTURES_STOPS_LIMIT,
  NEARBY_STOPS_CACHE_MS,
  NEARBY_STOPS_RADIUS_KM,
  NEARBY_STOPS_REFETCH_KM,
  departuresBoardRows,
} from './policy.js';

/**
 * Manager wiring + the Transit row's sub-controls. Transit's data arrives
 * from camera-driven proximity polls, not only from the manager's own tick,
 * so the layer keeps a handle it can use to repaint its panel row the moment
 * a snapshot lands.
 *
 * The row also carries the departures board's discoverable entry point: a
 * STOPS chip opens a list of the stops near the camera centre (the stops
 * client existed but nothing called it, so the board was reachable only by
 * clicking a moving vehicle on the globe). Clicking a stop shows its live
 * departures board in the list, under the stop; clicking it again closes
 * the board. Only feeds with a departures route are ever asked (TfL,
 * Transitland); a GTFS-RT feed has no stops route and is never queried.
 * @param {object} context
 * @returns {object}
 */
export function createControls({ state, services, parts, source }) {
  void services;
  /** Push a row-controls repaint to the Layers panel, if it subscribed. */
  function _notifyRowControls() {
    state._rowControlsListener?.();
  }

  /** Active feeds that answer the stops/departures routes. */
  function _departuresFeeds() {
    return [...state._activeFeeds.values()].filter(
      (feed) => feed?.kind === 'tfl' || feed?.kind === 'transitland',
    );
  }

  /** "feedId:stopId" for a cached stop entry. */
  function _stopKey(stop) {
    return `${stop.feedId}:${stop.id}`;
  }

  /** Whether the cached stops circle is too old or too far away to show. */
  function _stopsCacheStale(center) {
    const cache = state._nearbyStops;
    if (!cache || !Array.isArray(cache.stops)) return true;
    if (Date.now() - cache.at > NEARBY_STOPS_CACHE_MS) return true;
    return (
      greatCircleKm(center, { lat: cache.lat, lon: cache.lon }) >
      NEARBY_STOPS_REFETCH_KM
    );
  }

  /**
   * Fetch the stops around `center` from every departures feed, nearest
   * first, capped at DEPARTURES_STOPS_LIMIT. One feed failing must not hide
   * the other's stops; only when NO feed answered does the list report a
   * failure. A late answer for a superseded fetch is dropped by sequence.
   */
  async function _fetchNearbyStops(seq, center) {
    let answered = false;
    const stops = [];
    for (const feed of _departuresFeeds()) {
      try {
        const rows = await source.getStops(feed.id, {
          lat: center.lat,
          lon: center.lon,
          radiusKm: NEARBY_STOPS_RADIUS_KM,
        });
        answered = true;
        for (const row of Array.isArray(rows) ? rows : []) {
          if (
            !row?.id ||
            !row?.name ||
            !Number.isFinite(row.lat) ||
            !Number.isFinite(row.lon)
          )
            continue;
          stops.push({
            feedId: feed.id,
            feedName: feed.name,
            id: String(row.id),
            name: String(row.name),
            lat: row.lat,
            lon: row.lon,
            distanceKm: greatCircleKm(center, { lat: row.lat, lon: row.lon }),
          });
        }
      } catch {
        // A failed feed leaves its stops out; the list says so only when
        // every feed failed, below.
      }
    }
    if (seq !== state._stopsSeq) return;
    stops.sort(
      (a, b) =>
        a.distanceKm - b.distanceKm || (a.name < b.name ? -1 : 1),
    );
    state._nearbyStops = {
      at: Date.now(),
      lat: center.lat,
      lon: center.lon,
      stops: answered ? stops.slice(0, DEPARTURES_STOPS_LIMIT) : [],
      total: answered ? stops.length : 0,
      loading: false,
      error: answered ? null : 'load-failed',
    };
    // A refetch that drops the selected stop (the camera moved on) must not
    // keep showing a board for a stop that is no longer in the list. A
    // failed refetch answers nothing, so it leaves the selection alone.
    if (
      answered &&
      state._selectedStopKey &&
      !state._nearbyStops.stops.some(
        (stop) => _stopKey(stop) === state._selectedStopKey,
      )
    ) {
      state._selectedStopKey = null;
      state._selectedStopBoard = null;
      state._stopBoardSeq += 1;
    }
    _notifyRowControls();
  }

  /**
   * Kick off a stops fetch when the list is open and the cache cannot serve
   * this centre. getRowControls stays synchronous — it returns the cached
   * list (or a loading line) and the fetch repaints through the listener
   * when it lands.
   */
  function _maybeFetchNearbyStops(center) {
    if (!state._stopsListOpen) return;
    if (state._nearbyStops?.loading) return;
    if (!_stopsCacheStale(center)) return;
    state._stopsSeq += 1;
    const seq = state._stopsSeq;
    state._nearbyStops = {
      ...(state._nearbyStops || { stops: [], total: 0 }),
      at: state._nearbyStops?.at || 0,
      lat: center.lat,
      lon: center.lon,
      loading: true,
      error: null,
    };
    void _fetchNearbyStops(seq, center);
  }

  /**
   * Live departures at the selected stop, for the list's board. One fetch
   * at a time, keyed by a sequence so a late answer for a deselected stop
   * is dropped, and re-asked when the board goes stale.
   */
  async function _fetchStopBoard(seq, feedId, stopId) {
    try {
      const body = await source.getDepartures(feedId, stopId);
      if (seq !== state._stopBoardSeq) return;
      if (state._selectedStopKey !== `${feedId}:${stopId}`) return;
      state._selectedStopBoard = {
        feedId,
        stop: body?.stop ?? stopId,
        at: Date.now(),
        departures: Array.isArray(body?.departures) ? body.departures : [],
        error: null,
      };
    } catch {
      if (
        seq === state._stopBoardSeq &&
        state._selectedStopKey === `${feedId}:${stopId}`
      ) {
        // Dated like a success, so the list re-asks after the same refresh
        // window instead of hammering a failing stop on every repaint.
        state._selectedStopBoard = {
          feedId,
          stop: stopId,
          at: Date.now(),
          departures: [],
          error: 'load-failed',
        };
      }
    } finally {
      if (seq === state._stopBoardSeq) state._stopBoardLoading = false;
    }
    _notifyRowControls();
  }

  function _maybeFetchStopBoard() {
    const key = state._selectedStopKey;
    if (!key || state._stopBoardLoading) return;
    const separator = key.indexOf(':');
    if (separator < 0) return;
    const feedId = key.slice(0, separator);
    const stopId = key.slice(separator + 1);
    const current = state._selectedStopBoard;
    const fresh =
      current &&
      current.feedId === feedId &&
      current.stop === stopId &&
      Date.now() - current.at < DEPARTURES_REFRESH_MS;
    if (fresh) return;
    state._stopBoardSeq += 1;
    state._stopBoardLoading = true;
    void _fetchStopBoard(state._stopBoardSeq, feedId, stopId);
  }

  /** One board row in the list: the line leads, the destination follows. */
  function _boardRowItem(key, row, index) {
    return {
      id: `board:${key}:${index}`,
      lead: row.line,
      text:
        row.seconds < 60
          ? t('to {destination} · due', { destination: row.destination })
          : t('to {destination} · {minutes} min', {
              destination: row.destination,
              minutes: Math.floor(row.seconds / 60),
            }),
      disabled: true,
    };
  }

  /**
   * The board under the selected stop: its rows, or one honest line while
   * the fetch is in flight, when it failed, or when nothing is due.
   */
  function _boardItems(stop) {
    const key = _stopKey(stop);
    const board = state._selectedStopBoard;
    if (
      !board ||
      board.feedId !== stop.feedId ||
      board.stop !== stop.id
    ) {
      return [
        {
          id: `board:${key}:loading`,
          text: t('Loading departures…'),
          disabled: true,
        },
      ];
    }
    if (board.error) {
      return [
        {
          id: `board:${key}:error`,
          text: t('Could not load departures for this stop.'),
          disabled: true,
        },
      ];
    }
    const rows = departuresBoardRows(board);
    if (rows.length === 0) {
      return [
        {
          id: `board:${key}:empty`,
          text: t('No departures listed for this stop.'),
          disabled: true,
        },
      ];
    }
    return rows.map((row, index) => _boardRowItem(key, row, index));
  }

  /**
   * Row-list items for the nearby stops: the cached stops nearest first,
   * each clickable to show its departures board, with the board's rows
   * directly under the selected stop. Clicking the selected stop again
   * closes its board.
   * @returns {{ ariaLabel: string, items: Array<object> }}
   */
  function _stopsList() {
    const feeds = _departuresFeeds();
    if (feeds.length === 0) {
      return {
        ariaLabel: t('Nearby stops'),
        items: [
          {
            id: 'stops-no-feed',
            text: t(
              'No departures feed covers this view. Fly to a covered city.',
            ),
            disabled: true,
          },
        ],
      };
    }
    const center = parts.viewport?.getCameraCenterLatLon?.();
    if (!center) {
      return {
        ariaLabel: t('Nearby stops'),
        items: [
          {
            id: 'stops-no-camera',
            text: t(
              'Move the camera over a covered city to list nearby stops.',
            ),
            disabled: true,
          },
        ],
      };
    }
    _maybeFetchNearbyStops(center);
    _maybeFetchStopBoard();
    const cache = state._nearbyStops;
    if (!cache || (cache.loading && cache.stops.length === 0)) {
      return {
        ariaLabel: t('Nearby stops'),
        items: [
          {
            id: 'stops-loading',
            text: t('Loading nearby stops…'),
            disabled: true,
          },
        ],
      };
    }
    if (cache.error && cache.stops.length === 0) {
      return {
        ariaLabel: t('Nearby stops'),
        items: [
          {
            id: 'stops-error',
            text: t('Could not load nearby stops.'),
            disabled: true,
          },
        ],
      };
    }
    const items = [];
    const selectedKey = state._selectedStopKey;
    for (const stop of cache.stops) {
      const key = _stopKey(stop);
      const isSelected = key === selectedKey;
      items.push({
        id: `stop:${key}`,
        lead: t('{distance} km', {
          distance: stop.distanceKm.toFixed(1),
        }),
        text: `${stop.name} · ${stop.feedName}`,
        active: isSelected,
        params: { selectedStopKey: isSelected ? null : key },
      });
      if (isSelected) items.push(..._boardItems(stop));
    }
    if (cache.total > cache.stops.length) {
      items.push({
        id: 'stops-truncated',
        text: t('Showing the {count} nearest stops.', {
          count: cache.stops.length,
        }),
        disabled: true,
      });
    }
    if (items.length === 0) {
      items.push({
        id: 'stops-empty',
        text: t('No stops near this view.'),
        disabled: true,
      });
    }
    return { ariaLabel: t('Nearby stops'), items };
  }

  const methods = {
    /**
     * @param {object} dataManager DataLayerManager instance.
     */
    attachDataManager(dataManager) {
      state._dataManager = dataManager;
    },

    /**
     * Runtime params (DataLayerManager.setLayerParams path).
     * stopsListOpen: whether the nearby-stops list is open; selectedStopKey:
     * a "feedId:stopId" key to show the departures board for (null closes
     * it). A selection naming no cached stop is rejected — the list must
     * never claim a board for a stop it did not list. Closing the list
     * clears the selection with it.
     * @param {{ stopsListOpen?: boolean, selectedStopKey?: string|null }} [params]
     */
    setParams(params = {}, { origin = 'programmatic' } = {}) {
      void origin;
      if (params.stopsListOpen !== undefined) {
        state._stopsListOpen = params.stopsListOpen === true;
        if (!state._stopsListOpen) {
          state._selectedStopKey = null;
          state._selectedStopBoard = null;
          state._stopBoardSeq += 1;
        }
        _notifyRowControls();
      }
      if (params.selectedStopKey !== undefined) {
        if (params.selectedStopKey === null) {
          state._selectedStopKey = null;
          state._selectedStopBoard = null;
          state._stopBoardSeq += 1;
          _notifyRowControls();
        } else {
          if (typeof params.selectedStopKey !== 'string') return false;
          const stop = state._nearbyStops?.stops?.find(
            (entry) => _stopKey(entry) === params.selectedStopKey,
          );
          if (!stop) return false;
          if (state._selectedStopKey !== params.selectedStopKey) {
            state._selectedStopKey = params.selectedStopKey;
            state._selectedStopBoard = null;
            state._stopBoardSeq += 1;
          }
          _notifyRowControls();
        }
      }
      return true;
    },

    /** @returns {{ stopsListOpen: boolean, selectedStopKey: string|null }} Current runtime params. */
    getParams() {
      return {
        stopsListOpen: state._stopsListOpen === true,
        selectedStopKey: state._selectedStopKey,
      };
    },

    /**
     * Layer-row sub-controls (DataLayerManager row-controls contract): the
     * STOPS chip, which opens the nearby-stops list, and — while it is open
     * — the stops near the camera centre as a clickable list. Clicking a
     * stop shows its live departures board under it, exactly like the board
     * on a selected vehicle's card.
     * @returns {{ chips: Array<object>, list?: object }} Row controls.
     */
    getRowControls() {
      const listOpen = state._stopsListOpen === true;
      const controls = {
        chips: [
          {
            id: 'stops',
            label: t('STOPS'),
            active: listOpen,
            title: t('Nearby stops with live departures'),
            params: { stopsListOpen: !listOpen },
          },
        ],
      };
      if (listOpen) {
        controls.list = _stopsList();
      }
      return controls;
    },

    /**
     * Install the manager's "row controls changed" callback. Stops and
     * board fetches push a re-render through this; nothing else would
     * repaint the row before the next scheduled refresh.
     * @param {(() => void)|null} listener Callback, or null to detach.
     */
    setRowControlsListener(listener) {
      state._rowControlsListener =
        typeof listener === 'function' ? listener : null;
    },
  };

  return { methods };
}
