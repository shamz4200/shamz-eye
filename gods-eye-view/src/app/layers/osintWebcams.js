import { createOsintWebcamsLayer } from '../../layers/osint-webcams/index.js';
import { createOsintWebcamsSource } from '../../layers/osint-webcams/source.js';
/** Wire the public-webcam layer to the application layer list. */
export function createApplicationOsintWebcams() {
  return createOsintWebcamsLayer({ source: createOsintWebcamsSource() });
}
