import { createLocalGeoJsonLayer } from './localGeojsonCore.js';
import { INFRASTRUCTURE_DATA_URLS } from '../sources/infrastructureData.js';

/**
 * Create fresh datacenter and dam layers without starting or loading them.
 * @param {object} services Caller-owned context, overlay and render operations.
 * @returns {object[]} Datacenters then dams, with stable standalone identities.
 */
export function createInfrastructureLayers(services) {
  const datacentersUrl = INFRASTRUCTURE_DATA_URLS['local-datacenters'];
  const damsUrl = INFRASTRUCTURE_DATA_URLS['local-dams'];
  const datacenters = createLocalGeoJsonLayer(
    {
      id: 'local-datacenters',
      url: datacentersUrl,
      name: 'Datacenters',
      color: '#00ffff', // Cyan
      icon: '▣',
      source: 'Local',
      // Bundled OSM extract as shipped with upstream commit 496d024 (fork
      // clone 2026-10-25). The original extraction date was not recorded
      // upstream; this is the bundle date, not a re-extraction. Live
      // Overpass refresh is wired for the viewport but the mirror is
      // currently banned/unavailable from this VM (see STATE.md item 17).
      snapshotDate: '2026-10-25',
      osmDerived: true,
      labels: true,
      labelMax: 700,
      labelGridPx: 138,
    },
    services,
  );

  const dams = createLocalGeoJsonLayer(
    {
      id: 'local-dams',
      url: damsUrl,
      name: 'Dams',
      color: '#0088ff', // Blue
      icon: '▰',
      source: 'USACE',
      // Bundled OSM/OpenInfraMap extract as shipped with upstream commit
      // 496d024 (fork clone 2026-10-25). The original extraction date was
      // not recorded upstream; this is the bundle date, not a re-extraction.
      // Live Overpass refresh is wired for the viewport but the mirror is
      // currently banned/unavailable from this VM (see STATE.md item 17).
      snapshotDate: '2026-10-25',
      osmDerived: true,
      labels: true,
      labelMax: 900,
      labelGridPx: 132,
    },
    services,
  );

  return [datacenters, dams];
}
