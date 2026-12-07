import { resolveCatalogSources } from './sourceComposition.js';
import { createWeatherClock } from '../layers/weather/clock.js';
import { createLayerCatalog } from './catalog.js';
import { LAYER_STATE_REGISTRY } from '../data/layerState.js';
import { createMilitaryRegistry } from '../layers/aircraft/classification.js';
import { createLazyLayer } from './lazyLayer.js';
import { describeCatalogLayer } from './layerDescriptors.js';
import { localGeoJsonServices } from './localGeojsonServices.js';
import { SdrController } from '../sdr/controller.js';
import { createLocalReceiverFeeds } from '../layers/localAdsb/feeds.js';

/**
 * Hardware-local layers are registered like any other but never enter share
 * links or stored layer state: another browser cannot have this receiver.
 */
export const LOCAL_ONLY_LAYER_METADATA = Object.freeze([
  Object.freeze({ id: 'local-adsb', disposition: 'local-only' }),
]);

/** Serialization metadata for every layer the application catalog constructs. */
export const APPLICATION_LAYER_METADATA = Object.freeze([
  ...LAYER_STATE_REGISTRY,
  ...LOCAL_ONLY_LAYER_METADATA,
]);

/** Construct the current catalog without choosing any source provider.
 * Scene engines remain page-owned; layers and classification have this app's lifetime.
 * The manager owns layer destruction, while abort releases classification even if startup fails.
 *
 * Mobile S1: the catalog holds lazy shells, not layer instances. Each layer
 * module is dynamically imported on first enable (see `./lazyLayer.js`), so
 * first paint ships the shell + globe only. The shells carry the static
 * presentation fields the panel reads at startup; construction itself must
 * not acquire (no factory runs, no source is touched) — a failed chunk load
 * surfaces as a failed enable through the normal lifecycle lane.
 */
