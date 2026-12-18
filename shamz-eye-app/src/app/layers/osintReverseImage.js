import { createOsintReverseImageLayer } from '../../layers/osint-reverse-image/index.js';
import { createOsintReverseImageSource } from '../../layers/osint-reverse-image/source.js';

export function createApplicationOsintReverseImage() {
  return createOsintReverseImageLayer({ source: createOsintReverseImageSource() });
}
