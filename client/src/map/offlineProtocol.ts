import maplibregl, { type RequestParameters } from 'maplibre-gl';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import { getOfflinePackBlob } from '../services/offlinePackStore';
import { registerPMTilesArchive } from './protocols';

export const OFFLINE_PROTOCOL = 'offlinepack';
export const OFFLINE_PMTILES_PREFIX = 'offlinepack-';

const EMPTY_FEATURE_COLLECTION = {
  type: 'FeatureCollection' as const,
  features: [],
};

// 1x1 przezroczysty PNG dla brakujących kafelków rastrowych (hillshade) poza zakresem paczki
const TRANSPARENT_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

let transparentPngBytes: Uint8Array | null = null;
let isOfflineProtocolRegistered = false;
const registeredPMTilesKeys = new Set<string>();

function getTransparentPngBuffer(): ArrayBuffer {
  if (!transparentPngBytes) {
    const binary = atob(TRANSPARENT_PNG_BASE64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    transparentPngBytes = bytes;
  }
  // Zwracamy kopię, ponieważ MapLibre transferuje ArrayBuffer do Web Workera
  return transparentPngBytes.slice().buffer;
}

function parseOfflineUrl(url: string): { packId: string; entryPath: string } | null {
  const prefix = `${OFFLINE_PROTOCOL}://`;
  if (!url.startsWith(prefix)) return null;

  const withoutQuery = url.slice(prefix.length).split('?')[0];
  const slashIndex = withoutQuery.indexOf('/');
  if (slashIndex <= 0) return null;

  const packId = decodeURIComponent(withoutQuery.slice(0, slashIndex));
  const entryPath = decodeURIComponent(withoutQuery.slice(slashIndex + 1)).replace(/^\/+/, '');
  if (!packId || !entryPath) return null;

  return { packId, entryPath };
}

export function getOfflineResourceUrl(packId: string, entryPath: string): string {
  const cleanPath = entryPath.replace(/^\/+/, '');
  // Celowo nie kodujemy cleanPath, aby MapLibre mogło podstawić {z}/{x}/{y}
  return `${OFFLINE_PROTOCOL}://${encodeURIComponent(packId)}/${cleanPath}`;
}

export function getOfflinePMTilesKey(packId: string): string {
  return `${OFFLINE_PMTILES_PREFIX}${packId}`;
}

export function getOfflinePMTilesUrl(packId: string): string {
  return `pmtiles://${getOfflinePMTilesKey(packId)}`;
}

export function ensureOfflineProtocol(): void {
  if (isOfflineProtocolRegistered) return;
  isOfflineProtocolRegistered = true;

  maplibregl.addProtocol(
    OFFLINE_PROTOCOL,
    async (params: RequestParameters, abortController: AbortController) => {
      if (abortController.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const parsed = parseOfflineUrl(params.url);
      if (!parsed) {
        throw new Error(`Nieprawidłowy adres zasobu offline: ${params.url}`);
      }

      const { packId, entryPath } = parsed;
      const lower = entryPath.toLowerCase();
      const isJson =
        params.type === 'json' ||
        params.type === 'string' ||
        lower.endsWith('.geojson') ||
        lower.endsWith('.json');

      const blob = await getOfflinePackBlob(packId, entryPath);

      if (abortController.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      if (isJson) {
        if (!blob) {
          return {
            data:
              params.type === 'string'
                ? JSON.stringify(EMPTY_FEATURE_COLLECTION)
                : EMPTY_FEATURE_COLLECTION,
          };
        }

        const text = await blob.text();
        return {
          data: params.type === 'string' ? text : JSON.parse(text),
        };
      }

      if (!blob) {
        // Dla DEM nie zwracamy czarnego/pustego PNG (dałoby to sztuczny uskok wysokości na krawędzi)
        if (lower.startsWith('tiles/dem/')) {
          throw new Error(`Brak kafelka DEM w paczce offline: ${entryPath}`);
        }
        return { data: getTransparentPngBuffer() };
      }

      const data = await blob.arrayBuffer();
      if (abortController.signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      return { data };
    }
  );
}

export class IndexedDbPMTilesSource implements Source {
  private readonly packId: string;
  private readonly entryPath: string;
  private blobPromise: Promise<Blob> | null = null;

  constructor(packId: string, entryPath = 'basemap.pmtiles') {
    this.packId = packId;
    this.entryPath = entryPath;
  }

  getKey(): string {
    return getOfflinePMTilesKey(this.packId);
  }

  private getBlob(): Promise<Blob> {
    if (!this.blobPromise) {
      this.blobPromise = getOfflinePackBlob(this.packId, this.entryPath).then((blob) => {
        if (!blob) {
          this.blobPromise = null;
          throw new Error(`Brak pliku ${this.entryPath} w paczce offline (${this.packId}).`);
        }
        return blob;
      });
    }
    return this.blobPromise;
  }

  async getBytes(offset: number, length: number, signal?: AbortSignal): Promise<RangeResponse> {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const blob = await this.getBlob();
    const end = Math.min(blob.size, offset + length);
    const data = await blob.slice(offset, end).arrayBuffer();

    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    return {
      data,
      etag: `${this.packId}:${blob.size}`,
    };
  }
}

export function registerOfflinePMTiles(packId: string, entryPath = 'basemap.pmtiles'): string {
  const key = getOfflinePMTilesKey(packId);
  if (!registeredPMTilesKeys.has(key)) {
    const source = new IndexedDbPMTilesSource(packId, entryPath);
    registerPMTilesArchive(new PMTiles(source));
    registeredPMTilesKeys.add(key);
  }
  return getOfflinePMTilesUrl(packId);
}
