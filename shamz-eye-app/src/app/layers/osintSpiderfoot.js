import { createOsintSpiderfootLayer } from '../../layers/osint-spiderfoot/index.js';
import { createOsintSpiderfootSource } from '../../layers/osint-spiderfoot/source.js';

export function createApplicationOsintSpiderfoot() {
  return createOsintSpiderfootLayer({ source: createOsintSpiderfootSource() });
}
