import maplibregl from 'maplibre-gl';
import { Protocol, PMTiles } from 'pmtiles';
import mlcontour from 'maplibre-contour';

let initialized = false;
let sharedProtocol: Protocol | null = null;
const contourSourcesCache = new Map<string, InstanceType<typeof mlcontour.DemSource>>();

/**
 * Rejestruje protokół pmtiles:// w MapLibre GL JS.
 */
export function initMapProtocols(): void {
  if (initialized) return;

  sharedProtocol = new Protocol();
  maplibregl.addProtocol('pmtiles', sharedProtocol.tile);
  initialized = true;
}

/**
 * Pozwala zarejestrować pre-otwarty obiekt PMTiles (np. z lokalnego pliku OPFS w Etapie 7).
 */
export function registerPMTilesArchive(archive: PMTiles): void {
  if (!sharedProtocol) {
    initMapProtocols();
  }
  sharedProtocol?.add(archive);
}

/**
 * Tworzy i rejestruje źródło wektorowych warstwic (maplibre-contour) dla wskazanego adresu DEM.
 * Cache'owane po URL, dzięki czemu nie dubluje Web Workerów przy przełączaniu stylów.
 */
export function getContourProtocolUrl(demTileUrl: string, maxzoom = 12): string {
  const cacheKey = `${demTileUrl}|${maxzoom}`;
  let demSource = contourSourcesCache.get(cacheKey);

  if (!demSource) {
    demSource = new mlcontour.DemSource({
      url: demTileUrl,
      encoding: 'terrarium',
      maxzoom,
      worker: true,
      cacheSize: 100,
      timeoutMs: 12_000,
    });
    demSource.setupMaplibre(maplibregl);
    contourSourcesCache.set(cacheKey, demSource);
  }

  return demSource.contourProtocolUrl({
    multiplier: 1,
    overzoom: 1,
    thresholds: {
      // [warstwice pomocnicze co X m, warstwice główne z podpisem co Y m]
      11: [100, 500],
      12: [50, 200],
      13: [20, 100],
      14: [10, 50],
      15: [10, 50],
    },
    contourLayer: 'contours',
    elevationKey: 'ele',
    levelKey: 'level',
  });
}
