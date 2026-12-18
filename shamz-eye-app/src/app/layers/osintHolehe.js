import { createOsintHoleheLayer } from '../../layers/osint-holehe/index.js';
import { createOsintHoleheSource } from '../../layers/osint-holehe/source.js';
/** Wire OSINT email check to the application layer list. */
export function createApplicationOsintHolehe() {
  return createOsintHoleheLayer({ source: createOsintHoleheSource() });
}
