import { createOsintAmassLayer } from '../../layers/osint-amass/index.js';
import { createOsintAmassSource } from '../../layers/osint-amass/source.js';

export function createApplicationOsintAmass() {
  return createOsintAmassLayer({ source: createOsintAmassSource() });
}
