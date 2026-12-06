import { createOsintFrameworkLayer } from '../../layers/osint-framework/index.js';
import { createOsintFrameworkSource } from '../../layers/osint-framework/source.js';
/** Wire the OSINT Framework index to the application layer list. */
export function createApplicationOsintFramework() {
  return createOsintFrameworkLayer({ source: createOsintFrameworkSource() });
}
