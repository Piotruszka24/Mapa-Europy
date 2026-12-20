import fsp from 'node:fs/promises';
import path from 'node:path';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import { PNG } from 'pngjs';
import type { HgtService } from './hgtService.js';

interface ElevationPoi {
  lat: number;
  lng: number;
  ele: number;
}

class NodeFileSource implements Source {
  private readonly filePath: string;
  private handle: fsp.FileHandle | null = null;

  constructor(filePath: string) {
    this.filePath = filePath;
  }

  getKey(): string {
    return this.filePath;
  }

  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    if (!this.handle) {
      this.handle = await fsp.open(this.filePath, 'r');
    }
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await this.handle.read(buffer, 0, length, offset);
    const data = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead);
    return { data };
  }

  async close(): Promise<void> {
    if (this.handle) {
      await this.handle.close();
      this.handle = null;
    }
  }
}

const MAX_DECODED_TILE_CACHE = 96;

// Parametry przyciągania wysokości do szczytów i przełęczy z OSM (topo-pois.geojson)
const SNAP_FULL_M = 20; // pełna wysokość z etykiety do 20 m
const SNAP_BLEND_M = 35; // płynne przejście do .hgt między 20 a 35 m
const SNAP_MAX_DIFF_M = 35; // ignoruj, jeśli punkt leży >35 m niżej/wyżej (np. ściana)
const SNAP_LAT_DEG = 0.00035; // szybki filtr wstępny (~39 m)

