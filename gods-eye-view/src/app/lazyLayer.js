/**
 * Lazy catalog layers (mobile S1).
 *
 * The application catalog used to statically import every layer module, so
 * first paint shipped one ~3.85 MB bundle containing all ~40 layer modules
 * (including the Cesium-heavy and OSINT ones) whether or not any of them was
 * ever enabled. A lazy layer is a shell that carries only the static
 * presentation fields the panel and lifecycle read before a layer loads
 * (`id`, `name`, `icon`, `source`, `showInTogglePanel`, `requiresKeyId`,
 * `providerIds`) and materializes the real layer on first use — an enable,
 * a params write, or an explicit `ensureLoaded()` — via dynamic `import()`,
 * so the module lands in its own chunk instead of the main bundle.
 *
 * Contract (the shell must be indistinguishable from the real layer until
 * the layer loads):
 * - Synchronous reads the panel/lifecycle make at startup (`id`, `name`,
 *   `icon`, `source`, `showInTogglePanel`, `requiresKeyId`, `providerIds`)
 *   answer from the static descriptor, never from the module.
 * - `enable` / `disable` / `update` await the load, then forward. The
 *   lifecycle awaits these, so a chunked load that is still in flight (or
 *   fails) settles through the normal visibility intent lane.
 * - `attachDataManager` / `attachMapStackController` /
 *   `attachSceneController` are captured at startup and replayed onto the
 *   real layer before it is enabled.
 * - `receiver` / `feeds` (local ADS-B) are live session objects, created
 *   at catalog build and carried on the shell (see constructCatalog.js):
 *   the Radio panel card drives the same RTL-SDR session the layer draws
 *   from, and it is constructed at startup, before any layer loads.
 *   Construction opens no device and makes no request. A layer without
 *   them in its descriptor answers `undefined` for both keys.
 * - `init` awaits the load, then forwards — the lifecycle calls it
 *   unguarded on every first enable, so a fire-and-forget answer would
 *   mark the layer initialized without ever running the real init.
 * - Any other unknown method is a lazy function: calling it starts the
 *   load in the background and forwards the call once the chunk lands,
 *   answering `undefined` in the meantime — so an unguarded startup call
 *   such as `attachSceneController` or `endTuning` can never throw
 *   "is not a function". The exceptions are the keys in PRELOAD_ABSENT:
 *   methods callers probe for with `typeof x === 'function'` (their
 *   absence is meaningful — the caller must take its no-method path) and
 *   non-method fields (`ui`, `testing`, `providerIds`,
 *   `orbitFrameModelMatrix`, `mapAnalystRecord`) stay `undefined` until
 *   load.
 * - `endTuning` is a no-op before load (nothing is tuning if the layer
 *   never loaded) and forwards once loaded.
 * - `setParams` before load is queued and applied before the first enable;
 *   it answers `true` so the params intent lane records the requested
 *   params while the chunk loads.
 * - `getParams` before load answers `null` (no params yet); `getStats`
 *   answers the empty default; `getAllPositions` answers `[]` (no
 *   positions yet — the awareness auto-focus maps over it).
 * - `getRowControls` / `getDiagnostics` are absent until load: the panel
 *   already treats missing row controls as "settles asynchronously" and
 *   repaints through `setRowControlsListener`, which the shell replays and
 *   fires once the chunk lands.
 * - `getUIState` before load answers `null`; the radio renderer returns
 *   early on a null state and the CCTV controls skip a falsy one.
 * - `getSnapshot` before load answers the Recent Imagery initial snapshot
 *   (only that layer defines it, and only its panel reads it synchronously
 *   at startup); the subscription then delivers the live snapshot. The
 *   shape mirrors `createRecentImageryLayer`'s initial state and the unit
 *   test deep-equals it against the real initial snapshot.
 * - `getSourceAvailability` before load answers from the descriptor for
 *   Street Level only: its availability is a pure function of its
 *   configured providers, which the descriptor already carries, so the
 *   lifecycle can refuse the enable before any chunk lands. An
 *   unconfigured Street Level must never materialize just to fail `init`.
 *   Every other layer keeps the absent answer — its availability is only
 *   known to the real module.
 * - `subscribe` listeners are stored and subscribed on the real layer once
 *   it loads (real layers deliver current state immediately).
 * - `destroy` on an unloaded layer is a no-op — destroying must never pull
 *   a chunk in just to tear it down.
 * - A failed load is retried on the next use; the shell never caches a
 *   rejection.
 * - The shell is never thenable (`then` answers `undefined`).
 *
 * @module app/lazyLayer
 */

