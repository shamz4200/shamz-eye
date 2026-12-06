import { createOsintSubfinderLayer } from '../../layers/osint-subfinder/index.js';
import { createOsintSubfinderSource } from '../../layers/osint-subfinder/source.js';

export function createApplicationOsintSubfinder() {
  return createOsintSubfinderLayer({ source: createOsintSubfinderSource() });
}