function lngLatToTilePixel(lng: number, lat: number, zoom: number, tileSize = 256) {
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const n = 2 ** zoom;
  const xFloat = ((lng + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tileX = Math.max(0, Math.min(n - 1, Math.floor(xFloat)));
  const tileY = Math.max(0, Math.min(n - 1, Math.floor(yFloat)));
  const px = (xFloat - tileX) * tileSize;
  const py = (yFloat - tileY) * tileSize;

  return { tileX, tileY, px, py };
}

function decodeTerrariumPixel(png: PNG, x: number, y: number): number {
  const cx = Math.max(0, Math.min(png.width - 1, x));
  const cy = Math.max(0, Math.min(png.height - 1, y));
  const idx = (cy * png.width + cx) << 2;
  const r = png.data[idx];
  const g = png.data[idx + 1];
  const b = png.data[idx + 2];
  return r * 256 + g + b / 256 - 32768;
}

function sampleBilinearTerrarium(png: PNG, px: number, py: number): number {
  const x = Math.max(0, Math.min(png.width - 1, px - 0.5));
  const y = Math.max(0, Math.min(png.height - 1, py - 0.5));
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(png.width - 1, x0 + 1);
  const y1 = Math.min(png.height - 1, y0 + 1);
  const dx = x - x0;
  const dy = y - y0;

  const v00 = decodeTerrariumPixel(png, x0, y0);
  const v10 = decodeTerrariumPixel(png, x1, y0);
  const v01 = decodeTerrariumPixel(png, x0, y1);
  const v11 = decodeTerrariumPixel(png, x1, y1);

  const top = v00 * (1 - dx) + v10 * dx;
  const bottom = v01 * (1 - dx) + v11 * dx;
  return top * (1 - dy) + bottom * dy;
}

export class LocalDemService {
  private readonly dataDir: string;
  private hgtService: HgtService | null = null;
  private source: NodeFileSource | null = null;
  private archive: PMTiles | null = null;
  private filename: string | null = null;
  private minZoom = 0;
  private maxZoom = 12;
  private bounds: [number, number, number, number] | null = null;
  private readonly decodedTileCache = new Map<string, PNG | null>();

  private pois: ElevationPoi[] = [];
  private poisLoaded = false;
  private poisMtimeMs = 0;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  /** Podpina natywny serwis plików .hgt jako źródło wysokości dla tras i /api/elevation */
  setHgtService(hgtService: HgtService | null): void {
    this.hgtService = hgtService;
  }

    getHgtService(): HgtService | null {
    return this.hgtService;
  }


  /** Ładuje (lub przeładowuje po zmianie) szczyty i przełęcze z topo-pois.geojson */
  private async reloadPois(): Promise<void> {
    const poisPath = path.join(this.dataDir, 'topo-pois.geojson');
    try {
      const stat = await fsp.stat(poisPath);
      if (this.poisLoaded && stat.mtimeMs === this.poisMtimeMs) {
        return;
      }

      const raw = await fsp.readFile(poisPath, 'utf-8');
      const parsed = JSON.parse(raw) as {
        features?: Array<{
          geometry?: { type?: string; coordinates?: unknown };
          properties?: { kind?: string; ele?: unknown };
        }>;
      };

      const list: ElevationPoi[] = [];
      for (const f of parsed.features ?? []) {
        const kind = f.properties?.kind;
        if (kind !== 'peak' && kind !== 'pass') continue;
        const ele = f.properties?.ele;
        if (typeof ele !== 'number' || !Number.isFinite(ele)) continue;
        const coords = f.geometry?.coordinates;
        if (
          f.geometry?.type === 'Point' &&
          Array.isArray(coords) &&
          typeof coords[0] === 'number' &&
          typeof coords[1] === 'number'
        ) {
          list.push({ lng: coords[0], lat: coords[1], ele });
        }
      }

      this.pois = list;
      this.poisMtimeMs = stat.mtimeMs;
      this.poisLoaded = true;
    } catch {
      this.pois = [];
      this.poisLoaded = true;
    }
  }

  private async ensurePoisLoaded(): Promise<void> {
    if (!this.poisLoaded) {
      await this.reloadPois();
    }
  }

  private applyPoiSnap(lng: number, lat: number, baseEle: number): number {
    if (this.pois.length === 0) return baseEle;

    const cosLat = Math.cos((lat * Math.PI) / 180);
    const lngDegLimit = SNAP_LAT_DEG / Math.max(0.2, cosLat);

    let bestDist = SNAP_BLEND_M;
    let bestEle: number | null = null;

    for (let i = 0; i < this.pois.length; i++) {
      const poi = this.pois[i];
      if (Math.abs(poi.lat - lat) > SNAP_LAT_DEG) continue;
      if (Math.abs(poi.lng - lng) > lngDegLimit) continue;
      if (Math.abs(poi.ele - baseEle) > SNAP_MAX_DIFF_M) continue;

      const dx = (poi.lng - lng) * 111_320 * cosLat;
      const dy = (poi.lat - lat) * 110_540;
      const dist = Math.hypot(dx, dy);

      if (dist < bestDist) {
        bestDist = dist;
        bestEle = poi.ele;
      }
    }

    if (bestEle === null) return baseEle;
    if (bestDist <= SNAP_FULL_M) return bestEle;

    const t = (SNAP_BLEND_M - bestDist) / (SNAP_BLEND_M - SNAP_FULL_M);
    return baseEle + (bestEle - baseEle) * t;
  }

  /** Skanuje server/data/ i ładuje (lub przeładowuje) lokalny plik dem*.pmtiles oraz POI */
  async reload(): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true });
    await this.reloadPois();

    const entries = await fsp.readdir(this.dataDir, { withFileTypes: true });
    const demEntry = entries.find((e) => {
      if (!e.isFile() || !e.name.endsWith('.pmtiles')) return false;
      const lower = e.name.toLowerCase();
      return lower.includes('dem') || lower.includes('elev') || lower.includes('terrarium');
    });

    if (!demEntry) {
      await this.close();
      return;
    }

    if (this.filename === demEntry.name && this.archive) {
      return;
    }

    await this.close();

    const fullPath = path.join(this.dataDir, demEntry.name);
    const source = new NodeFileSource(fullPath);
    const archive = new PMTiles(source);
    const header = await archive.getHeader();

    this.source = source;
    this.archive = archive;
    this.filename = demEntry.name;
    this.minZoom = header.minZoom;
    this.maxZoom = header.maxZoom;
    this.bounds = [header.minLon, header.minLat, header.maxLon, header.maxLat];
  }

  async close(): Promise<void> {
    this.decodedTileCache.clear();
    if (this.source) {
      await this.source.close();
    }
    this.source = null;
    this.archive = null;
    this.filename = null;
    this.bounds = null;
  }

  hasDem(): boolean {
    return Boolean((this.archive && this.filename) || this.hgtService?.hasFiles());
  }

  getInfo() {
    if (this.archive && this.filename) {
      return {
        available: true,
        filename: this.filename,
        minZoom: this.minZoom,
        maxZoom: this.maxZoom,
        bounds: this.bounds,
      };
    }

    const hgt = this.hgtService?.getInfo();
    return {
      available: Boolean(hgt?.available),
      filename: hgt?.filename ?? null,
      minZoom: hgt?.minZoom ?? 8,
      maxZoom: hgt?.demMaxZoom ?? 13,
      bounds: hgt?.bounds ?? null,
    };
  }

  isInsideBounds(lng: number, lat: number): boolean {
    if (this.bounds) {
      const [minLon, minLat, maxLon, maxLat] = this.bounds;
      if (lng >= minLon && lng <= maxLon && lat >= minLat && lat <= maxLat) {
        return true;
      }
    }
    const hgtBounds = this.hgtService?.getInfo().bounds;
    if (hgtBounds) {
      const [minLon, minLat, maxLon, maxLat] = hgtBounds;
      return lng >= minLon && lng <= maxLon && lat >= minLat && lat <= maxLat;
    }
    return false;
  }

  /** Zwraca surowy bufor PNG kafelka DEM (dla maplibre-contour i hillshade) */
  async getRawTile(z: number, x: number, y: number): Promise<Buffer | null> {
    if (!this.archive) return null;
    if (z < this.minZoom || z > this.maxZoom) return null;
    const tile = await this.archive.getZxy(z, x, y);
    if (!tile?.data) return null;
    return Buffer.from(tile.data);
  }

  private async getDecodedTile(z: number, x: number, y: number): Promise<PNG | null> {
    const key = `${z}/${x}/${y}`;
    if (this.decodedTileCache.has(key)) {
      const cached = this.decodedTileCache.get(key) ?? null;
      this.decodedTileCache.delete(key);
      this.decodedTileCache.set(key, cached);
      return cached;
    }

    const raw = await this.getRawTile(z, x, y);
    let decoded: PNG | null = null;
    if (raw) {
      try {
        decoded = PNG.sync.read(raw);
      } catch {
        decoded = null;
      }
    }

    if (this.decodedTileCache.size >= MAX_DECODED_TILE_CACHE) {
      const oldestKey = this.decodedTileCache.keys().next().value;
      if (oldestKey) this.decodedTileCache.delete(oldestKey);
    }
    this.decodedTileCache.set(key, decoded);
    return decoded;
  }

  /**
   * Odczytuje wysokość n.p.m. z lokalnego DEM PMTiles lub .hgt,
   * z przyciąganiem do oficjalnych wysokości szczytów i przełęczy OSM.
   */
  async sampleElevation(lng: number, lat: number): Promise<number | null> {
    await this.ensurePoisLoaded();

    let baseEle: number | null = null;

    if (this.archive && this.bounds) {
      const [minLon, minLat, maxLon, maxLat] = this.bounds;
      if (lng >= minLon && lng <= maxLon && lat >= minLat && lat <= maxLat) {
        const targetZoom = Math.min(this.maxZoom, 14);
        for (let z = targetZoom; z >= this.minZoom; z--) {
          const { tileX, tileY, px, py } = lngLatToTilePixel(lng, lat, z, 256);
          const png = await this.getDecodedTile(z, tileX, tileY);
          if (!png) continue;

          const ele = sampleBilinearTerrarium(png, px, py);
          if (Number.isFinite(ele) && ele > -500 && ele < 9000) {
            baseEle = ele;
            break;
          }
        }
      }
    }

    if (baseEle === null && this.hgtService?.hasFiles()) {
      const ele = await this.hgtService.getElevation(lat, lng);
      if (ele !== null && Number.isFinite(ele) && ele > -500 && ele < 9000) {
        baseEle = ele;
      }
    }

    if (baseEle === null) return null;

    const snapped = this.applyPoiSnap(lng, lat, baseEle);
    return Number(snapped.toFixed(1));
  }

  /** Próbkowanie całej tablicy punktów [lng, lat] (np. geometrii trasy) */
  async sampleBatch(coords: [number, number][]): Promise<(number | null)[]> {
    if (!this.hasDem()) return coords.map(() => null);
    await this.ensurePoisLoaded();

    const results: (number | null)[] = new Array(coords.length);
    for (let i = 0; i < coords.length; i++) {
      results[i] = await this.sampleElevation(coords[i][0], coords[i][1]);
    }
    return results;
  }
}
