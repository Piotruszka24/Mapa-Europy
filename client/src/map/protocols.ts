import maplibregl from 'maplibre-gl';
import { Protocol, PMTiles } from 'pmtiles';
import mlcontour from 'maplibre-contour';
import { fetchOfflineResourceBuffer, OFFLINE_PROTOCOL } from './offlineProtocol';

let initialized = false;
let offlineFetchPatched = false;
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
 * Pozwala zarejestrować pre-otwarty obiekt PMTiles.
 */
export function registerPMTilesArchive(archive: PMTiles): void {
  if (!sharedProtocol) {
    initMapProtocols();
  }
  sharedProtocol?.add(archive);
}

/**
 * Przechwytuje wywołania window.fetch() wyłącznie dla schematu offlinepack://,
 * dzięki czemu maplibre-contour (z worker: false) może czytać kafelki DEM z IndexedDB.
 */
function ensureOfflineFetchInterceptor(): void {
  if (offlineFetchPatched || typeof window === 'undefined') return;
  offlineFetchPatched = true;

  const originalFetch = window.fetch.bind(window);
  const prefix = `${OFFLINE_PROTOCOL}://`;

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    if (url.startsWith(prefix)) {
      const buffer = await fetchOfflineResourceBuffer(url, init?.signal ?? undefined);
      if (!buffer) {
        return new Response(null, { status: 404, statusText: 'Not Found' });
      }
      return new Response(buffer, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }

    return originalFetch(input, init);
  };
}

/**
 * Tworzy i rejestruje źródło wektorowych warstwic (maplibre-contour) dla wskazanego adresu DEM.
 * Dla offlinepack:// działa w wątku głównym (worker: false) przez lokalny interceptor fetch().
 */
export function getContourProtocolUrl(demTileUrl: string, maxzoom = 12): string {
  const isOffline = demTileUrl.startsWith(`${OFFLINE_PROTOCOL}://`);
  if (isOffline) {
    ensureOfflineFetchInterceptor();
  }

  const cacheKey = `${demTileUrl}|${maxzoom}`;
  let demSource = contourSourcesCache.get(cacheKey);

  if (!demSource) {
    demSource = new mlcontour.DemSource({
      url: demTileUrl,
      encoding: 'terrarium',
      maxzoom,
      worker: !isOffline,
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
