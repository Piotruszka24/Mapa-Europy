import maplibregl, { type RequestParameters } from 'maplibre-gl';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import {
  bboxesIntersect,
  getOfflinePackBlob,
  sortPacksByPriority,
  tileToBbox,
  type OfflinePackMeta,
} from '../services/offlinePackStore';
import { registerPMTilesArchive } from './protocols';

export const OFFLINE_PROTOCOL = 'offlinepack';
export const OFFLINE_VECTOR_PROTOCOL = 'offlinevector';
export const HYBRID_TRAILS_PROTOCOL = 'hybridtrails';
export const OFFLINE_MERGED_PACK_ID = 'merged';
export const OFFLINE_PMTILES_PREFIX = 'offlinepack-';

const ONLINE_TERRARIUM_DEM_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const ONLINE_WAYMARKED_TRAILS_URL = 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png';

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

// 1x1 przezroczysty PNG dla brakujących kafelków rastrowych (hillshade / trails)
const TRANSPARENT_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

let transparentPngBytes: Uint8Array | null = null;
let isOfflineProtocolRegistered = false;
let isOfflineVectorProtocolRegistered = false;
let isHybridTrailsProtocolRegistered = false;

let activeOfflinePacks: OfflinePackMeta[] = [];
const pmTilesCache = new Map<string, PMTiles>();
const registeredPMTilesKeys = new Set<string>();

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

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

function parseOfflineUrl(
  url: string
): { packId: string; entryPath: string; allowOnlineFallback: boolean } | null {
  const prefix = `${OFFLINE_PROTOCOL}://`;
  if (!url.startsWith(prefix)) return null;

  const rest = url.slice(prefix.length);
  const qIndex = rest.indexOf('?');
  const withoutQuery = qIndex >= 0 ? rest.slice(0, qIndex) : rest;
  const query = qIndex >= 0 ? rest.slice(qIndex + 1) : '';
  const allowOnlineFallback = query.split('&').includes('fallback=online');

  const slashIndex = withoutQuery.indexOf('/');
  if (slashIndex <= 0) return null;

  const packId = decodeURIComponent(withoutQuery.slice(0, slashIndex));
  const entryPath = decodeURIComponent(withoutQuery.slice(slashIndex + 1)).replace(/^\/+/, '');
  if (!packId || !entryPath) return null;

  return { packId, entryPath, allowOnlineFallback };
}

function parseVectorTileUrl(url: string): { z: number; x: number; y: number } | null {
  const match = url.match(/^offlinevector:\/\/(\d+)\/(\d+)\/(\d+)(?:\?.*)?$/i);
  if (!match) return null;
  return {
    z: Number(match[1]),
    x: Number(match[2]),
    y: Number(match[3]),
  };
}

function parseHybridTrailsUrl(url: string): { z: number; x: number; y: number } | null {
  const match = url.match(/^hybridtrails:\/\/(\d+)\/(\d+)\/(\d+)(?:\?.*)?$/i);
  if (!match) return null;
  return {
    z: Number(match[1]),
    x: Number(match[2]),
    y: Number(match[3]),
  };
}

function lngToTileX(lng: number, z: number): number {
  return ((lng + 180) / 360) * 2 ** z;
}

function latToTileY(lat: number, z: number): number {
  const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
  const rad = (clamped * Math.PI) / 180;
  return ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * 2 ** z;
}

async function clipRasterTileOutsideBboxes(
  blob: Blob,
  z: number,
  x: number,
  y: number,
  bboxes: Array<[number, number, number, number]>
): Promise<ArrayBuffer> {
  const bitmap = await createImageBitmap(blob);
  try {
    const width = bitmap.width || 256;
    const height = bitmap.height || 256;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return await blob.arrayBuffer();

    ctx.drawImage(bitmap, 0, 0, width, height);

    for (const [pw, ps, pe, pn] of bboxes) {
      const px0 = Math.max(0, Math.floor((lngToTileX(pw, z) - x) * width));
      const px1 = Math.min(width, Math.ceil((lngToTileX(pe, z) - x) * width));
      const py0 = Math.max(0, Math.floor((latToTileY(pn, z) - y) * height));
      const py1 = Math.min(height, Math.ceil((latToTileY(ps, z) - y) * height));
      if (px1 > px0 && py1 > py0) {
        ctx.clearRect(px0, py0, px1 - px0, py1 - py0);
      }
    }

    const outBlob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    return outBlob ? await outBlob.arrayBuffer() : await blob.arrayBuffer();
  } finally {
    bitmap.close();
  }
}

