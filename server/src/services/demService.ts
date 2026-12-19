import fsp from 'node:fs/promises';
import path from 'node:path';
import { PMTiles, type RangeResponse, type Source } from 'pmtiles';
import { PNG } from 'pngjs';
import type { HgtService } from './hgtService.js';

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

  constructor(dataDir: string) {
    this.dataDir = dataDir;
  }

  /** Podpina natywny serwis plików .hgt jako źródło wysokości dla tras i /api/elevation */
  setHgtService(hgtService: HgtService | null): void {
    this.hgtService = hgtService;
  }

  /** Skanuje server/data/ i ładuje (lub przeładowuje) lokalny plik dem*.pmtiles */
  async reload(): Promise<void> {
    await fsp.mkdir(this.dataDir, { recursive: true });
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
   * Odczytuje dokładną wysokość n.p.m. z lokalnego DEM PMTiles lub bezpośrednio z .hgt.
   * Zwraca null, jeśli punkt leży poza zasięgiem lokalnych danych.
   */
  async sampleElevation(lng: number, lat: number): Promise<number | null> {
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
            return Number(ele.toFixed(1));
          }
        }
      }
    }

    if (this.hgtService?.hasFiles()) {
      const ele = await this.hgtService.getElevation(lat, lng);
      if (ele !== null && Number.isFinite(ele) && ele > -500 && ele < 9000) {
        return Number(ele.toFixed(1));
      }
    }

    return null;
  }

  /** Próbkowanie całej tablicy punktów [lng, lat] (np. geometrii trasy) */
  async sampleBatch(coords: Array<[number, number]>): Promise<Array<number | null>> {
    if (!this.hasDem()) return coords.map(() => null);
    const results: Array<number | null> = new Array(coords.length);
    for (let i = 0; i < coords.length; i++) {
      results[i] = await this.sampleElevation(coords[i][0], coords[i][1]);
    }
    return results;
  }
}
