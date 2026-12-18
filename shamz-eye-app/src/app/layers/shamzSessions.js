import { createShamzSessionsLayer } from '../../layers/shamz-sessions/index.js';
import { createShamzSessionsSource } from '../../layers/shamz-sessions/source.js';
/** Wire SHAMZ market sessions to the application layer list. */
export function createApplicationShamzSessions() {
  return createShamzSessionsLayer({ source: createShamzSessionsSource() });
}
