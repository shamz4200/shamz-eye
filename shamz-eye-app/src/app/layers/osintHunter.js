import { createOsintHunterLayer } from '../../layers/osint-hunter/index.js';
import { createOsintHunterSource } from '../../layers/osint-hunter/source.js';
/** Wire OSINT company emails to the application layer list. */
export function createApplicationOsintHunter() {
  return createOsintHunterLayer({ source: createOsintHunterSource() });
}
