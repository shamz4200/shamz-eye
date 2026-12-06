import { createOsintSherlockLayer } from '../../layers/osint-sherlock/index.js';
import { createOsintSherlockSource } from '../../layers/osint-sherlock/source.js';
/** Wire OSINT username search to the application layer list. */
export function createApplicationOsintSherlock() {
  return createOsintSherlockLayer({ source: createOsintSherlockSource() });
}