export function getOfflineResourceUrl(
  packId: string,
  entryPath: string,
  versionKey?: string,
  options?: { allowOnlineFallback?: boolean }
): string {
  const cleanPath = entryPath.replace(/^\/+/, '');
  const params: string[] = [];
  if (versionKey) params.push(`v=${encodeURIComponent(versionKey)}`);
  if (options?.allowOnlineFallback) params.push('fallback=online');
  const suffix = params.length > 0 ? `?${params.join('&')}` : '';
  // Celowo nie kodujemy cleanPath, aby MapLibre mogło podstawić {z}/{x}/{y}
  return `${OFFLINE_PROTOCOL}://${encodeURIComponent(packId)}/${cleanPath}${suffix}`;
}

export function getOfflineMergedVectorTileUrl(versionKey?: string): string {
  const suffix = versionKey ? `?v=${encodeURIComponent(versionKey)}` : '';
  return `${OFFLINE_VECTOR_PROTOCOL}://{z}/{x}/{y}${suffix}`;
}

export function getHybridTrailsTileUrl(versionKey?: string): string {
  const suffix = versionKey ? `?v=${encodeURIComponent(versionKey)}` : '';
  return `${HYBRID_TRAILS_PROTOCOL}://{z}/{x}/{y}${suffix}`;
}

export function getOfflinePMTilesKey(packId: string): string {
  return `${OFFLINE_PMTILES_PREFIX}${packId}`;
}

export function getOfflinePMTilesUrl(packId: string): string {
  return `pmtiles://${getOfflinePMTilesKey(packId)}`;
}

/**
 * Aktualizuje posortowaną listę aktywnych paczek (mniejsze bbox ma wyższy priorytet)
 * i usuwa z cache instancje PMTiles dla wyłączonych lub usuniętych paczek.
 */
export function setActiveOfflinePacks(packs: OfflinePackMeta[]): void {
  activeOfflinePacks = sortPacksByPriority(packs);
  const activeIds = new Set(activeOfflinePacks.map((pack) => pack.id));
  for (const cachedId of pmTilesCache.keys()) {
    if (!activeIds.has(cachedId)) {
      pmTilesCache.delete(cachedId);
    }
  }
}

export function getActiveOfflinePacksSnapshot(): OfflinePackMeta[] {
  return activeOfflinePacks;
}

function getPMTilesForPack(pack: OfflinePackMeta): PMTiles | null {
  const basemapEntry = pack.manifest.layers.basemap;
  if (!basemapEntry) return null;

  let archive = pmTilesCache.get(pack.id);
  if (!archive) {
    archive = new PMTiles(new IndexedDbPMTilesSource(pack.id, basemapEntry));
    pmTilesCache.set(pack.id, archive);
  }
  return archive;
}

function findGeojsonEntryInPack(pack: OfflinePackMeta, requestedBaseName: string): string | null {
  const entries = pack.manifest.layers.geojson;
  const exact = entries.find((entry) =>
    entry.replace(/\\/g, '/').toLowerCase().endsWith(requestedBaseName)
  );
  if (exact) return exact;

  if (requestedBaseName === 'topo-pois.geojson') {
    const fallback = entries.find((entry) => {
      const lower = entry.replace(/\\/g, '/').toLowerCase();
      return lower === 'pois.geojson' || lower.endsWith('/pois.geojson');
    });
    if (fallback) return fallback;
  }

  return null;
}

function roundCoord(value: number): string {
  return value.toFixed(5);
}

