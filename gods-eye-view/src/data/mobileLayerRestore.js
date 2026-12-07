/**
 * Mobile (coarse-pointer) gated layer restore — S2 of the mobile audit
 * (~/workspace/shamz-eye/mobile-audit.md §S2).
 *
 * Re-check note: the audit names `src/ui/contextSession.js:46-96` and
 * `src/data/lifecycle.js:1699` as the restore path, but those are the
 * IN-SESSION context-mode restore (the set a focused mode captured moments
 * ago, already running on this device). The returning-phone restore the
 * audit actually describes — "a returning user who had satellites +
 * flights + vessels + weather + CCTV on desktop gets all of them
 * re-enabled at once on their phone" — is the boot restore owned by
 * `LayerStateCoordinator`, which reads the durable local state and calls
 * `restoreLayerState` per layer. The gate therefore lives in the
 * coordinator, not in the context-session restore: gating the latter would
 * drop layers the user had running on the phone seconds earlier.
 *
 * On a coarse-pointer device, a LOCAL restore re-enables at most the
 * allow-list below; every other stored layer stays off until the user
 * enables it explicitly. The durable stored state is NOT rewritten, so a
 * desktop session (or the same browser on a fine pointer) still restores
 * exactly as before, and a share link restores exactly as its author saw
 * it — a share is deliberate intent to view those layers, not a stale
 * desktop preference.
 */

export const MOBILE_LAYERS_HELD_BACK_EVENT = 'gev:mobile-layers-held-back';

/**
 * Light layers a returning phone may restore on its own. Satellites render
 * from a compact catalog and earthquakes from a small feed; both are cheap
 * at first paint. Everything else — flights, vessels, weather, CCTV,
 * transit, and the rest — waits for an explicit enable.
 */
export const MOBILE_RESTORE_ALLOW_LIST = Object.freeze([
  'earthquakes',
  'satellites',
]);

/** Same coarse-pointer check as the render and tileset caps. */
export function isCoarsePointerDevice() {
  return globalThis.matchMedia?.('(pointer: coarse)').matches ?? false;
}

/**
 * Split a stored enabled set into the layers a coarse-pointer restore may
 * re-enable and the layers it must hold back.
 * @param {Iterable<string>} enabledLayerIds Stored enabled layer ids.
 * @returns {{ restored: string[], heldBack: string[] }} Both in input order.
 */
export function filterMobileRestoreLayerIds(enabledLayerIds) {
  const allowed = new Set(MOBILE_RESTORE_ALLOW_LIST);
  const restored = [];
  const heldBack = [];
  for (const layerId of enabledLayerIds || []) {
    if (allowed.has(layerId)) restored.push(layerId);
    else heldBack.push(layerId);
  }
  return { restored, heldBack };
}

/**
 * The ids the last gated restore held back, so the Layers sheet can say so.
 * The coordinator writes this; the panel reads it when it renders. The
 * window event below is only a nudge to re-render if the panel is already
 * mounted — the store, not the event, is the source of truth, because the
 * restore usually finishes before the panel mounts.
 */
let heldBackLayerIds = [];

export function getMobileHeldBackLayerIds() {
  return [...heldBackLayerIds];
}

export function setMobileHeldBackLayerIds(layerIds) {
  heldBackLayerIds = [...(layerIds || [])];
  return [...heldBackLayerIds];
}

/**
 * Record a gated restore and tell any mounted Layers sheet to re-render.
 * A no-op (except for the store write) when nothing was held back, and safe
 * to call where there is no window (unit tests, SSR).
 * @param {Iterable<string>} layerIds Held-back layer ids.
 * @returns {string[]} The recorded held-back ids.
 */
export function publishMobileHeldBackLayerIds(layerIds) {
  const heldBack = setMobileHeldBackLayerIds(layerIds);
  if (heldBack.length === 0) return heldBack;
  try {
    globalThis.window?.dispatchEvent?.(
      new CustomEvent(MOBILE_LAYERS_HELD_BACK_EVENT, {
        detail: { layerIds: [...heldBack] },
      }),
    );
  } catch {
    /* Event delivery is best effort; the store still carries the state. */
  }
  return heldBack;
}
