import { FIRMS_WINDOWS } from '../../data/firmsCsv.js';
import { t } from '../../i18n/index.js';

/**
 * FIRMS row controls (DataLayerManager row-controls contract, same shape as
 * the earthquakes layer): trailing-window chips (24H / 7D). A window change
 * while enabled refetches at once — the manager does not re-poll on a params
 * change, and a toggle that waits up to 10 minutes to take effect reads as
 * broken.
 */
export function createControls({ layerState, services, components, config, feed }) {
  void services;
  void config;
  void feed;

  /** Push a row-controls repaint to the Layers panel, if it subscribed. */
  function _notifyRowControls() {
    layerState._rowControlsListener?.();
  }

  const methods = {
    /**
     * Runtime params (DataLayerManager.setLayerParams path). An unknown
     * window is rejected so the panel can never put the layer in a state it
     * cannot fetch.
     * @param {{ window?: string }} [params]
     * @returns {boolean} Whether every supplied param was accepted.
     */
    setParams(params = {}, { origin = 'programmatic' } = {}) {
      void origin;
      if (params.window !== undefined) {
        if (!FIRMS_WINDOWS.includes(params.window)) return false;
        if (params.window !== layerState._window) {
          layerState._window = params.window;
          _notifyRowControls();
          if (layerState._enabled) void components.ingestion.loadHeatmap();
        }
      }
      return true;
    },

    /** @returns {{ window: string }} Current runtime params. */
    getParams() {
      return { window: layerState._window };
    },

    /**
     * Layer-row sub-controls: time-window chips (24H / 7D). Each chip
     * declares the whole new param value, so the panel stays stateless.
     * @returns {{ chips: Array<object> }} Row controls.
     */
    getRowControls() {
      return {
        chips: [
          {
            id: 'window-24h',
            label: t('24H'),
            active: layerState._window === '24h',
            title: t('Show the last 24 hours of active fires'),
            params: { window: '24h' },
          },
          {
            id: 'window-7d',
            label: t('7D'),
            active: layerState._window === '7d',
            title: t('Show the last 7 days of active fires'),
            params: { window: '7d' },
          },
        ],
      };
    },

    /**
     * Install the manager's "row controls changed" callback. A param change
     * pushes a re-render through this; nothing else would repaint the row
     * before the next scheduled refresh.
     * @param {(() => void)|null} listener Callback, or null to detach.
     */
    setRowControlsListener(listener) {
      layerState._rowControlsListener =
        typeof listener === 'function' ? listener : null;
    },
  };

  return { methods };
}
