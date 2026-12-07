import { createVoterRecordsLayer } from '../../layers/osint-voter-records/index.js';
/** Wire the voter-records link-out panel to the application layer list. */
export function createApplicationOsintVoterRecords() {
  return createVoterRecordsLayer();
}
