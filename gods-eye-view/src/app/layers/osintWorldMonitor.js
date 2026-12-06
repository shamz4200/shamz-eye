import { createWorldMonitorLayer } from '../../layers/osint-worldmonitor/index.js';
/** Wire the World Monitor link-out panel to the application layer list. */
export function createApplicationOsintWorldMonitor() {
  return createWorldMonitorLayer();
}
