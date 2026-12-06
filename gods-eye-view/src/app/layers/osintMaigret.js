import { createOsintMaigretLayer } from '../../layers/osint-maigret/index.js';
import { createOsintMaigretSource } from '../../layers/osint-maigret/source.js';
/** Wire OSINT username dossier search to the application layer list. */
export function createApplicationOsintMaigret() {
  return createOsintMaigretLayer({ source: createOsintMaigretSource() });
}