/**
 * Keys that stay `undefined` until the chunk lands, even though every other
 * unknown key answers a lazy function (see the default case below).
 * - `getRowControls` / `getDiagnostics`: the panel already treats their
 *   absence as "settles asynchronously".
 * - `ui` / `testing` / `providerIds` / `orbitFrameModelMatrix` /
 *   `mapAnalystRecord`: non-method fields whose presence is probed; a lazy
 *   function in their place would lie about the shape of the layer.
 * - `resolveTrackingRestoreTarget` / `findByQuery` /
 *   `setSceneMediaPlayback` / `getSceneShotMediaHold` / `getSelectedInfo` /
 *   `getTrackedInfo` / `getContextSnapshot` / `focusTarget`: callers probe
 *   for these with `typeof x === 'function'` (or `?.`) and take a no-method
 *   path when absent. Answering a function would flip those guards, trigger
 *   a spurious background chunk load, and — for the scene-media pair — lose
 *   the owner/hold the caller meant for the real layer. Enabled layers are
 *   always materialized before these paths run (the lifecycle enable awaits
 *   the load), so the real method answers whenever it matters.
 *   (`getSourceAvailability` is NOT in this set: it is hoisted for Street
 *   Level in the switch below, and answers `undefined` for every other
 *   layer there, so the probe behaviour is unchanged for them.)
 * - `receiver` / `feeds`: object-valued session handles, not methods. A
 *   lazy function in their place would be truthy, so the Radio panel
 *   would construct its SDR card around a function and crash on
 *   `receiver.getState is not a function`. They stay `undefined` unless
 *   the descriptor carries the live sessions (local ADS-B only).
 */
const PRELOAD_ABSENT = new Set([
  'getRowControls',
  'getDiagnostics',
  'ui',
  'testing',
  'providerIds',
  'orbitFrameModelMatrix',
  'mapAnalystRecord',
  'resolveTrackingRestoreTarget',
  'findByQuery',
  'setSceneMediaPlayback',
  'getSceneShotMediaHold',
  'getSelectedInfo',
  'getTrackedInfo',
  'getContextSnapshot',
  'focusTarget',
  'receiver',
  'feeds',
]);

/**
 * The Recent Imagery initial snapshot, as `createRecentImageryLayer`'s
 * `getSnapshot()` returns it for a freshly constructed, never-enabled layer
 * (no box, no candidates, mode `image`, divider centred). A fresh object per
 * call so the panel cannot mutate shared state. Only the Recent Imagery
 * panel reads a snapshot synchronously at startup; no other layer defines
 * `getSnapshot`, so other shells answer `undefined` for it.
 */
function emptyRecentImageryImage() {
  return {
    key: null,
    candidate: null,
    label: null,
    sourceOff: false,
    drapable: false,
  };
}

function defaultRecentImagerySnapshot() {
  return {
    enabled: false,
    box: null,
    boxSizeKm: null,
    boxError: null,
    zoomToFit: false,
    searching: false,
    sources: { hls: true, viirs: false },
    showUnavailable: false,
    hiddenCount: 0,
    candidates: [],
    focusIndex: 0,
    focus: null,
    readout: '',
    recommended: null,
    mode: 'image',
    pins: { a: emptyRecentImageryImage(), b: emptyRecentImageryImage() },
    preview: { ...emptyRecentImageryImage(), slot: null, pending: null },
    shown: { a: null, b: null, swipe: 'none' },
    alpha: 1,
    split: 0.5,
    swapped: false,
    comparison: { active: false, suspended: false },
    borrowedEsri: false,
    notes: [],
    auto: null,
    toolActive: false,
    error: null,
    notice: null,
  };
}

