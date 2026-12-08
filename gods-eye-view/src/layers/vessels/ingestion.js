import { AIS_FIRST_CONNECT_LABEL } from './recordPolicy.js';
import {
  AIS_REAL_FEED_EPOCH_FLOOR_MS,
  AIS_WARM_DATA_STALE_MS,
} from './policy.js';
import { viewAreaMovedEnough } from './viewArea.js';

// A portable export (package.json): no i18n here. The text stays English data
// and the layer panel shows it translated.
const msg = (text) => text;

/** Own source requests and classified feed state through explicit operations. */
export function createIngestion({
  feed,
  readSource,
  readViewer,
  readArea = () => null,
  getRowLimit,
  readCount,
  applyRows,
  classifySnapshot,
  isDefinitiveTransportFailure,
  isGraceEligibleTransport,
  markUnavailable,
  settleFirstConnect,
  now,
  setSourceLabel,
}) {
  async function loadLivePositions(viewer) {
    if (!viewer || feed.loading) return;
    feed.loading = true;
    feed.loadingLabel = feed.loaded ? 'refreshing...' : 'loading...';
    const requestController = new AbortController();
    const requestSessionId = feed.sessionId;
    feed.abort = requestController;

    try {
      // Combine the layer's teardown-abort with a hard timeout so a hung upstream
      // can't wedge the poll indefinitely (parity with the track fetch + flights).
      // 30 s, not 10 s: a cold viewport poll legitimately takes ~6.5 s with a
      // fast upstream (measured 2026-12-08: two sequential tiles at ~1.6-2.6 s
      // each plus ingest), and materially longer from a slow network — the
      // server's own per-tile timeout is 20 s, so a cold viewport costs at
      // most the slowest single tile (tiles poll in parallel). At 10 s the
      // client aborted every cold viewport poll ("The signal timed out.")
      // before the server could ever answer. 30 s matches the first-connect
      // grace (AIS_FIRST_CONNECT_GRACE_MS), so a slow-but-alive poll still
      // settles inside the grace window.
      const signal =
        typeof AbortSignal.any === 'function'
          ? AbortSignal.any([
              requestController.signal,
              AbortSignal.timeout(30000),
            ])
          : requestController.signal;
      // Ask for the vessels in view; a wide view asks for every vessel.
      const area = readArea(viewer);
      feed.lastArea = area;
      const snapshot = await readSource().getSnapshot(
        { maxRows: getRowLimit(), ...(area ? { area } : {}) },
        { signal },
      );
      if (!ownsAisRequest(requestController, requestSessionId)) return;
      setSourceLabel(snapshot.source);
      // Map observations into the existing display store; source fields stop here.
      applyAisFeedSnapshot(viewer, {
        rows: snapshot.records.map(vesselDisplayRow),
        observedAtMs: snapshot.observedAtMs,
        freshness: snapshot.freshness,
        complete: snapshot.complete,
        rawRowCount: snapshot.rawRowCount,
        reason: snapshot.reason,
        status: snapshot.transportStatus,
        lastMessageAt: snapshot.lastMessageAt,
        nextAttemptAt: snapshot.nextAttemptAt,
        refreshing: snapshot.stale,
        newestPositionAt:
          snapshot.observedAtMs == null
            ? null
            : new Date(snapshot.observedAtMs).toISOString(),
        silentForMs: snapshot.silentForMs,
        reconnectAttempt: snapshot.reconnectAttempt,
      });
    } catch (error) {
      if (
        ownsAisRequest(requestController, requestSessionId) &&
        error?.name !== 'AbortError'
      ) {
        // Round 4 — hold last-good: a slow or failed refresh must not flip a
        // settled layer to UNAVAILABLE (live defect 2026-12-08 16:06: a 30 s
        // client timeout turned 1.7K warm vessels UNAVAILABLE). Only data
        // past the stale horizon degrades, and it degrades to STALE — the
        // records are still drawn — never UNAVAILABLE. No data at all keeps
        // the old markUnavailable path (first connect).
        if (feed.firstConnectPhase === 'ready') {
          // lastSuccessAt is a wall-clock receipt time in this layer's own
          // clock frame, so its age is meaningful without the real-feed-era
          // floor the observation-time check needs (see provenDataAgeMs).
          const successAgeMs = Number.isFinite(feed.lastSuccessAt)
            ? now() - feed.lastSuccessAt
            : null;
          if (
            successAgeMs != null &&
            successAgeMs >= 0 &&
            successAgeMs <= AIS_WARM_DATA_STALE_MS
          ) {
            feed.error = null;
            feed.stale = false;
            console.warn(
              '[Data:ais-live-vessels] refresh failed, holding last-good data',
              error,
            );
          } else {
            feed.stale = true;
            feed.error = error?.message || msg('AIS live load failed');
            console.warn(
              '[Data:ais-live-vessels] refresh failed, held data is stale',
              error,
            );
          }
        } else {
          markUnavailable(error?.message || msg('AIS live load failed'));
          console.warn('[Data:ais-live-vessels]', feed.error, error);
        }
      }
    } finally {
      if (
        feed.abort === requestController &&
        feed.sessionId === requestSessionId
      ) {
        feed.loading = false;
        feed.loadingLabel =
          feed.firstConnectPhase === 'loading' ? AIS_FIRST_CONNECT_LABEL : '';
        feed.abort = null;
      }
    }
  }

  /** True while a request still owns this enabled layer lifecycle. */

  function ownsAisRequest(controller, sessionId) {
    return (
      feed.enabled &&
      feed.sessionId === sessionId &&
      feed.abort === controller &&
      !controller.signal.aborted
    );
  }

  /**
   * Age (ms) of one observation time, or null when it cannot prove freshness
   * (round 4): a missing/non-finite time, a fixture-era time below the
   * real-feed floor, or a future-dated time proves nothing either way, so the
   * caller keeps the old behaviour instead of declaring the data fresh. The
   * floor matters because the ownership fixtures carry 1970-era observation
   * times (observedAtMs 500–1000) against a fake clock of the same era —
   * without it those fixtures would read "fresh" and their pinned
   * partial/stale assertions would break.
   */
  function provenDataAgeMs(observedMs) {
    if (!Number.isFinite(observedMs)) return null;
    if (observedMs < AIS_REAL_FEED_EPOCH_FLOOR_MS) return null;
    const age = now() - observedMs;
    if (age < 0) return null;
    return age;
  }

  /** Apply a classified snapshot while preserving warm state on zero accepted rows. */

  function applyAisFeedSnapshot(viewer, payload) {
    const snapshot = classifySnapshot(payload);
    feed.loaded = true;
    feed.loadingLabel = '';
    feed.transportStatus = snapshot.transportStatus;
    feed.nextAttemptAt = Number(payload?.nextAttemptAt) || null;
    feed.lastMessageAt = snapshot.lastMessageAt;
    feed.rawRowCount = snapshot.rawRowCount;
    feed.acceptedRowCount = snapshot.acceptedRowCount;
    feed.partial = payload?.complete === false;

    if (snapshot.acceptedRowCount === 0 && !snapshot.emptyCoverage) {
      feed.count = readCount();
      feed.stale = feed.count > 0 || Boolean(payload?.refreshing);
      if (isDefinitiveTransportFailure(snapshot.transportStatus)) {
        markUnavailable(snapshot.error);
        return { reconciled: false, ...snapshot };
      }
      if (
        feed.firstConnectPhase === 'loading' &&
        isGraceEligibleTransport(snapshot.transportStatus)
      ) {
        feed.error = null;
        feed.loadingLabel = AIS_FIRST_CONNECT_LABEL;
        return { reconciled: false, ...snapshot };
      }
      if (feed.firstConnectPhase === 'loading') {
        markUnavailable(snapshot.error);
        return { reconciled: false, ...snapshot };
      }
      feed.error = snapshot.error;
      return { reconciled: false, ...snapshot };
    }

    settleFirstConnect('ready');
    applyRows(viewer, snapshot.acceptedRows, {
      complete: payload?.complete !== false,
    });
    feed.count = readCount();
    // Round 4 — hold last-good: staleness keys on the AGE of the delivered
    // data, not on one poll's transport outcome. A 'down'/'stale' status with
    // rows observed seconds ago is fresh data that just arrived; surfacing it
    // as STALE/DEGRADED flips a healthy layer on every flapping refresh
    // (live defect 2026-12-08 16:09: "feed down — retrying slowly (attempt
    // 1)" with 1.8K vessels on screen). Past the horizon the old behaviour
    // stands, so a genuinely dead feed still reads STALE.
    const dataAgeMs = provenDataAgeMs(payload?.observedAtMs);
    const dataIsFresh =
      dataAgeMs != null && dataAgeMs <= AIS_WARM_DATA_STALE_MS;
    // 'unknown' freshness is an artifact of having no rows to date, not
    // staleness: a genuinely empty viewport (emptyCoverage) just completed
    // a poll seconds ago, so it must not read STALE.
    feed.stale = dataIsFresh
      ? false
      : Boolean(payload?.refreshing) ||
        payload?.freshness === 'stale' ||
        snapshot.transportStatus === 'stale' ||
        (payload?.freshness === 'unknown' && !snapshot.emptyCoverage);
    // A fresh snapshot clears the mid-refresh "partial" artifact (complete
    // false only because the server was refreshing) but keeps a REAL partial
    // where rows were actually dropped.
    if (dataIsFresh)
      feed.partial = snapshot.acceptedRowCount < snapshot.rawRowCount;
    feed.newestPositionAt = payload?.newestPositionAt || null;
    // Not unconditionally null: a degraded feed keeps its reason even though the
    // cached vessels are still drawable, so the chip cannot go quiet on an
    // outage the user is still looking at — UNLESS the rows just delivered
    // are fresh, in which case there is no outage in the data on screen.
    feed.error = dataIsFresh
      ? null
      : snapshot.error || payload?.reason || null;
    feed.lastUpdate = Object.hasOwn(payload, 'observedAtMs')
      ? payload.observedAtMs
      : now();
    feed.lastSuccessAt = now();
    return { reconciled: true, ...snapshot };
  }

  function vesselDisplayRow(record) {
    return {
      mmsi: record.id,
      reference: record.reference,
      lat: record.latitude,
      lon: record.longitude,
      name: record.name,
      imo: record.imo,
      type: record.type,
      destination: record.destination,
      speed: record.speedMps == null ? null : record.speedMps / 0.514444,
      course: record.courseDeg,
      heading: record.headingDeg,
      last_position_epoch:
        record.observedAtMs == null ? null : record.observedAtMs / 1000,
      last_position_UTC:
        record.observedAtMs == null
          ? ''
          : new Date(record.observedAtMs).toISOString(),
    };
  }
  /** Ask again when the view moved away from the last area asked for. */
  function refreshIfMoved(viewer) {
    if (!feed.enabled || feed.loading) return Promise.resolve();
    const active = viewer || readViewer();
    if (!viewAreaMovedEnough(feed.lastArea ?? null, readArea(active)))
      return Promise.resolve();
    return loadLivePositions(active);
  }

  const methods = {
    update(viewer) {
      if (!feed.enabled) return Promise.resolve();
      return loadLivePositions(viewer || readViewer());
    },
  };

  return {
    loadLivePositions,
    refreshIfMoved,
    ownsAisRequest,
    applyAisFeedSnapshot,
    vesselDisplayRow,
    methods,
  };
}

/** Construct request admission and first-position status for one vessel layer. */
export function createVesselFeed() {
  return {
    enabled: false,
    loading: false,
    loaded: false,
    stale: false,
    partial: false,
    error: null,
    loadingLabel: '',
    lastUpdate: null,
    count: 0,
    newestPositionAt: null,
    /** Wall-clock ms of the last successfully reconciled snapshot (round 4):
        the hold-last-good clock for a failed refresh. Null until the first
        reconcile; lastUpdate cannot serve this — it is null for the empty
        viewport (no rows -> no observation time). */
    lastSuccessAt: null,
    transportStatus: null,
    nextAttemptAt: null,
    lastMessageAt: null,
    rawRowCount: 0,
    acceptedRowCount: 0,
    sessionId: 0,
    firstConnectPhase: 'idle',
    firstConnectStartedAt: null,
    firstConnectDeadline: null,
    firstConnectTimer: null,
    abort: null,
    /** The area last asked for, null for every vessel. */
    lastArea: null,
    /** Stops listening for camera moves. */
    removeViewListener: null,
  };
}
