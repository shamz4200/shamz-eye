import { createOsintTheharvesterLayer } from '../../layers/osint-theharvester/index.js';
import { createOsintTheharvesterSource } from '../../layers/osint-theharvester/source.js';

export function createApplicationOsintTheharvester() {
  return createOsintTheharvesterLayer({ source: createOsintTheharvesterSource() });
}
