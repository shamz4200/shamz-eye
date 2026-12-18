/**
 * Static shell metadata for every catalog layer (mobile S1).
 *
 * A lazy layer answers the panel/lifecycle's synchronous reads (`name`,
 * `icon`, `source`, `showInTogglePanel`, `requiresKeyId`, `providerIds`)
 * from this table, so the layer module itself can stay in its own chunk
 * until first enable. The table is generated from the live catalog (see
 * `mobile-s1/dump-descriptors.mjs`) and verified on every suite run by
 * `lazyLayer.test.mjs`, which materializes every layer and asserts the
 * shell fields match the real layer — edit the real layer, not this table,
 * and the test will tell you the table drifted.
 *
 * Two entries depend on construction arguments and are completed by
 * `describeCatalogLayer`: ALPR's source follows its tile source label, and
 * Street Level's providers/source/key follow the supplied providers (or
 * the four default providers when none are supplied).
 *
 * @module app/layerDescriptors
 */

/** Shell fields for every catalog layer, in catalog order. */
export const LAYER_DESCRIPTORS = Object.freeze([
  Object.freeze({
    id: 'bhote-koshi-2026',
    name: 'Bhote Koshi Flood',
    icon: '🌊',
    source: 'Vantor + GeoPera',
    showInTogglePanel: false,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'bhote-koshi-locator',
    name: 'Bhote Koshi Locator',
    icon: '◎',
    source: 'OpenStreetMap + GeoPera',
    showInTogglePanel: false,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'flights',
    name: 'Live Flights',
    icon: '✈️',
    source: 'Flights',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'military',
    name: 'Military Flights',
    icon: '🎖️',
    source: 'Military aircraft',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'local-adsb',
    name: 'Local ADS-B',
    icon: '📡',
    source: 'RTL-SDR · WebUSB',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'earthquakes',
    name: 'Earthquakes',
    icon: '🌋',
    source: 'USGS · EMSC',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'air-quality',
    name: 'Air quality',
    icon: '◍',
    source: 'ECCC MSC GeoMet',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'fire-perimeters',
    name: 'Fire Perimeters',
    icon: '🔥',
    source: 'NIFC WFIGS · EFFIS · CWFIS',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'gnss-integrity',
    name: 'GNSS Integrity',
    icon: '📡',
    source: 'adsb.lol',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'alpr-cameras',
    name: 'ALPR Cameras',
    icon: '📷',
    source: 'OpenStreetMap · community mapped',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'street-level',
    name: 'Street Level',
    icon: '📷',
    source: 'Mapillary · KartaView · Panoramax',
    showInTogglePanel: true,
    requiresKeyId: 'mapillary',
    providerIds: Object.freeze([
      'mapillary',
      'google',
      'kartaview',
      'panoramax',
    ]),
  }),
  Object.freeze({
    id: 'satellites',
    name: 'Satellites',
    icon: '🛰️',
    source: 'CelesTrak',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'rocket-launches',
    name: 'Space Missions (30d)',
    icon: '🚀',
    source: 'Launch Library 2',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'traffic',
    name: 'Street Traffic',
    icon: '🚗',
    source: 'OpenStreetMap / Mapbox',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'cctv',
    name: 'CCTV',
    icon: '📹',
    source: 'CCTV + Street View fallback',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'radio',
    name: 'Radio',
    icon: '◉',
    source: 'Radio Browser',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'transit',
    name: 'Transit',
    icon: '🚌',
    source: 'GTFS-RT',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'bikeshare',
    name: 'Bikeshare',
    icon: '🚲',
    source: 'GBFS',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'directions',
    name: 'Directions',
    icon: '🧭',
    source: 'OSM routing',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'recent-imagery',
    name: 'Recent Imagery',
    icon: '🛰',
    source: 'NASA GIBS · HLS + VIIRS',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'ais-live-vessels',
    name: 'Live AIS Vessels',
    icon: '◭',
    source: 'Vessels',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'military-installations',
    name: 'Mapped Installations',
    icon: '⌖',
    source: 'OpenStreetMap + Wikidata + optional Google Maps Places',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'military-awareness',
    name: 'Global Context',
    icon: '◎',
    source: 'Open-source proximity context',
    showInTogglePanel: false,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'wind',
    name: 'Wind',
    icon: '🌬',
    source: 'GFS / ECMWF IFS · FORECAST',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'weather-radar',
    name: 'Rain radar',
    icon: '◉',
    source: 'NOAA nowCOAST · RainViewer · OBSERVED',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'weather-satellite',
    name: 'Satellite clouds',
    icon: '☁',
    source: 'NOAA nowCOAST · OBSERVED',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'weather-lightning',
    name: 'Lightning density',
    icon: 'ϟ',
    source: 'NOAA nowCOAST · WWLLN · OBSERVED',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'weather-cyclones',
    name: 'Cyclone advisories',
    icon: '◉',
    source: 'NOAA NHC / CPHC · JTWC',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'local-datacenters',
    name: 'Datacenters',
    icon: '▣',
    source: 'Local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'local-dams',
    name: 'Dams',
    icon: '▰',
    source: 'USACE',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'telegeography-submarine-cables',
    name: 'Submarine Cables',
    icon: '≋',
    source: 'TeleGeography',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'local-firms',
    name: 'FIRMS Active Fires',
    icon: '▲',
    source: 'NASA FIRMS · LIVE',
    showInTogglePanel: true,
    requiresKeyId: 'firms',
  }),
  Object.freeze({
    id: 'shamz-markets',
    name: 'SHAMZ Markets',
    icon: '◆',
    source: 'Kraken · LIVE',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'shamz-sessions',
    name: 'SHAMZ Market Sessions',
    icon: '◐',
    source: 'Typical session hours · UTC clock',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-exiftool',
    name: 'OSINT Photo Metadata',
    icon: '◉',
    source: 'exiftool · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-sherlock',
    name: 'OSINT Username Search',
    icon: '◎',
    source: 'Sherlock · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-holehe',
    name: 'OSINT Email Check',
    icon: '◎',
    source: 'Holehe · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-hunter',
    name: 'OSINT Company Emails',
    icon: '◉',
    source: 'Hunter.io · API key',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-framework',
    name: 'OSINT Framework',
    icon: '◎',
    source: 'OSINT Framework · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-webcams',
    name: 'Public Webcams',
    icon: '◉',
    source: 'EarthCam · Windy',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-worldmonitor',
    name: 'World Monitor',
    icon: '◎',
    source: 'World Monitor · link-out',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-maigret',
    name: 'OSINT Username Dossier',
    icon: '◎',
    source: 'Maigret · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-amass',
    name: 'OSINT Subdomain Enumeration',
    icon: '◎',
    source: 'Amass · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-subfinder',
    name: 'Subfinder Subdomain Enumeration',
    icon: '◎',
    source: 'Subfinder · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-theharvester',
    name: 'theHarvester Domain Intelligence',
    icon: '◎',
    source: 'theHarvester · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-voter-records',
    name: 'Voter Records',
    icon: '◎',
    source: 'Voter records · link-out',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-spiderfoot',
    name: 'SpiderFoot Domain Intelligence',
    icon: '◎',
    source: 'SpiderFoot · local',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
  Object.freeze({
    id: 'osint-reverse-image',
    name: 'Reverse Image Search',
    icon: '◎',
    source: 'Google Vision · SauceNAO',
    showInTogglePanel: true,
    requiresKeyId: null,
  }),
]);

const DESCRIPTOR_BY_ID = new Map(
  LAYER_DESCRIPTORS.map((entry) => [entry.id, entry]),
);

/** The one key every switched-on provider shares, or null (mirrors the registry). */
function sharedRequiresKeyId(providers) {
  const on = providers.filter((provider) => provider?.defaultOn !== false);
  const pool = on.length ? on : providers;
  const keys = new Set(pool.map((provider) => provider?.requiresKeyId || null));
  if (keys.size !== 1) return null;
  return [...keys][0];
}

/**
 * Complete a layer's shell descriptor with construction-argument fields.
 * @param {string} id Layer id.
 * @param {object} [options]
 * @param {string} [options.alprSourceLabel] Label of the ALPR tile source.
 * @param {Array<object>} [options.streetLevelProviders] Supplied providers.
 * @returns {object} The descriptor for `createLazyLayer`.
 */
export function describeCatalogLayer(id, options = {}) {
  const base = DESCRIPTOR_BY_ID.get(id);
  if (!base) throw new TypeError(`Unknown catalog layer: ${id}`);
  if (id === 'alpr-cameras')
    return {
      ...base,
      source: options.alprSourceLabel || 'Mapped camera locations',
    };
  if (id === 'street-level') {
    const providers = options.streetLevelProviders;
    if (Array.isArray(providers)) {
      // An explicit list replaces the defaults, even when it is empty.
      if (!providers.length)
        return { ...base, providerIds: [], source: '', requiresKeyId: null };
      return {
        ...base,
        providerIds: providers.map((provider) => provider.id),
        source: providers
          .map((provider) => provider.name ?? provider.id)
          .join(' · '),
        requiresKeyId: sharedRequiresKeyId(providers),
      };
    }
    // No explicit providers: the defaults exist only when a Mapillary
    // source is supplied; without one the layer registers no providers.
    if (options.mapillaryPresent === false)
      return { ...base, providerIds: [], source: '', requiresKeyId: null };
    return { ...base };
  }
  // Live session handles ride on the shell, not the static table: only
  // local ADS-B passes them (its RTL-SDR receiver + decoder feeds are
  // created at catalog build and shared with the Radio panel card — see
  // constructCatalog.js). They are exempt from the lazy proxy's denylist
  // because the descriptor carries the real instances.
  const described = { ...base };
  if (options.receiver !== undefined) described.receiver = options.receiver;
  if (options.feeds !== undefined) described.feeds = options.feeds;
  return described;
}
