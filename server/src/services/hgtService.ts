import fsp from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';

export interface HgtServiceInfo {
  available: boolean;
  filename: string | null;
  fileCount: number;
  minZoom: number;
  maxZoom: number;
  demMaxZoom: number;
  hillshadeMaxZoom: number;
  bounds: [number, number, number, number] | null;
  signature: string;
}

interface HgtTileMeta {
  key: string;
  filePath: string;
  lat: number;
  lon: number;
  size: number; // 3601 (1") lub 1201 (3")
}

interface LoadedHgtTile {
  size: number;
  data: Int16Array;
}

type LoadedTileMap = Map<string, LoadedHgtTile>;

const HGT_FILENAME_REGEX = /^([NS])(\d{2})([EW])(\d{3})\.hgt$/i;
const VOID_VALUE = -32768;
const TILE_SIZE = 256;
const MIN_ZOOM = 8;
const DEM_MAX_ZOOM = 13;
const HILLSHADE_MAX_ZOOM = 14;
const MAX_CACHED_HGT_IN_RAM = 6; // ok. 150 MB RAM przy plikach 1" (24,7 MB)
const CACHE_VERSION = 'v2';
const EARTH_CIRCUMFERENCE_M = 2 * Math.PI * 6_378_137;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const IS_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([0x1234]).buffer)[0] === 0x34;

// Parametry cieniowania alpejskiego (55% wielokierunkowe USGS + 45% główne światło NW 315°)
const HS_Z_FACTOR = 1.0;
const HS_ALT_RAD = 42 * DEG_TO_RAD;
const HS_SIN_ALT = Math.sin(HS_ALT_RAD);
const HS_COS_ALT = Math.cos(HS_ALT_RAD);
const HS_NEUTRAL = HS_SIN_ALT * 255;
const HS_MULTI_WEIGHT = 0.55;
const HS_KEY_WEIGHT = 0.45;

const HS_LIGHTS = [225, 270, 315, 360].map((deg) => {
  const rad = deg * DEG_TO_RAD;
  const hx = Math.sin(rad);
  const hy = -Math.cos(rad); // Oś Y kafelków rośnie na południe
  return {
    hx,
    hy,
    sx: HS_COS_ALT * hx,
    sy: HS_COS_ALT * hy,
    sz: HS_SIN_ALT,
  };
});

function tileKey(lat: number, lon: number): string {
  return `${lat},${lon}`;
}

function tileXToLon(x: number, z: number): number {
  return (x / 2 ** z) * 360 - 180;
}

