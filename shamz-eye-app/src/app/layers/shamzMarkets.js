import { createShamzMarketsLayer } from '../../layers/shamz-markets/index.js';
import { createShamzMarketsSource } from '../../layers/shamz-markets/source.js';
/** Wire SHAMZ markets to the application layer list. */
export function createApplicationShamzMarkets() {
  return createShamzMarketsLayer({ source: createShamzMarketsSource() });
}