function getCoordinateSignature(geometry: GeoJSON.Geometry): string {
  switch (geometry.type) {
    case 'Point': {
      const [lng, lat] = geometry.coordinates;
      return `${roundCoord(lng)},${roundCoord(lat)}`;
    }
    case 'LineString': {
      const coords = geometry.coordinates;
      if (coords.length === 0) return 'empty';
      const first = coords[0];
      const mid = coords[Math.floor(coords.length / 2)];
      const last = coords[coords.length - 1];
      return `${coords.length}:${roundCoord(first[0])},${roundCoord(first[1])}|${roundCoord(
        mid[0]
      )},${roundCoord(mid[1])}|${roundCoord(last[0])},${roundCoord(last[1])}`;
    }
    case 'MultiLineString': {
      const firstLine = geometry.coordinates[0];
      if (!firstLine || firstLine.length === 0) return `${geometry.coordinates.length}:empty`;
      const first = firstLine[0];
      const lastLine = geometry.coordinates[geometry.coordinates.length - 1];
      const last = lastLine?.[lastLine.length - 1] ?? first;
      return `${geometry.coordinates.length}:${roundCoord(first[0])},${roundCoord(
        first[1]
      )}|${roundCoord(last[0])},${roundCoord(last[1])}`;
    }
    case 'Polygon': {
      const ring = geometry.coordinates[0];
      if (!ring || ring.length === 0) return 'empty';
      const first = ring[0];
      const mid = ring[Math.floor(ring.length / 2)];
      return `${ring.length}:${roundCoord(first[0])},${roundCoord(first[1])}|${roundCoord(
        mid[0]
      )},${roundCoord(mid[1])}`;
    }
    case 'MultiPolygon': {
      const ring = geometry.coordinates[0]?.[0];
      if (!ring || ring.length === 0) return `${geometry.coordinates.length}:empty`;
      const first = ring[0];
      return `${geometry.coordinates.length}:${ring.length}:${roundCoord(first[0])},${roundCoord(
        first[1]
      )}`;
    }
    default:
      return geometry.type;
  }
}

function getFeatureDedupKey(feature: GeoJSON.Feature): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const geomType = feature.geometry?.type ?? 'none';

  if (feature.id !== undefined && feature.id !== null && String(feature.id).trim() !== '') {
    return `fid:${geomType}:${String(feature.id).trim()}`;
  }
  if (props.id !== undefined && props.id !== null && String(props.id).trim() !== '') {
    return `pid:${geomType}:${String(props.id).trim()}`;
  }
  if (props.osm_id !== undefined && props.osm_id !== null && String(props.osm_id).trim() !== '') {
    const osmType = typeof props.osm_type === 'string' ? props.osm_type : '';
    return `osm:${geomType}:${osmType}:${String(props.osm_id).trim()}`;
  }

  const kind = String(props.kind ?? '').trim().toLowerCase();
  const colorKey = String(props.colorKey ?? '').trim().toLowerCase();
  const name = String(props['name:pl'] ?? props.name ?? '').trim().toLowerCase();
  const coordSig = feature.geometry ? getCoordinateSignature(feature.geometry) : 'none';
  return `geo:${geomType}:${kind}:${colorKey}:${name}:${coordSig}`;
}

async function readMergedGeojson(
  entryPath: string,
  signal: AbortSignal
): Promise<GeoJSON.FeatureCollection> {
  const packsSnapshot = activeOfflinePacks;
  const requestedBaseName = entryPath.toLowerCase().split('/').pop() ?? entryPath.toLowerCase();

  const seenKeys = new Set<string>();
  const mergedFeatures: GeoJSON.Feature[] = [];

  for (const pack of packsSnapshot) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const matchedPath = findGeojsonEntryInPack(pack, requestedBaseName);
    if (!matchedPath) continue;

    const blob = await getOfflinePackBlob(pack.id, matchedPath);
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (!blob) continue;

    try {
      const text = await blob.text();
      const parsed = JSON.parse(text) as Partial<GeoJSON.FeatureCollection>;
      if (!parsed || !Array.isArray(parsed.features)) continue;

      for (const feature of parsed.features) {
        if (!feature || feature.type !== 'Feature' || !feature.geometry) continue;
        const key = getFeatureDedupKey(feature);
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        mergedFeatures.push(feature);
      }
    } catch {
      // Pomiń uszkodzony GeoJSON w pojedynczej paczce, aby pozostałe działały
    }
  }

  return {
    type: 'FeatureCollection',
    features: mergedFeatures,
  };
}