export function createApplicationCatalog({
  surface,
  sources,
  signal,
  metadata = APPLICATION_LAYER_METADATA,
  vesselOptions,
  resolveAsset,
  nepalBoundaryResolver,
  streetLevelProviders,
}) {
  if (!signal?.addEventListener)
    throw new TypeError('An application lifetime signal is required');
  signal.throwIfAborted();
  if (!surface?.groundFloor || !surface?.terrain)
    throw new TypeError('Application surface services are required');

  const sourceComposition = resolveCatalogSources(sources);
  sources = sourceComposition.sources;
  const militaryRegistry = createMilitaryRegistry();
  const weatherClock = createWeatherClock();
  // The Radio panel card drives the same RTL-SDR session the Local ADS-B
  // layer draws from, and the card is constructed at startup — before any
  // layer loads. The sessions are created here, not in the lazy factory:
  // construction opens no device and makes no request (the SDR starts only
  // from an explicit Connect; feeds poll only while the layer is enabled),
  // so creating them costs no acquisition. The same instances go into the
  // factory AND onto the shell, so the panel and the layer share one
  // session with a stable identity before and after the chunk loads.
  const localAdsbReceiver = new SdrController();
  const localAdsbFeeds = createLocalReceiverFeeds();
  const dispose = () => {
    signal.removeEventListener('abort', dispose);
    militaryRegistry.dispose();
    weatherClock.destroy();
  };
  signal.addEventListener('abort', dispose, { once: true });
  try {
    if (sourceComposition.isConfigured('military'))
      militaryRegistry.configureSource(sources.military, { signal });

    // One dynamic import per layer module; shared modules (weather x3,
    // infrastructure x2) share one chunk. Cross-layer arguments are the
    // lazy shells themselves: awareness, launches and local ADS-B only touch
    // the sibling layer when they run, by which time it has loaded (or
    // answers the shell's unloaded defaults).
    const lazy = (id, load, options) =>
      createLazyLayer(describeCatalogLayer(id, options), load);
    const flights = lazy('flights', async () => {
      const { createApplicationFlights } = await import('./layers/flights.js');
      return createApplicationFlights({
        surface,
        source: sources.flights,
        militaryRegistry,
        resolveAsset,
      });
    });
    const military = lazy('military', async () => {
      const { createApplicationMilitary } =
        await import('./layers/militaryFlights.js');
      return createApplicationMilitary({
        surface,
        source: sources.military,
        militaryRegistry,
        resolveAsset,
      });
    });
    const vessels = lazy('ais-live-vessels', async () => {
      const { createApplicationVessels } =
        await import('./layers/aisLiveVessels.js');
      return createApplicationVessels({
        source: sources.vessels,
        options: vesselOptions,
      });
    });
    const installations = lazy('military-installations', async () => {
      const { createApplicationInstallations } =
        await import('./layers/militaryInstallations.js');
      return createApplicationInstallations({
        surface,
        source: sources.installations,
      });
    });
    const satellites = lazy('satellites', async () => {
      const { createApplicationSatellites } =
        await import('./layers/satellites.js');
      return createApplicationSatellites({ source: sources.satellites });
    });
    let infrastructureLayersPromise = null;
    const loadInfrastructureLayers = () =>
      (infrastructureLayersPromise ??= (async () => {
        const { createInfrastructureLayers } =
          await import('../data/infrastructure.js');
        return createInfrastructureLayers(localGeoJsonServices);
      })());
    const infrastructureLayer = (id) =>
      lazy(id, async () =>
        (await loadInfrastructureLayers()).find((layer) => layer.id === id),
      );
    const weatherLayer = (id) =>
      lazy(id, async () => {
        const { createWeatherLayer } =
          await import('../layers/weather/index.js');
        return createWeatherLayer({
          feed: sources.weather,
          id,
          clock: weatherClock,
        });
      });

    const catalog = createLayerCatalog(
      [
        lazy('bhote-koshi-2026', async () => {
          const { createBhoteKoshiEventLayer } =
            await import('../data/bhoteKoshiEvent.js');
          return createBhoteKoshiEventLayer();
        }),
        lazy('bhote-koshi-locator', async () => {
          const { createBhoteKoshiLocatorLayer } =
            await import('../data/bhoteKoshiLocator.js');
          return createBhoteKoshiLocatorLayer({
            boundaryResolver: nepalBoundaryResolver,
          });
        }),
        flights,
        military,
        lazy(
          'local-adsb',
          async () => {
            const { createApplicationLocalAdsb } =
              await import('./layers/localAdsb.js');
            return createApplicationLocalAdsb({
              receiver: localAdsbReceiver,
              feeds: localAdsbFeeds,
              surface,
              enrichment: sources.flights,
              displayParams: () => flights.getParams(),
              ...(resolveAsset ? { resolveAsset } : {}),
            });
          },
          { receiver: localAdsbReceiver, feeds: localAdsbFeeds },
        ),
        lazy('earthquakes', async () => {
          const { createApplicationEarthquakes } =
            await import('./layers/earthquakes.js');
          return createApplicationEarthquakes({ source: sources.earthquakes });
        }),
        lazy('air-quality', async () => {
          const { createApplicationAirQuality } =
            await import('./layers/airQuality.js');
          return createApplicationAirQuality({
            source: sources['air-quality'],
          });
        }),
        lazy('fire-perimeters', async () => {
          const { createApplicationFirePerimeters } =
            await import('./layers/perimeters.js');
          return createApplicationFirePerimeters({
            source: sources['fire-perimeters'],
          });
        }),
        lazy('gnss-integrity', async () => {
          const { createApplicationGnssIntegrity } =
            await import('./layers/gnss.js');
          return createApplicationGnssIntegrity({
            source: sources['gnss-integrity'],
          });
        }),
        lazy(
          'alpr-cameras',
          async () => {
            const { createApplicationAlpr } =
              await import('./layers/alprCameras.js');
            return createApplicationAlpr({ surface, source: sources.alpr });
          },
          { alprSourceLabel: sources.alpr?.label },
        ),
        lazy(
          'street-level',
          async () => {
            const { createApplicationStreetLevel } =
              await import('./layers/streetLevel.js');
            return createApplicationStreetLevel({
              surface,
              sources: { mapillary: sources.mapillary },
              providers: streetLevelProviders,
            });
          },
          { streetLevelProviders, mapillaryPresent: sources.mapillary != null },
        ),
        satellites,
        lazy('rocket-launches', async () => {
          const { createApplicationLaunches } =
            await import('./layers/rocketLaunches.js');
          return createApplicationLaunches({
            source: sources.launches,
            satellites,
          });
        }),
        lazy('traffic', async () => {
          const { createApplicationTraffic } =
            await import('./layers/traffic.js');
          return createApplicationTraffic({
            source: sources.traffic,
            surface,
          });
        }),
        lazy('cctv', async () => {
          const { createApplicationCctv } = await import('./layers/cctv.js');
          return createApplicationCctv({ surface, source: sources.cctv });
        }),
        lazy('radio', async () => {
          const { createApplicationRadio } = await import('./layers/radio.js');
          return createApplicationRadio({ surface, source: sources.radio });
        }),
        lazy('transit', async () => {
          const { createApplicationTransit } =
            await import('./layers/transit.js');
          return createApplicationTransit({
            surface,
            source: sources.transit,
          });
        }),
        lazy('bikeshare', async () => {
          const { createApplicationBikeshare } =
            await import('./layers/bikeshare.js');
          return createApplicationBikeshare({ source: sources.bikeshare });
        }),
        lazy('directions', async () => {
          const { createApplicationDirections } =
            await import('./layers/directions.js');
          return createApplicationDirections({ source: sources.directions });
        }),
        lazy('recent-imagery', async () => {
          const { createApplicationRecentImagery } =
            await import('./layers/recentImagery.js');
          return createApplicationRecentImagery({
            source: sources['recent-imagery'],
          });
        }),
        vessels,
        installations,
        lazy('military-awareness', async () => {
          const { createApplicationAwareness } =
            await import('./layers/militaryAwareness.js');
          return createApplicationAwareness({
            flights,
            military,
            vessels,
            installations,
          });
        }),
        lazy('wind', async () => {
          const { createWindLayer } = await import('../layers/wind/index.js');
          return createWindLayer({ feed: sources.wind, clock: weatherClock });
        }),
        weatherLayer('weather-radar'),
        weatherLayer('weather-satellite'),
        weatherLayer('weather-lightning'),
        lazy('weather-cyclones', async () => {
          const { createCyclonesLayer } =
            await import('../layers/cyclones/index.js');
          return createCyclonesLayer({ feed: sources.cyclones });
        }),
        infrastructureLayer('local-datacenters'),
        infrastructureLayer('local-dams'),
        lazy('telegeography-submarine-cables', async () => {
          const { createApplicationCables } =
            await import('./layers/submarineCables.js');
          return createApplicationCables({ source: sources.cables });
        }),
        lazy('local-firms', async () => {
          const { createApplicationFirms } = await import('./layers/firms.js');
          return createApplicationFirms({
            surface,
            id: 'local-firms',
            name: 'FIRMS Active Fires',
            icon: '▲',
            source: 'NASA FIRMS · LIVE',
            feed: sources.firms,
          });
        }),
        lazy('shamz-markets', async () => {
          const { createApplicationShamzMarkets } =
            await import('./layers/shamzMarkets.js');
          return createApplicationShamzMarkets();
        }),
        lazy('shamz-sessions', async () => {
          const { createApplicationShamzSessions } =
            await import('./layers/shamzSessions.js');
          return createApplicationShamzSessions();
        }),
        lazy('osint-exiftool', async () => {
          const { createApplicationOsintExiftool } =
            await import('./layers/osintExiftool.js');
          return createApplicationOsintExiftool();
        }),
        lazy('osint-sherlock', async () => {
          const { createApplicationOsintSherlock } =
            await import('./layers/osintSherlock.js');
          return createApplicationOsintSherlock();
        }),
        lazy('osint-holehe', async () => {
          const { createApplicationOsintHolehe } =
            await import('./layers/osintHolehe.js');
          return createApplicationOsintHolehe();
        }),
        lazy('osint-hunter', async () => {
          const { createApplicationOsintHunter } =
            await import('./layers/osintHunter.js');
          return createApplicationOsintHunter();
        }),
        lazy('osint-framework', async () => {
          const { createApplicationOsintFramework } =
            await import('./layers/osintFramework.js');
          return createApplicationOsintFramework();
        }),
        lazy('osint-webcams', async () => {
          const { createApplicationOsintWebcams } =
            await import('./layers/osintWebcams.js');
          return createApplicationOsintWebcams();
        }),
        lazy('osint-worldmonitor', async () => {
          const { createApplicationOsintWorldMonitor } =
            await import('./layers/osintWorldMonitor.js');
          return createApplicationOsintWorldMonitor();
        }),
        lazy('osint-maigret', async () => {
          const { createApplicationOsintMaigret } =
            await import('./layers/osintMaigret.js');
          return createApplicationOsintMaigret();
        }),
        lazy('osint-amass', async () => {
          const { createApplicationOsintAmass } =
            await import('./layers/osintAmass.js');
          return createApplicationOsintAmass();
        }),
        lazy('osint-subfinder', async () => {
          const { createApplicationOsintSubfinder } =
            await import('./layers/osintSubfinder.js');
          return createApplicationOsintSubfinder();
        }),
        lazy('osint-theharvester', async () => {
          const { createApplicationOsintTheharvester } =
            await import('./layers/osintTheharvester.js');
          return createApplicationOsintTheharvester();
        }),
        lazy('osint-voter-records', async () => {
          const { createApplicationOsintVoterRecords } =
            await import('./layers/osintVoterRecords.js');
          return createApplicationOsintVoterRecords();
        }),
        lazy('osint-spiderfoot', async () => {
          const { createApplicationOsintSpiderfoot } =
            await import('./layers/osintSpiderfoot.js');
          return createApplicationOsintSpiderfoot();
        }),
        lazy('osint-reverse-image', async () => {
          const { createApplicationOsintReverseImage } =
            await import('./layers/osintReverseImage.js');
          return createApplicationOsintReverseImage();
        }),
      ],
      metadata,
    );
    return Object.freeze({
      ...catalog,
      getSourceAvailability: sourceComposition.createAvailabilityLookup(
        catalog.layers,
      ),
      militaryRegistry,
      surface,
      weatherClock,
    });
  } catch (error) {
    dispose();
    throw error;
  }
}
