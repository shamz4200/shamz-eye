import { createOsintExiftoolLayer } from '../../layers/osint-exiftool/index.js';
import { createOsintExiftoolSource } from '../../layers/osint-exiftool/source.js';
/** Wire OSINT photo metadata to the application layer list. */
export function createApplicationOsintExiftool() {
  return createOsintExiftoolLayer({ source: createOsintExiftoolSource() });
}