/** Layer methods the app calls on catalog instances outside the lifecycle. */
const LAZY_METHOD_NAMES = new Set([
  'trackById',
  'refocusTrackedById',
  'stopTracking',
  'clearSelection',
  'selectById',
  'getTrackedSubject',
  'setContextAnchor',
  'focusById',
  'focusCamera',
]);

/**
 * Wrap a layer factory in a shell that loads the real layer on first use.
 * @param {object} descriptor Static presentation fields (`id` required).
 * @param {() => Promise<object>} load Build the real layer (dynamic import +
 *   factory call). Called at most once per successful load; retried after a
 *   failure. Must resolve to the layer whose `id` matches the descriptor.
 * @returns {object} The lazy layer shell.
 */
export function createLazyLayer(descriptor, load) {
  if (!descriptor || typeof descriptor.id !== 'string' || !descriptor.id)
    throw new TypeError('A lazy layer descriptor with a stable id is required');
  if (typeof load !== 'function')
    throw new TypeError('A lazy layer loader is required');

  let real = null;
  let loading = null;
  let loadError = null;
  const pendingParams = [];
  const pendingDataManagers = [];
  const pendingMapStackControllers = [];
  const pendingSceneControllers = [];
  const rowControlsListeners = new Set();
  const subscribers = new Map();

  async function materialize() {
    if (real) return real;
    if (!loading) {
      loading = (async () => {
        const layer = await load();
        if (!layer || layer.id !== descriptor.id)
          throw new TypeError(
            `Lazy layer ${descriptor.id} loaded a mismatched layer`,
          );
        real = layer;
        loadError = null;
        for (const manager of pendingDataManagers)
          real.attachDataManager?.(manager);
        pendingDataManagers.length = 0;
        for (const controller of pendingSceneControllers)
          real.attachSceneController?.(controller);
        pendingSceneControllers.length = 0;
        for (const controller of pendingMapStackControllers)
          real.attachMapStackController?.(controller);
        pendingMapStackControllers.length = 0;
        for (const { params, options } of pendingParams) {
          try {
            real.setParams?.(params, options);
          } catch {
            // A queued params write that the real layer rejects is reported
            // by the next explicit write; loading must not fail for it.
          }
        }
        pendingParams.length = 0;
        for (const listener of rowControlsListeners)
          real.setRowControlsListener?.(listener);
        for (const listener of [...rowControlsListeners]) {
          try {
            listener();
          } catch {
            // One broken row-controls listener must not break the load.
          }
        }
        for (const [listener, record] of subscribers) {
          try {
            record.unsubscribe = real.subscribe?.(listener) || null;
          } catch {
            record.unsubscribe = null;
          }
        }
        return real;
      })();
      loading.catch((error) => {
        loadError = error;
        loading = null;
      });
    }
    return loading;
  }

  const target = {
    id: descriptor.id,
    name: descriptor.name,
    icon: descriptor.icon,
    source: descriptor.source,
    showInTogglePanel: descriptor.showInTogglePanel !== false,
    requiresKeyId: descriptor.requiresKeyId ?? null,
  };
  if (descriptor.providerIds) target.providerIds = [...descriptor.providerIds];
  // Live session handles (local ADS-B only): the descriptor carries the
  // instances created at catalog build, so the shell answers the real
  // sessions before the layer loads and the same instances after it (the
  // factory receives them too). `key in _target` answers before the
  // PRELOAD_ABSENT check below, so these are exempt from the denylist.
  if (descriptor.receiver !== undefined) target.receiver = descriptor.receiver;
  if (descriptor.feeds !== undefined) target.feeds = descriptor.feeds;

  return new Proxy(target, {
    get(_target, key) {
      if (key === 'then') return undefined;
      if (key === 'ensureLoaded') return () => materialize();
      if (key === 'isLoaded') return real !== null;
      if (key === 'loadError') return loadError;
      if (typeof key === 'symbol') return Reflect.get(_target, key);
      if (real) {
        // Once loaded the real layer answers everything, including the
        // presentation fields — its getters (e.g. Street Level's
        // map-dependent source) stay live.
        const value = Reflect.get(real, key);
        return typeof value === 'function' ? value.bind(real) : value;
      }
      if (key in _target) return _target[key];
      // Unloaded: only the shell's own behaviour below. (Real is null here;
      // once loaded the branch above answers.)
      switch (key) {
        case 'enable':
        case 'disable':
        case 'update':
        case 'init':
          // Awaited by the lifecycle, so the load must settle first: an
          // `init` that answered immediately would mark the layer
          // initialized without the real init ever running.
          return async (...args) => {
            const layer = await materialize();
            return layer[key](...args);
          };
        case 'destroy':
          // Destroying must never pull a chunk in just to tear it down.
          return async () => true;
        case 'setParams':
          return (params, options) => {
            pendingParams.push({ params, options });
            void materialize().catch(() => {});
            return true;
          };
        case 'getParams':
          return () => null;
        case 'getStats':
          return () => ({ count: 0, lastUpdate: null });
        case 'getAllPositions':
          return () => [];
        case 'getUIState':
          return () => null;
        case 'getSnapshot':
          return () =>
            descriptor.id === 'recent-imagery'
              ? defaultRecentImagerySnapshot()
              : undefined;
        case 'getSourceAvailability':
          // Street Level only: its availability is exactly "at least one
          // provider configured", and the descriptor already carries the
          // configured providers (see describeCatalogLayer). Answering
          // here lets the lifecycle refuse the enable before any chunk
          // lands — an unconfigured Street Level must never materialize
          // just to fail init. Every other layer answers undefined: its
          // availability is only known to the real module, and callers
          // probe with `?.` and take the no-method path.
          if (descriptor.id !== 'street-level') return undefined;
          return () => {
            const available = (descriptor.providerIds?.length ?? 0) > 0;
            return {
              available,
              source: descriptor.id,
              reason: available
                ? null
                : 'No street-level imagery providers configured',
            };
          };
        case 'attachDataManager':
          return (manager) => {
            pendingDataManagers.push(manager);
          };
        case 'attachMapStackController':
          return (controller) => {
            pendingMapStackControllers.push(controller);
          };
        case 'attachSceneController':
          // tools.js calls this unguarded at startup; a fire-and-forget
          // call would lose the wiring, so capture and replay exactly
          // like attachDataManager.
          return (controller) => {
            pendingSceneControllers.push(controller);
          };
        case 'endTuning':
          // No-op before load: nothing is tuning if the layer never
          // loaded. Once loaded the branch above forwards to the real
          // layer.
          return () => {};
        case 'subscribe':
          return (listener) => {
            if (typeof listener !== 'function') return () => {};
            const record = { unsubscribe: null };
            subscribers.set(listener, record);
            return () => {
              subscribers.delete(listener);
              record.unsubscribe?.();
              record.unsubscribe = null;
            };
          };
        case 'setRowControlsListener':
          return (listener) => {
            if (listener == null) {
              rowControlsListeners.clear();
              return;
            }
            if (typeof listener !== 'function') return;
            rowControlsListeners.add(listener);
          };
        case 'setLifecyclePresentation':
          return () => {};
        default:
          if (PRELOAD_ABSENT.has(key)) return undefined;
          if (LAZY_METHOD_NAMES.has(key))
            return (...args) => {
              void materialize().catch(() => {});
              return undefined;
            };
          // Default for any other unknown method: a lazy function that
          // starts the load in the background and forwards the call once
          // the chunk lands, answering `undefined` in the meantime. An
          // unguarded startup call (tools.js `attachSceneController`,
          // radioControls `endTuning`) must never throw "is not a
          // function" — and a layer that never defines the method simply
          // swallows the call, as it would have pre-S1 only after a
          // `?.` guard.
          return (...args) => {
            void materialize()
              .then((layer) => {
                const fn = layer[key];
                if (typeof fn === 'function') fn.apply(layer, args);
              })
              .catch(() => {});
            return undefined;
          };
      }
    },
  });
}