function tileYToLat(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / 2 ** z;
  return RAD_TO_DEG * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

function cubicCatmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

function sampleRaw(
  loaded: LoadedTileMap,
  lat: number,
  lon: number,
  row: number,
  col: number,
  size: number
): number {
  let tLat = lat;
  let tLon = lon;
  let r = row;
  let c = col;

  // Sąsiednie pliki .hgt dzielą 1 wspólny piksel na krawędzi (0 i size - 1)
  if (c < 0) {
    tLon -= 1;
    c += size - 1;
  } else if (c >= size) {
    tLon += 1;
    c -= size - 1;
  }
  if (r < 0) {
    tLat += 1;
    r += size - 1;
  } else if (r >= size) {
    tLat -= 1;
    r -= size - 1;
  }

  const tile = loaded.get(tileKey(tLat, tLon));
  if (!tile || tile.size !== size) return VOID_VALUE;
  if (r < 0 || r >= size || c < 0 || c >= size) return VOID_VALUE;
  return tile.data[r * size + c];
}

function sampleBilinear(loaded: LoadedTileMap, lat: number, lon: number): number {
  const tLat = Math.floor(lat);
  const tLon = Math.floor(lon);
  const tile = loaded.get(tileKey(tLat, tLon));
  if (!tile) return Number.NaN;

  const { size, data } = tile;
  const maxIdx = size - 1;
  const rowF = (1 - (lat - tLat)) * maxIdx;
  const colF = (lon - tLon) * maxIdx;

  const r0 = Math.max(0, Math.min(maxIdx, Math.floor(rowF)));
  const c0 = Math.max(0, Math.min(maxIdx, Math.floor(colF)));
  const r1 = Math.min(maxIdx, r0 + 1);
  const c1 = Math.min(maxIdx, c0 + 1);

  const v00 = data[r0 * size + c0];
  const v10 = data[r0 * size + c1];
  const v01 = data[r1 * size + c0];
  const v11 = data[r1 * size + c1];

  if (v00 === VOID_VALUE || v10 === VOID_VALUE || v01 === VOID_VALUE || v11 === VOID_VALUE) {
    let sum = 0;
    let count = 0;
    if (v00 !== VOID_VALUE) {
      sum += v00;
      count++;
    }
    if (v10 !== VOID_VALUE) {
      sum += v10;
      count++;
    }
    if (v01 !== VOID_VALUE) {
      sum += v01;
      count++;
    }
    if (v11 !== VOID_VALUE) {
      sum += v11;
      count++;
    }
    return count > 0 ? sum / count : Number.NaN;
  }

  const tx = colF - c0;
  const ty = rowF - r0;
  const top = v00 + (v10 - v00) * tx;
  const bottom = v01 + (v11 - v01) * tx;
  return top + (bottom - top) * ty;
}

function sampleBicubic(loaded: LoadedTileMap, lat: number, lon: number): number {
  const tLat = Math.floor(lat);
  const tLon = Math.floor(lon);
  const tile = loaded.get(tileKey(tLat, tLon));
  if (!tile) return Number.NaN;

  const { size, data } = tile;
  const maxIdx = size - 1;
  const rowF = (1 - (lat - tLat)) * maxIdx;
  const colF = (lon - tLon) * maxIdx;

  const r1 = Math.floor(rowF);
  const c1 = Math.floor(colF);
  const ty = rowF - r1;
  const tx = colF - c1;

  // Szybka ścieżka bez sprawdzania sąsiednich plików .hgt
  if (r1 >= 1 && r1 <= size - 3 && c1 >= 1 && c1 <= size - 3) {
    const i0 = (r1 - 1) * size + (c1 - 1);
    const i1 = i0 + size;
    const i2 = i1 + size;
    const i3 = i2 + size;

    const a0 = data[i0];
    const a1 = data[i0 + 1];
    const a2 = data[i0 + 2];
    const a3 = data[i0 + 3];
    const b0 = data[i1];
    const b1 = data[i1 + 1];
    const b2 = data[i1 + 2];
    const b3 = data[i1 + 3];
    const d0 = data[i2];
    const d1 = data[i2 + 1];
    const d2 = data[i2 + 2];
    const d3 = data[i2 + 3];
    const e0 = data[i3];
    const e1 = data[i3 + 1];
    const e2 = data[i3 + 2];
    const e3 = data[i3 + 3];

    if (
      a0 === VOID_VALUE ||
      a1 === VOID_VALUE ||
      a2 === VOID_VALUE ||
      a3 === VOID_VALUE ||
      b0 === VOID_VALUE ||
      b1 === VOID_VALUE ||
      b2 === VOID_VALUE ||
      b3 === VOID_VALUE ||
      d0 === VOID_VALUE ||
      d1 === VOID_VALUE ||
      d2 === VOID_VALUE ||
      d3 === VOID_VALUE ||
      e0 === VOID_VALUE ||
      e1 === VOID_VALUE ||
      e2 === VOID_VALUE ||
      e3 === VOID_VALUE
    ) {
      return sampleBilinear(loaded, lat, lon);
    }

    const row0 = cubicCatmullRom(a0, a1, a2, a3, tx);
    const row1 = cubicCatmullRom(b0, b1, b2, b3, tx);
    const row2 = cubicCatmullRom(d0, d1, d2, d3, tx);
    const row3 = cubicCatmullRom(e0, e1, e2, e3, tx);
    return cubicCatmullRom(row0, row1, row2, row3, ty);
  }

  // Krawędź pliku .hgt (np. południk 20°E) – płynne pobranie z sąsiedniego pliku
  const rows = [0, 0, 0, 0];
  for (let dr = -1; dr <= 2; dr++) {
    const p0 = sampleRaw(loaded, tLat, tLon, r1 + dr, c1 - 1, size);
    const p1 = sampleRaw(loaded, tLat, tLon, r1 + dr, c1, size);
    const p2 = sampleRaw(loaded, tLat, tLon, r1 + dr, c1 + 1, size);
    const p3 = sampleRaw(loaded, tLat, tLon, r1 + dr, c1 + 2, size);
    if (p0 === VOID_VALUE || p1 === VOID_VALUE || p2 === VOID_VALUE || p3 === VOID_VALUE) {
      return sampleBilinear(loaded, lat, lon);
    }
    rows[dr + 1] = cubicCatmullRom(p0, p1, p2, p3, tx);
  }
  return cubicCatmullRom(rows[0], rows[1], rows[2], rows[3], ty);
}

export class HgtService {
  private readonly lidarDir: string;
  private readonly cacheDir: string;
  private readonly index = new Map<string, HgtTileMeta>();
  private readonly ramCache: LoadedTileMap = new Map();
  private readonly loadingHgt = new Map<string, Promise<LoadedHgtTile | null>>();
  private readonly inFlightPng = new Map<string, Promise<Buffer | null>>();
  private bounds: [number, number, number, number] | null = null;
  private signature = '';
  private firstFileName: string | null = null;
  private initialized = false;

  constructor(dataDir: string) {
    this.lidarDir = path.resolve(dataDir, '..', 'lidar-raw');
    this.cacheDir = path.join(dataDir, 'lidar-cache', CACHE_VERSION);
  }

  public async reload(): Promise<void> {
    await fsp.mkdir(this.lidarDir, { recursive: true });
    const entries = await fsp.readdir(this.lidarDir, { withFileTypes: true });

    const found: Array<{ meta: HgtTileMeta; sig: string; name: string }> = [];

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const match = HGT_FILENAME_REGEX.exec(entry.name);
      if (!match) continue;

      const fullPath = path.join(this.lidarDir, entry.name);
      const stat = await fsp.stat(fullPath);

      const samples = stat.size / 2;
      const root = Math.round(Math.sqrt(samples));
      if (root * root * 2 !== stat.size || (root !== 3601 && root !== 1201)) {
        continue;
      }

      const lat = (match[1].toUpperCase() === 'S' ? -1 : 1) * Number.parseInt(match[2], 10);
      const lon = (match[3].toUpperCase() === 'W' ? -1 : 1) * Number.parseInt(match[4], 10);

      found.push({
        name: entry.name,
        sig: `${entry.name}:${stat.size}:${Math.floor(stat.mtimeMs)}`,
        meta: {
          key: tileKey(lat, lon),
          filePath: fullPath,
          lat,
          lon,
          size: root,
        },
      });
    }

    found.sort((a, b) => a.sig.localeCompare(b.sig));
    const nextSignature = found.map((f) => f.sig).join('|');

    if (this.initialized && nextSignature === this.signature) {
      return;
    }

    this.initialized = true;
    this.signature = nextSignature;
    this.index.clear();
    this.ramCache.clear();
    this.loadingHgt.clear();
    this.firstFileName = found[0]?.name ?? null;

    if (found.length === 0) {
      this.bounds = null;
      return;
    }

    let minLon = Infinity;
    let minLat = Infinity;
    let maxLon = -Infinity;
    let maxLat = -Infinity;

    for (const item of found) {
      this.index.set(item.meta.key, item.meta);
      if (item.meta.lon < minLon) minLon = item.meta.lon;
      if (item.meta.lat < minLat) minLat = item.meta.lat;
      if (item.meta.lon + 1 > maxLon) maxLon = item.meta.lon + 1;
      if (item.meta.lat + 1 > maxLat) maxLat = item.meta.lat + 1;
    }

    this.bounds = [minLon, minLat, maxLon, maxLat];
  }

  public hasFiles(): boolean {
    return this.index.size > 0;
  }

  public getInfo(): HgtServiceInfo {
    const count = this.index.size;
    return {
      available: count > 0,
      filename:
        count === 0 ? null : count === 1 ? this.firstFileName : `${count} pliki .hgt`,
      fileCount: count,
      minZoom: MIN_ZOOM,
      maxZoom: DEM_MAX_ZOOM,
      demMaxZoom: DEM_MAX_ZOOM,
      hillshadeMaxZoom: HILLSHADE_MAX_ZOOM,
      bounds: this.bounds,
      signature: this.signature,
    };
  }

  private async ensureInitialized(): Promise<void> {
    if (!this.initialized) {
      await this.reload();
    }
  }

  private async loadHgtTile(key: string): Promise<LoadedHgtTile | null> {
    const cached = this.ramCache.get(key);
    if (cached) {
      // Odświeżenie pozycji w LRU
      this.ramCache.delete(key);
      this.ramCache.set(key, cached);
      return cached;
    }

    const meta = this.index.get(key);
    if (!meta) return null;

    const existing = this.loadingHgt.get(key);
    if (existing) return existing;

    const promise = (async (): Promise<LoadedHgtTile | null> => {
      try {
        const raw = await fsp.readFile(meta.filePath);
        const buf = raw.byteOffset % 2 === 0 ? raw : Buffer.from(raw);
        if (IS_LITTLE_ENDIAN) {
          buf.swap16();
        }
        const data = new Int16Array(buf.buffer, buf.byteOffset, buf.byteLength / 2);
        const loaded: LoadedHgtTile = { size: meta.size, data };

        if (this.ramCache.size >= MAX_CACHED_HGT_IN_RAM) {
          const oldestKey = this.ramCache.keys().next().value;
          if (oldestKey !== undefined) {
            this.ramCache.delete(oldestKey);
          }
        }
        this.ramCache.set(key, loaded);
        return loaded;
      } catch {
        return null;
      } finally {
        this.loadingHgt.delete(key);
      }
    })();

    this.loadingHgt.set(key, promise);
    return promise;
  }

  private async preloadForBounds(
    west: number,
    south: number,
    east: number,
    north: number
  ): Promise<LoadedTileMap> {
    const minLat = Math.floor(south);
    const maxLat = Math.floor(north);
    const minLon = Math.floor(west);
    const maxLon = Math.floor(east);

    const keys: string[] = [];
    for (let lat = minLat; lat <= maxLat; lat++) {
      for (let lon = minLon; lon <= maxLon; lon++) {
        const key = tileKey(lat, lon);
        if (this.index.has(key)) {
          keys.push(key);
        }
      }
    }

    const result: LoadedTileMap = new Map();
    if (keys.length === 0) return result;

    const loaded = await Promise.all(keys.map((k) => this.loadHgtTile(k)));
    for (let i = 0; i < keys.length; i++) {
      const tile = loaded[i];
      if (tile) result.set(keys[i], tile);
    }
    return result;
  }

  public async getElevation(lat: number, lon: number): Promise<number | null> {
    await this.ensureInitialized();
    const key = tileKey(Math.floor(lat), Math.floor(lon));
    const tile = await this.loadHgtTile(key);
    if (!tile) return null;
    const loaded: LoadedTileMap = new Map([[key, tile]]);
    const ele = sampleBilinear(loaded, lat, lon);
    return Number.isFinite(ele) ? ele : null;
  }

  public async getDemTile(z: number, x: number, y: number): Promise<Buffer | null> {
    await this.ensureInitialized();
    if (!this.hasFiles() || z < MIN_ZOOM || z > DEM_MAX_ZOOM) return null;
    return this.getCachedOrRender('dem', z, x, y, () => this.renderDemTile(z, x, y));
  }

  public async getHillshadeTile(z: number, x: number, y: number): Promise<Buffer | null> {
    await this.ensureInitialized();
    if (!this.hasFiles() || z < MIN_ZOOM || z > HILLSHADE_MAX_ZOOM) return null;
    return this.getCachedOrRender('hillshade', z, x, y, () => this.renderHillshadeTile(z, x, y));
  }

  private async getCachedOrRender(
    kind: 'dem' | 'hillshade',
    z: number,
    x: number,
    y: number,
    render: () => Promise<Buffer | null>
  ): Promise<Buffer | null> {
    const cachePath = path.join(this.cacheDir, kind, String(z), String(x), `${y}.png`);
    try {
      return await fsp.readFile(cachePath);
    } catch {
      // Brak w cache – generujemy kafelek
    }

    const flightKey = `${kind}:${z}:${x}:${y}`;
    const existing = this.inFlightPng.get(flightKey);
    if (existing) return existing;

    const promise = (async (): Promise<Buffer | null> => {
      try {
        const buf = await render();
        if (buf) {
          fsp
            .mkdir(path.dirname(cachePath), { recursive: true })
            .then(() => fsp.writeFile(cachePath, buf))
            .catch(() => {
              // Błąd zapisu cache nie przerywa wysłania kafelka
            });
        }
        return buf;
      } finally {
        this.inFlightPng.delete(flightKey);
      }
    })();

    this.inFlightPng.set(flightKey, promise);
    return promise;
  }

  private async renderDemTile(z: number, x: number, y: number): Promise<Buffer | null> {
    const north = tileYToLat(y, z);
    const south = tileYToLat(y + 1, z);
    const west = tileXToLon(x, z);
    const east = tileXToLon(x + 1, z);

    const loaded = await this.preloadForBounds(west, south, east, north);
    if (loaded.size === 0) return null;

    const lons = new Float64Array(TILE_SIZE);
    const lats = new Float64Array(TILE_SIZE);
    for (let i = 0; i < TILE_SIZE; i++) {
      lons[i] = tileXToLon(x + (i + 0.5) / TILE_SIZE, z);
      lats[i] = tileYToLat(y + (i + 0.5) / TILE_SIZE, z);
    }

    const png = new PNG({ width: TILE_SIZE, height: TILE_SIZE });
    const out = png.data;
    let hasValid = false;

    for (let py = 0; py < TILE_SIZE; py++) {
      const lat = lats[py];
      const rowOffset = py * TILE_SIZE * 4;

      for (let px = 0; px < TILE_SIZE; px++) {
        const ele = sampleBilinear(loaded, lat, lons[px]);
        const idx = rowOffset + px * 4;

        if (!Number.isFinite(ele)) {
          out[idx] = 0;
          out[idx + 1] = 0;
          out[idx + 2] = 0;
          out[idx + 3] = 255;
          continue;
        }

        hasValid = true;
        // Kodowanie Mapzen Terrarium RGB (wysokość = R * 256 + G + B / 256 - 32768)
        const v = Math.max(0, Math.min(65535.99609375, ele + 32768));
        const r = Math.floor(v / 256);
        const g = Math.floor(v - r * 256);
        const b = Math.floor((v - Math.floor(v)) * 256);

        out[idx] = r;
        out[idx + 1] = g;
        out[idx + 2] = b;
        out[idx + 3] = 255;
      }
    }

    return hasValid ? PNG.sync.write(png) : null;
  }

  private async renderHillshadeTile(z: number, x: number, y: number): Promise<Buffer | null> {
    const pad = 2 / TILE_SIZE;
    const north = tileYToLat(y - pad, z);
    const south = tileYToLat(y + 1 + pad, z);
    const west = tileXToLon(x - pad, z);
    const east = tileXToLon(x + 1 + pad, z);

    // Mały margines w stopniach dla jądra Catmull-Rom (4×4) na krawędziach 1°
    const degMargin = 0.002;
    const loaded = await this.preloadForBounds(
      west - degMargin,
      south - degMargin,
      east + degMargin,
      north + degMargin
    );
    if (loaded.size === 0) return null;

    // Siatka 258×258 (1 px marginesu wokół kafelka -> zero szwów między kafelkami)
    const gridW = TILE_SIZE + 2;
    const lons = new Float64Array(gridW);
    const lats = new Float64Array(gridW);
    for (let i = 0; i < gridW; i++) {
      lons[i] = tileXToLon(x + (i - 0.5) / TILE_SIZE, z);
      lats[i] = tileYToLat(y + (i - 0.5) / TILE_SIZE, z);
    }

    const useBicubic = z >= 11;
    const elev = new Float32Array(gridW * gridW);
    for (let gy = 0; gy < gridW; gy++) {
      const lat = lats[gy];
      const base = gy * gridW;
      for (let gx = 0; gx < gridW; gx++) {
        elev[base + gx] = useBicubic
          ? sampleBicubic(loaded, lat, lons[gx])
          : sampleBilinear(loaded, lat, lons[gx]);
      }
    }

    const png = new PNG({ width: TILE_SIZE, height: TILE_SIZE });
    const out = png.data;
    const baseResM = EARTH_CIRCUMFERENCE_M / (TILE_SIZE * 2 ** z);
    let hasValid = false;

    for (let py = 0; py < TILE_SIZE; py++) {
      const lat = lats[py + 1];
      const cellSizeM = baseResM * Math.cos(lat * DEG_TO_RAD);
      const inv8Cell = 1 / (8 * cellSizeM);

      const rTop = py * gridW;
      const rMid = (py + 1) * gridW;
      const rBot = (py + 2) * gridW;
      const outRow = py * TILE_SIZE * 4;

      for (let px = 0; px < TILE_SIZE; px++) {
        const a = elev[rTop + px];
        const b = elev[rTop + px + 1];
        const c = elev[rTop + px + 2];
        const d = elev[rMid + px];
        const e = elev[rMid + px + 1];
        const f = elev[rMid + px + 2];
        const g = elev[rBot + px];
        const h = elev[rBot + px + 1];
        const k = elev[rBot + px + 2];

        if (
          Number.isNaN(e) ||
          Number.isNaN(a) ||
          Number.isNaN(b) ||
          Number.isNaN(c) ||
          Number.isNaN(d) ||
          Number.isNaN(f) ||
          Number.isNaN(g) ||
          Number.isNaN(h) ||
          Number.isNaN(k)
        ) {
          continue; // Pozostaje w pełni przezroczysty (alpha = 0)
        }

        hasValid = true;

        // Gradient Horna (3×3)
        const dzdx = (c + 2 * f + k - (a + 2 * d + g)) * inv8Cell;
        const dzdy = (g + 2 * h + k - (a + 2 * b + c)) * inv8Cell;

        const slopeDeg = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy)) * RAD_TO_DEG;

        const gx = dzdx * HS_Z_FACTOR;
        const gy = dzdy * HS_Z_FACTOR;
        const gradSq = gx * gx + gy * gy;

        let hs: number;
        if (gradSq < 1e-12) {
          hs = HS_NEUTRAL;
        } else {
          const gradLen = Math.sqrt(gradSq);
          const invNorm = 1 / Math.sqrt(gradSq + 1);
          const ux = -gx / gradLen;
          const uy = -gy / gradLen;

          let weightedSum = 0;
          let keyDot = 0;
          for (let li = 0; li < 4; li++) {
            const light = HS_LIGHTS[li];
            const cross = ux * light.hy - uy * light.hx;
            const w = cross * cross;
            const rawDot = (-gx * light.sx - gy * light.sy + light.sz) * invNorm;
            const dot = rawDot > 0 ? rawDot : 0;
            weightedSum += w * dot;
            if (li === 2) keyDot = dot; // 315° (NW)
          }
          hs = (weightedSum * 0.5 * HS_MULTI_WEIGHT + keyDot * HS_KEY_WEIGHT) * 255;
        }

        // 1. Warstwa bazowa: czysty chłodny łupek w cieniu, ciepłe światło na graniach, płaskie = alpha 0
        let a1: number;
        let r1: number;
        let g1: number;
        let b1: number;

        if (hs < HS_NEUTRAL) {
          const tSh = Math.min(1, Math.max(0, (HS_NEUTRAL - hs) / HS_NEUTRAL)) ** 1.3;
          a1 = tSh * 0.36;
          r1 = 58;
          g1 = 66;
          b1 = 76;
        } else {
          const tHi =
            Math.min(1, Math.max(0, (hs - HS_NEUTRAL) / (255 - HS_NEUTRAL))) ** 1.2;
          a1 = tHi * 0.34;
          r1 = 255;
          g1 = 254;
          b1 = 246;
        }

        // 2. Subtelne podbicie tylko bardzo stromych ścian (38°–68°), tłumione po stronie nasłonecznionej
        const tSl = Math.min(1, Math.max(0, (slopeDeg - 38) / 30)) ** 1.4;
        const shadeFactor = Math.min(1, Math.max(0.2, 1 - (hs - 90) / 140));
        const a2 = tSl * 0.2 * shadeFactor;
        const r2 = 56;
        const g2 = 54;
        const b2 = 50;

        // 3. Składanie Porter-Duff (slope over hillshade)
        const aOut = a2 + a1 * (1 - a2);
        const idx = outRow + px * 4;

        if (aOut <= 1e-6) {
          out[idx + 3] = 0;
          continue;
        }

        const invA = 1 / aOut;
        const a1Rem = a1 * (1 - a2);
        out[idx] = Math.round((r2 * a2 + r1 * a1Rem) * invA);
        out[idx + 1] = Math.round((g2 * a2 + g1 * a1Rem) * invA);
        out[idx + 2] = Math.round((b2 * a2 + b1 * a1Rem) * invA);
        out[idx + 3] = Math.min(255, Math.round(aOut * 255));
      }
    }

    return hasValid ? PNG.sync.write(png) : null;
  }
}
