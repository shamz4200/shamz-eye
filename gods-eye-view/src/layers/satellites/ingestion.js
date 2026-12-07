import { twoline2satrec } from 'satellite.js';
import * as Cesium from 'cesium';
import { msg } from '../../i18n/index.js';
import { noradIdFromSatnum } from '../../sources/tle.js';
import {
  ISS_NORAD,
  MAX_PICKER_SATELLITES,
  PICKER_GROUPS,
  POINT_STYLES,
  selectedGroups,
} from './policy.js';

export function createIngestion({
  state: layerState,
  services,
  parts,
  source,
}) {
  const methods = {
    async update(viewer, { signal = null } = {}) {
      const trackingRefreshEpoch = ++layerState._trackingRefreshEpoch;
      layerState._lastTrackingRefreshOutcome = {
        epoch: trackingRefreshEpoch,
        status: 'source-unavailable',
        failedGroups: [],
      };
      const resourceController = new AbortController();
      layerState._activeUpdateControllers.add(resourceController);
      const updateSignal = signal
        ? AbortSignal.any([signal, resourceController.signal])
        : resourceController.signal;
      try {
        updateSignal.throwIfAborted();
        // Load the picked groups in parallel, in picker order; a failed/empty
        // group degrades gracefully (parseTLE of an upstream error body
        // yields []). Unpicked groups are never fetched — they load nothing.
        const groupsToLoad = PICKER_GROUPS.filter((groupDef) =>
          selectedGroups(layerState._params).includes(groupDef.tag),
        );
        const results = await Promise.all(
          groupsToLoad.map(async (groupDef) => {
            try {
              const res = await source.readGroup(groupDef.path, {
                signal: updateSignal,
              });
              if (!res.ok) return { ...groupDef, entries: [], ok: false };
              const entries = parts.orbits.parseTLE(res.text);
              updateSignal.throwIfAborted();
              return {
                ...groupDef,
                entries,
                ok: entries.length > 0,
                stale: Boolean(res.stale),
              };
            } catch (error) {
              if (updateSignal.aborted || error?.name === 'AbortError')
                throw error;
              return { ...groupDef, entries: [], ok: false };
            }
          }),
        );
        updateSignal.throwIfAborted();

        const failed = results.filter((r) => !r.ok).map((r) => r.path);
        if (failed.length > 0) {
          console.warn(
            `[Data:Satellites] Groups failed or empty: ${failed.join(', ')}`,
          );
        }
        console.log(
          `[Data:Satellites] Loaded ${results.map((r) => `${r.tag}:${r.entries.length}`).join(' ')}`,
        );

        // LOD cap (mobile guard): the full picker set is ~3,500 satellites,
        // so this only bites if CelesTrak grows a group past it. Truncate in
        // picker order — the default six are first, so they are never the
        // ones cut — and record which groups were cut for the picker.
        let cappedGroups = [];
        let cappedEntries = results;
        const totalEntries = results.reduce(
          (sum, r) => sum + r.entries.length,
          0,
        );
        if (totalEntries > MAX_PICKER_SATELLITES) {
          let remaining = MAX_PICKER_SATELLITES;
          cappedEntries = results.map((r) => {
            const take = Math.max(0, Math.min(r.entries.length, remaining));
            remaining -= take;
            if (take < r.entries.length) cappedGroups.push(r.tag);
            return { ...r, entries: r.entries.slice(0, take) };
          });
          console.warn(
            `[Data:Satellites] Picker catalog capped at ${MAX_PICKER_SATELLITES} satellites (${totalEntries} fetched); cut short: ${cappedGroups.join(', ')}`,
          );
        }

        // CelesTrak outage guard (H3): if EVERY group failed, bail BEFORE clearing.
        // Wiping the collection + catalog here would blank all 838 satellites while
        // the chip still read "just now". Keep the existing (stale) catalog on
        // screen and surface the outage instead — do NOT stamp _lastUpdate.
        if (results.every((r) => !r.ok)) {
          // English data (stats reach the voice tools); the panel translates it.
          layerState._lastError = msg('CelesTrak unreachable');
          console.warn(
            '[Data:Satellites] All CelesTrak groups failed — keeping existing catalog, surfacing outage',
          );
          // Re-apply dense mode is skipped (no fresh core catalog); tracking untouched.
          return;
        }

        // At least one group loaded — proceed with a fresh rebuild, but keep the
        // partial outage visible at the layer control instead of presenting the
        // reduced catalog as a fully healthy refresh.
        // i18n-ignore: English data; the panel shows it through FEED_ERROR_PATTERNS (ui/statusText.js)
        layerState._lastError = failed.length
          ? `${failed.length} CelesTrak group${failed.length === 1 ? '' : 's'} unavailable`
          : null;

        // Clear existing
        layerState._pointCollection.removeAll();
        layerState._points.clear();
        for (const path of layerState._orbitPaths.values())
          viewer.scene.primitives.remove(path.primitive);
        layerState._orbitPaths.clear();
        layerState._catalog.clear();
        // The detection overlay caches one record per satellite and stamps its
        // id/class at creation only. A rebuild can re-tag a satellite (a failed
        // group shifts which one wins dedupe), so the cache must go with the
        // catalog or those labels stay stale for the life of the session.
        layerState._detectionObjects.clear();
        layerState._denseIds = [];
        layerState._denseStale = false;
        layerState._denseCursor = 0;
        layerState._denseLoadController?.abort();
        layerState._denseLoadController = null;
        layerState._denseLoadToken++; // cancel any in-flight dense load against the old catalog
        parts.labels._syncIssOverlay();

        const now = new Date();

        // Process all TLE entries in PICKER_GROUPS order
        const allEntries = [];
        for (const r of cappedEntries) {
          for (const e of r.entries)
            allEntries.push({ ...e, group: r.tag, stale: r.stale });
        }

        // Deduplicate by NORAD ID — first (most specific) group tag wins
        const seen = new Set();
        let coreStale = false;
        // Every fetched group gets a count entry up front (0 if none of its
        // satellites propagated) so the picker can tell "loaded, 0 on screen"
        // from "never loaded".
        const groupCounts = {};
        for (const r of cappedEntries) groupCounts[r.tag] = 0;

        for (const entry of allEntries) {
          const satrec = twoline2satrec(entry.line1, entry.line2);
          if (!satrec || satrec.error !== 0) continue;

          const noradId = noradIdFromSatnum(satrec.satnum);
          if (seen.has(noradId)) continue;
          seen.add(noradId);

          // Store in catalog
          layerState._catalog.set(noradId, {
            name: entry.name,
            satrec,
            group: entry.group,
          });

          coreStale ||= entry.stale;

          // Propagate initial position
          const pos = parts.orbits.propagatePosition(satrec, now);
          if (!pos) continue;

          const cartesian = Cesium.Cartesian3.fromDegrees(
            pos.longitude,
            pos.latitude,
            pos.altitude,
          );

          // Add point primitive (styling from the shared table, WS-D3)
          const style = parts.controls._pointStyleFor(noradId, entry.group);
          const point = layerState._pointCollection.add({
            position: cartesian,
            pixelSize: style.pixelSize,
            color: style.color,
            outlineColor: style.outlineColor,
            outlineWidth: style.outlineWidth,
            scaleByDistance: new Cesium.NearFarScalar(1e6, 1.5, 2e7, 0.6),
            id: noradId,
          });

          layerState._points.set(noradId, point);
          groupCounts[entry.group] = (groupCounts[entry.group] || 0) + 1;
        }

        // Show ISS orbital path by default
        if (layerState._catalog.has(ISS_NORAD)) {
          parts.rendering._showOrbitPath(ISS_NORAD, POINT_STYLES.iss.color);
          const issPath = layerState._orbitPaths.get(ISS_NORAD);
          if (issPath) issPath.primitive.show = layerState._params.showOrbits;

          parts.labels._syncIssOverlay();
        }

        layerState._coreStale = coreStale;
        layerState._groupCounts = groupCounts;
        layerState._pickerCappedGroups = cappedGroups;
        layerState._count = layerState._points.size;
        layerState._catalogRevision++;
        layerState._lastUpdate = Date.now();
        layerState._lastPropagation = Date.now();
        layerState._lastTrackingRefreshOutcome = {
          epoch: trackingRefreshEpoch,
          status: failed.length ? 'partial' : 'accepted',
          failedGroups: [...failed],
        };
        console.log(
          `[Data:Satellites] ${layerState._count} satellites active, ISS path shown`,
        );
        // The picker shows per-group counts, so a rebuild pushes a row
        // re-render — otherwise the counts sit stale until the next refresh.
        parts.controls._notifyRowControls?.();

        // Re-apply dense mode after a full catalog rebuild (fire-and-forget —
        // _loadDenseCatalog handles its own errors and token invalidation).
        layerState._denseLoadPromise =
          layerState._params.catalog === 'dense'
            ? parts.catalog._loadDenseCatalog({ signal: updateSignal })
            : Promise.resolve({ status: 'not-requested' });
        // The catalog the published voice subject was resolved against is gone.
        // Re-resolve it, or release the slot if the subject provably did not
        // survive. Deliberately not awaited: it waits on dense settlement, and
        // the rebuild must not block on that.
        void parts.tracking._reconcileTrackedSubjectContext();
        parts.tracking._applyPendingTrackingRestore();
      } catch (e) {
        if (updateSignal.aborted || e?.name === 'AbortError') {
          throw new DOMException('Satellite update aborted', 'AbortError');
        }
        console.warn('[Data:Satellites] Fetch error:', e);
      } finally {
        layerState._activeUpdateControllers.delete(resourceController);
      }
    },
  };

  return { methods };
}