async function readMergedBinary(
  entryPath: string,
  signal: AbortSignal,
  allowOnlineFallback = false
): Promise<ArrayBuffer> {
  const packsSnapshot = activeOfflinePacks;
  const tileMatch = entryPath.match(/^tiles\/(dem|hillshade)\/(\d+)\/(\d+)\/(\d+)\.[a-z0-9]+$/i);

  if (tileMatch) {
    const layerType = tileMatch[1].toLowerCase() as 'dem' | 'hillshade';
    const z = Number(tileMatch[2]);
    const x = Number(tileMatch[3]);
    const y = Number(tileMatch[4]);
    const tileBbox = tileToBbox(z, x, y);

    for (const pack of packsSnapshot) {
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      const layerMeta =
        layerType === 'dem' ? pack.manifest.layers.demTiles : pack.manifest.layers.hillshadeTiles;
      if (!layerMeta) continue;
      if (z < layerMeta.minZoom || z > layerMeta.maxZoom) continue;
      if (!bboxesIntersect(tileBbox, pack.manifest.bbox)) continue;

      const template =
        layerMeta.pathTemplate ||
        (layerType === 'dem' ? 'tiles/dem/{z}/{x}/{y}.png' : 'tiles/hillshade/{z}/{x}/{y}.png');
      const resolvedPath = template
        .replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(y));

      const blob = await getOfflinePackBlob(pack.id, resolvedPath);
      if (signal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (blob) {
        return await blob.arrayBuffer();
      }
    }

    // Dla DEM nie zwracamy pustego/czarnego PNG; w trybie hybrydowym doczytujemy z AWS Terrarium
    if (layerType === 'dem') {
      if (allowOnlineFallback && (typeof navigator === 'undefined' || navigator.onLine)) {
        const onlineUrl = ONLINE_TERRARIUM_DEM_URL.replace('{z}', String(z))
          .replace('{x}', String(x))
          .replace('{y}', String(y));
        const res = await fetch(onlineUrl, { signal });
        if (res.ok) {
          return await res.arrayBuffer();
        }
      }
      throw new Error(`Brak kafelka DEM w aktywnych paczkach offline: ${entryPath}`);
    }
    return getTransparentPngBuffer();
  }

  const genericTileMatch = entryPath.match(/\/(\d+)\/(\d+)\/(\d+)\.[a-z0-9]+$/i);
  const genericBbox = genericTileMatch
    ? tileToBbox(
        Number(genericTileMatch[1]),
        Number(genericTileMatch[2]),
        Number(genericTileMatch[3])
      )
    : null;

  for (const pack of packsSnapshot) {
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (genericBbox && !bboxesIntersect(genericBbox, pack.manifest.bbox)) continue;

    const blob = await getOfflinePackBlob(pack.id, entryPath);
    if (signal.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (blob) {
      return await blob.arrayBuffer();
    }
  }

  if (entryPath.toLowerCase().startsWith('tiles/dem/')) {
    throw new Error(`Brak kafelka DEM w aktywnych paczkach offline: ${entryPath}`);
  }
  return getTransparentPngBuffer();
}

export function ensureOfflineProtocol(): void {
  if (!isOfflineProtocolRegistered) {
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

        const { packId, entryPath, allowOnlineFallback } = parsed;
        const lower = entryPath.toLowerCase();
        const isJson =
          params.type === 'json' ||
          params.type === 'string' ||
          lower.endsWith('.geojson') ||
          lower.endsWith('.json');

        // Tryb połączony dla wielu aktywnych paczek naraz
        if (packId === OFFLINE_MERGED_PACK_ID) {
          if (isJson) {
            const merged = await readMergedGeojson(entryPath, abortController.signal);
            return {
              data: params.type === 'string' ? JSON.stringify(merged) : merged,
            };
          }

          const data = await readMergedBinary(
            entryPath,
            abortController.signal,
            allowOnlineFallback
          );
          return { data };
        }

        // Tryb pojedynczej paczki (kompatybilność wsteczna)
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

  if (!isOfflineVectorProtocolRegistered) {
    isOfflineVectorProtocolRegistered = true;

    maplibregl.addProtocol(
      OFFLINE_VECTOR_PROTOCOL,
      async (params: RequestParameters, abortController: AbortController) => {
        if (abortController.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const parsed = parseVectorTileUrl(params.url);
        if (!parsed) {
          return { data: new ArrayBuffer(0) };
        }

        const { z, x, y } = parsed;
        const tileBbox = tileToBbox(z, x, y);
        const packsSnapshot = activeOfflinePacks;

        for (const pack of packsSnapshot) {
          if (abortController.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (!pack.manifest.layers.basemap) continue;
          if (!bboxesIntersect(tileBbox, pack.manifest.bbox)) continue;

          const archive = getPMTilesForPack(pack);
          if (!archive) continue;

          try {
            const tile = await archive.getZxy(z, x, y, abortController.signal);
            if (abortController.signal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            if (tile && tile.data && tile.data.byteLength > 0) {
              // Kopia ArrayBuffer, ponieważ MapLibre transferuje bufor do Web Workera
              return { data: tile.data.slice(0) };
            }
          } catch (err) {
            if (isAbortError(err)) throw err;
            // Przejdź do kolejnej paczki w przypadku błędu pojedynczego archiwum
          }
        }

        return { data: new ArrayBuffer(0) };
      }
    );
  }

  if (!isHybridTrailsProtocolRegistered) {
    isHybridTrailsProtocolRegistered = true;

    maplibregl.addProtocol(
      HYBRID_TRAILS_PROTOCOL,
      async (params: RequestParameters, abortController: AbortController) => {
        if (abortController.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          return { data: getTransparentPngBuffer() };
        }

        const parsed = parseHybridTrailsUrl(params.url);
        if (!parsed) {
          return { data: getTransparentPngBuffer() };
        }

        const { z, x, y } = parsed;
        const trailBboxes: Array<[number, number, number, number]> = [];

        // Szlaki wektorowe z paczki rysują się od zoom 10 — poniżej nie wycinamy rastra
        if (z >= 10) {
          const tileBbox = tileToBbox(z, x, y);
          const [tw, ts, te, tn] = tileBbox;

          for (const pack of activeOfflinePacks) {
            if (!findGeojsonEntryInPack(pack, 'topo-trails.geojson')) continue;
            const pb = pack.manifest.bbox;
            if (!bboxesIntersect(tileBbox, pb)) continue;
            if (pb[0] <= tw && pb[2] >= te && pb[1] <= ts && pb[3] >= tn) {
              return { data: getTransparentPngBuffer() };
            }
            trailBboxes.push(pb);
          }
        }

        const onlineUrl = ONLINE_WAYMARKED_TRAILS_URL.replace('{z}', String(z))
          .replace('{x}', String(x))
          .replace('{y}', String(y));

        try {
          const res = await fetch(onlineUrl, { signal: abortController.signal });
          if (!res.ok) {
            return { data: getTransparentPngBuffer() };
          }
          if (trailBboxes.length === 0) {
            return { data: await res.arrayBuffer() };
          }
          const blob = await res.blob();
          if (abortController.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          const clipped = await clipRasterTileOutsideBboxes(blob, z, x, y, trailBboxes);
          return { data: clipped };
        } catch (err) {
          if (isAbortError(err)) throw err;
          return { data: getTransparentPngBuffer() };
        }
      }
    );
  }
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

/**
 * Odczytuje surowe bajty zasobu offlinepack:// (np. dla maplibre-contour z worker: false).
 * Zwraca null, jeśli plik nie istnieje w aktywnych paczkach (ani w fallbacku online).
 */
export async function fetchOfflineResourceBuffer(
  url: string,
  signal?: AbortSignal
): Promise<ArrayBuffer | null> {
  const parsed = parseOfflineUrl(url);
  if (!parsed) return null;

  const { packId, entryPath, allowOnlineFallback } = parsed;
  const effectiveSignal = signal ?? new AbortController().signal;

  if (packId === OFFLINE_MERGED_PACK_ID) {
    try {
      return await readMergedBinary(entryPath, effectiveSignal, allowOnlineFallback);
    } catch (err) {
      if (isAbortError(err)) throw err;
      return null;
    }
  }

  const blob = await getOfflinePackBlob(packId, entryPath);
  if (effectiveSignal.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  return blob ? await blob.arrayBuffer() : null;
}
