import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { createRequire } from 'node:module';
import { promisify } from 'node:util';
import type { Archiver } from 'archiver';
import type { LocalDemService } from './demService.js';
import { HgtService } from './hgtService.js';
import {
  buildOfflineRoutingGraph,
  OFFLINE_ROUTING_GRAPH_PATH,
} from './routingGraphService.js';


const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);
const archiverMod = require('archiver');
type ArchiverFactory = (
  format: 'zip',
  options?: { zlib?: { level?: number } }
) => Archiver;

function resolveArchiver(mod: unknown): ArchiverFactory {
  if (typeof mod === 'function') return mod as ArchiverFactory;
  if (mod && typeof mod === 'object') {
    const rec = mod as Record<string, unknown>;
    if (typeof rec.default === 'function') return rec.default as ArchiverFactory;
    if (typeof rec.create === 'function') {
      return (rec.create as ArchiverFactory).bind(rec);
    }
    if (typeof rec.archiver === 'function') {
      return (rec.archiver as ArchiverFactory).bind(rec);
    }
    if (rec.default && typeof rec.default === 'object') {
      const inner = rec.default as Record<string, unknown>;
      if (typeof inner.default === 'function') return inner.default as ArchiverFactory;
      if (typeof inner.create === 'function') {
        return (inner.create as ArchiverFactory).bind(inner);
      }
    }
  }
  const keys = mod && typeof mod === 'object' ? Object.keys(mod as object).join(', ') : 'brak';
  throw new Error(`Nieprawidłowy moduł archiver (typ: ${typeof mod}, klucze: ${keys})`);
}

const archiver = resolveArchiver(archiverMod);


export type Bbox = [number, number, number, number]; // [west, south, east, north]

export interface ExportPackInput {
  name: string;
  bbox: Bbox;
  minZoom?: number;
  maxZoom?: number;
  includeDem?: boolean;
  includeHillshade?: boolean;
  includeRouting?: boolean;
}

export interface TileLayerSummary {
  count: number;
  minZoom: number;
  maxZoom: number;
  pathTemplate: string;
}

export interface PackManifest {
  version: 1;
  name: string;
  fileName: string;
  createdAt: string;
  bbox: Bbox;
  minZoom: number;
  maxZoom: number;
  layers: {
    basemap: string | null;
    geojson: string[];
    demTiles: TileLayerSummary | null;
    hillshadeTiles: TileLayerSummary | null;
  };
  warnings: string[];
}

export interface PackInfo {
  name: string;
  fileName: string;
  sizeBytes: number;
  sizeMB: number;
  updatedAt: string;
}

export interface ExportPackResult {
  pack: PackInfo;
  manifest: PackManifest;
}

interface LanCandidate {
  ip: string;
  name: string;
  score: number;
}

type TileCoord = [number, number, number];

interface GeoJsonGeometry {
  type: string;
  coordinates?: unknown;
  geometries?: GeoJsonGeometry[];
}

interface GeoJsonFeature {
  type: 'Feature';
  geometry?: GeoJsonGeometry | null;
  properties?: Record<string, unknown> | null;
}

const GEOJSON_FILES = [
  'topo-pois.geojson',
  'topo-terrain.geojson',
  'topo-trails.geojson',
  'topo-aids.geojson',
] as const;

const SAFE_PACK_REGEX = /^[a-zA-Z0-9._-]+\.mapack$/;
const DEFAULT_MIN_ZOOM = 8;
const DEFAULT_MAX_ZOOM = 14;
const MAX_TILES_PER_EXPORT = 12_000;
const TILE_CONCURRENCY = 4;

function slugifyPackName(rawName: string): string {
  return rawName
    .trim()
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
}

function lonToTileX(lon: number, z: number): number {
  const n = 2 ** z;
  return Math.max(0, Math.min(n - 1, Math.floor(((lon + 180) / 360) * n)));
}

function latToTileY(lat: number, z: number): number {
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  const n = 2 ** z;
  const y = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
  return Math.max(0, Math.min(n - 1, Math.floor(y)));
}

function getTileRange(bbox: Bbox, z: number) {
  const [west, south, east, north] = bbox;
  const xMin = lonToTileX(west, z);
  const xMax = lonToTileX(east, z);
  const yMin = latToTileY(north, z);
  const yMax = latToTileY(south, z);
  return { xMin, xMax, yMin, yMax };
}

function countTilesInRange(bbox: Bbox, minZoom: number, maxZoom: number): number {
  if (minZoom > maxZoom) return 0;
  let total = 0;
  for (let z = minZoom; z <= maxZoom; z++) {
    const { xMin, xMax, yMin, yMax } = getTileRange(bbox, z);
    total += (xMax - xMin + 1) * (yMax - yMin + 1);
  }
  return total;
}

function extendBoundsFromCoords(coords: unknown, acc: [number, number, number, number]): void {
  if (!Array.isArray(coords) || coords.length === 0) return;
  if (typeof coords[0] === 'number' && typeof coords[1] === 'number') {
    const lon = coords[0];
    const lat = coords[1];
    if (lon < acc[0]) acc[0] = lon;
    if (lat < acc[1]) acc[1] = lat;
    if (lon > acc[2]) acc[2] = lon;
    if (lat > acc[3]) acc[3] = lat;
    return;
  }
  for (let i = 0; i < coords.length; i++) {
    extendBoundsFromCoords(coords[i], acc);
  }
}

function geometryIntersectsBbox(geom: GeoJsonGeometry | null | undefined, bbox: Bbox): boolean {
  if (!geom) return false;
  if (geom.type === 'GeometryCollection' && Array.isArray(geom.geometries)) {
    return geom.geometries.some((child) => geometryIntersectsBbox(child, bbox));
  }
  const acc: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  extendBoundsFromCoords(geom.coordinates, acc);
  if (!Number.isFinite(acc[0])) return false;
  return acc[2] >= bbox[0] && acc[0] <= bbox[2] && acc[3] >= bbox[1] && acc[1] <= bbox[3];
}

function isBasemapFilename(filename: string): 'primary' | 'other' | null {
  const lower = filename.toLowerCase();
  if (!lower.endsWith('.pmtiles')) return null;
  if (lower.includes('dem') || lower.includes('elev') || lower.includes('terrarium')) return null;
  if (lower.includes('hillshade') || lower.includes('relief') || lower.includes('shading')) {
    return null;
  }
  if (lower.includes('trail') || lower.includes('szlak') || lower.includes('hiking')) return null;
  if (
    lower.includes('europe') ||
    lower.includes('base') ||
    lower.includes('map') ||
    lower.includes('poland') ||
    lower.includes('tatry')
  ) {
    return 'primary';
  }
  return 'other';
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fsp.access(filePath);
    return true;
  } catch {
    return false;
  }
}

export function getLanAddresses(): LanCandidate[] {
  const interfaces = os.networkInterfaces();
  const candidates: LanCandidate[] = [];

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    for (const info of list) {
      if (info.family !== 'IPv4' || info.internal) continue;
      const lower = name.toLowerCase();
      let score = 0;
      if (info.address.startsWith('192.168.')) score += 3;
      else if (info.address.startsWith('10.')) score += 2;
      else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(info.address)) score += 1;
      if (/(vethernet|wsl|docker|virtual|vbox|vmware|hyper-v|loopback|tailscale|hamachi)/.test(lower)) {
        score -= 5;
      }
      if (/(wi-fi|wifi|wlan|ethernet)/.test(lower)) score += 1;
      candidates.push({ ip: info.address, name, score });
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

export class PackService {
  private readonly dataDir: string;
  private readonly packsDir: string;
  private readonly toolsDir: string;
  private readonly demService: LocalDemService;
  private fallbackHgt: HgtService | null = null;
  private exporting = false;

  constructor(dataDir: string, demService: LocalDemService) {
    this.dataDir = path.resolve(dataDir);
    this.packsDir = path.join(this.dataDir, 'packs');
    this.toolsDir = path.resolve(this.dataDir, '..', 'tools');
    this.demService = demService;
  }

  public isExporting(): boolean {
    return this.exporting;
  }

  public async listPacks(): Promise<PackInfo[]> {
    await fsp.mkdir(this.packsDir, { recursive: true });
    const entries = await fsp.readdir(this.packsDir, { withFileTypes: true });
    const packs: PackInfo[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !SAFE_PACK_REGEX.test(entry.name)) continue;
      const fullPath = path.join(this.packsDir, entry.name);
      const stat = await fsp.stat(fullPath);
      packs.push({
        name: entry.name.replace(/\.mapack$/i, ''),
        fileName: entry.name,
        sizeBytes: stat.size,
        sizeMB: Number((stat.size / (1024 * 1024)).toFixed(2)),
        updatedAt: stat.mtime.toISOString(),
      });
    }

    packs.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return packs;
  }

  public resolvePackPath(rawName: string): { fileName: string; filePath: string } | null {
    const fileName = rawName.endsWith('.mapack') ? rawName : `${rawName}.mapack`;
    if (!SAFE_PACK_REGEX.test(fileName)) return null;
    const filePath = path.resolve(this.packsDir, fileName);
    if (!filePath.startsWith(`${this.packsDir}${path.sep}`)) return null;
    return { fileName, filePath };
  }

  public async deletePack(rawName: string): Promise<string | null> {
    const resolved = this.resolvePackPath(rawName);
    if (!resolved) return null;
    await fsp.unlink(resolved.filePath);
    return resolved.fileName;
  }

  private async getHgtService(): Promise<HgtService> {
    const shared = this.demService.getHgtService();
    if (shared) {
      await shared.reload();
      return shared;
    }
    if (!this.fallbackHgt) {
      this.fallbackHgt = new HgtService(this.dataDir);
    }
    await this.fallbackHgt.reload();
    return this.fallbackHgt;
  }

  private async findBasemapPath(): Promise<string | null> {
    const entries = await fsp.readdir(this.dataDir, { withFileTypes: true });
    let fallback: string | null = null;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const match = isBasemapFilename(entry.name);
      if (match === 'primary') return path.join(this.dataDir, entry.name);
      if (match === 'other' && !fallback) fallback = path.join(this.dataDir, entry.name);
    }
    return fallback;
  }

  private async findPmtilesBinary(): Promise<string | null> {
    const exePath = path.join(this.toolsDir, 'pmtiles.exe');
    if (await fileExists(exePath)) return exePath;

    const unixPath = path.join(this.toolsDir, 'pmtiles');
    if (await fileExists(unixPath)) return unixPath;

    try {
      await execFileAsync('pmtiles', ['version'], { timeout: 5_000 });
      return 'pmtiles';
    } catch {
      return null;
    }
  }

  private async filterGeoJsonToBbox(fileName: string, bbox: Bbox): Promise<string | null> {
    const fullPath = path.join(this.dataDir, fileName);
    if (!(await fileExists(fullPath))) return null;

    const raw = await fsp.readFile(fullPath, 'utf-8');
    const parsed = JSON.parse(raw) as { features?: GeoJsonFeature[] };
    const sourceFeatures = Array.isArray(parsed.features) ? parsed.features : [];
    const clipped = sourceFeatures.filter((f) => geometryIntersectsBbox(f.geometry, bbox));

    return JSON.stringify({ type: 'FeatureCollection', features: clipped });
  }

  public async exportPack(input: ExportPackInput): Promise<ExportPackResult> {
    if (this.exporting) {
      throw new Error('Trwa już eksport innej paczki. Poczekaj na jego zakończenie.');
    }

    const displayName = String(input.name ?? '').trim();
    const slug = slugifyPackName(displayName);
    if (!slug) {
      throw new Error('Podaj poprawną nazwę regionu (litery lub cyfry).');
    }

    const bbox = input.bbox;
    if (!Array.isArray(bbox) || bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) {
      throw new Error('Nieprawidłowy zakres bbox (wymagane [west, south, east, north]).');
    }
    const [west, south, east, north] = bbox;
    if (west >= east || south >= north || west < -180 || east > 180 || south < -85 || north > 85) {
      throw new Error('Zakres bbox ma niepoprawne granice geograficzne.');
    }

    const hgtService = await this.getHgtService();
    const hgtInfo = hgtService.getInfo();

    const minZoom = Math.max(
      hgtInfo.minZoom,
      Math.min(DEFAULT_MAX_ZOOM, Math.round(input.minZoom ?? DEFAULT_MIN_ZOOM))
    );
    const maxZoom = Math.max(
      minZoom,
      Math.min(DEFAULT_MAX_ZOOM, Math.round(input.maxZoom ?? DEFAULT_MAX_ZOOM))
    );

    const includeDem = input.includeDem !== false;
    const includeHillshade = input.includeHillshade !== false;
    const includeRouting = input.includeRouting !== false;


    const demMax = Math.min(maxZoom, hgtInfo.demMaxZoom);
    const hsMax = Math.min(maxZoom, hgtInfo.hillshadeMaxZoom);

    if (hgtInfo.available && (includeDem || includeHillshade)) {
      const plannedDem = includeDem ? countTilesInRange(bbox, minZoom, demMax) : 0;
      const plannedHs = includeHillshade ? countTilesInRange(bbox, minZoom, hsMax) : 0;
      const plannedTiles = plannedDem + plannedHs;
      if (plannedTiles > MAX_TILES_PER_EXPORT) {
        throw new Error(
          `Wybrany obszar jest zbyt duży (${plannedTiles} kafelków, limit: ${MAX_TILES_PER_EXPORT}). Zmniejsz obszar, obniż maxZoom lub odznacz DEM / cieniowanie HD.`
        );
      }
    }


    this.exporting = true;
    await fsp.mkdir(this.packsDir, { recursive: true });

    const fileName = `${slug}.mapack`;
    const finalPath = path.join(this.packsDir, fileName);
    const tmpPackPath = path.join(this.packsDir, `${slug}.${Date.now()}.tmp`);
    const tmpBasemapPath = path.join(this.packsDir, `${slug}.${Date.now()}.basemap.pmtiles`);
    const warnings: string[] = [];

    try {
      // 1. Przygotowanie wycinka basemapy (przenośny pmtiles.exe)
      let basemapEntry: string | null = null;
      const basemapSource = await this.findBasemapPath();
      if (!basemapSource) {
        warnings.push('Brak pliku podkładu .pmtiles w server/data/ — pominięto basemapę.');
      } else {
        const pmtilesBin = await this.findPmtilesBinary();
        if (!pmtilesBin) {
          warnings.push(
            'Brak pliku server/tools/pmtiles.exe — pominięto podkład wektorowy basemap.pmtiles.'
          );
        } else {
          await execFileAsync(
            pmtilesBin,
            [
              'extract',
              basemapSource,
              tmpBasemapPath,
              `--bbox=${west},${south},${east},${north}`,
            ],
            { timeout: 10 * 60 * 1000 }
          );
          if (await fileExists(tmpBasemapPath)) {
            basemapEntry = 'basemap.pmtiles';
          }
        }
      }

      // 2. Otwarcie strumienia ZIP
      const output = fs.createWriteStream(tmpPackPath);
      const archive = archiver('zip', { zlib: { level: 6 } });

      const archiveClosed = new Promise<void>((resolve, reject) => {
        output.once('close', () => resolve());
        output.once('error', (err: Error) => reject(err));
        archive.once('error', (err: Error) => reject(err));
      });

      archive.pipe(output);

      if (basemapEntry) {
        archive.file(tmpBasemapPath, Object.assign({ name: basemapEntry }, { store: true }));
      }

      // 3. Przycinanie lokalnych GeoJSON-ów do bboxa
      const includedGeoJson: string[] = [];
      for (const geoFile of GEOJSON_FILES) {
        const content = await this.filterGeoJsonToBbox(geoFile, bbox);
        if (content !== null) {
          const entryName = `geojson/${geoFile}`;
          archive.append(content, { name: entryName });
          includedGeoJson.push(entryName);
        }
      }

           // 4. Kafelki DEM i hillshade z HgtService (korzysta z cache v2)
      let demSummary: TileLayerSummary | null = null;
      let hsSummary: TileLayerSummary | null = null;

      if (includeDem || includeHillshade) {
        if (!hgtInfo.available) {
          warnings.push('Brak plików .hgt w server/lidar-raw/ — pominięto kafelki DEM i cieniowania.');
        } else {
          if (includeDem) {
            const demCount = await this.appendTiles(
              archive,
              'dem',
              bbox,
              minZoom,
              demMax,
              (z, x, y) => hgtService.getDemTile(z, x, y)
            );
            if (demCount > 0) {
              demSummary = {
                count: demCount,
                minZoom,
                maxZoom: demMax,
                pathTemplate: 'tiles/dem/{z}/{x}/{y}.png',
              };
            }
          }

          if (includeHillshade) {
            const hsCount = await this.appendTiles(
              archive,
              'hillshade',
              bbox,
              minZoom,
              hsMax,
              (z, x, y) => hgtService.getHillshadeTile(z, x, y)
            );
            if (hsCount > 0) {
              hsSummary = {
                count: hsCount,
                minZoom,
                maxZoom: hsMax,
                pathTemplate: 'tiles/hillshade/{z}/{x}/{y}.png',
              };
            }
          }
        }
      }

            // 4b. Graf routingu offline (drogi i ścieżki)
      if (includeRouting) {
        const routingResult = await buildOfflineRoutingGraph(bbox, this.dataDir, this.demService);
        if (routingResult.warning) {
          warnings.push(routingResult.warning);
        }
        if (routingResult.graphJson) {
          archive.append(routingResult.graphJson, { name: OFFLINE_ROUTING_GRAPH_PATH });
        }
      }


      // 5. Manifest i zamknięcie archiwum
      const manifest: PackManifest = {
        version: 1,
        name: displayName,
        fileName,
        createdAt: new Date().toISOString(),
        bbox,
        minZoom,
        maxZoom,
        layers: {
          basemap: basemapEntry,
          geojson: includedGeoJson,
          demTiles: demSummary,
          hillshadeTiles: hsSummary,
        },
        warnings,
      };

      archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
      await archive.finalize();
      await archiveClosed;

      await fsp.rm(finalPath, { force: true });
      await fsp.rename(tmpPackPath, finalPath);

      const stat = await fsp.stat(finalPath);
      const pack: PackInfo = {
        name: slug,
        fileName,
        sizeBytes: stat.size,
        sizeMB: Number((stat.size / (1024 * 1024)).toFixed(2)),
        updatedAt: stat.mtime.toISOString(),
      };

      return { pack, manifest };
    } catch (err) {
      await fsp.rm(tmpPackPath, { force: true });
      throw err;
    } finally {
      await fsp.rm(tmpBasemapPath, { force: true });
      this.exporting = false;
    }
  }

  private async appendTiles(
    archive: Archiver,
    kind: 'dem' | 'hillshade',
    bbox: Bbox,
    minZoom: number,
    maxZoom: number,
    fetcher: (z: number, x: number, y: number) => Promise<Buffer | null>
  ): Promise<number> {
    if (minZoom > maxZoom) return 0;

    const coords: TileCoord[] = [];
    for (let z = minZoom; z <= maxZoom; z++) {
      const { xMin, xMax, yMin, yMax } = getTileRange(bbox, z);
      for (let x = xMin; x <= xMax; x++) {
        for (let y = yMin; y <= yMax; y++) {
          coords.push([z, x, y]);
        }
      }
    }

    let cursor = 0;
    let added = 0;

    const worker = async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= coords.length) return;
        const [z, x, y] = coords[idx];
        const buf = await fetcher(z, x, y);
        if (buf) {
          archive.append(buf, { name: `tiles/${kind}/${z}/${x}/${y}.png`, store: true });
          added++;
        }
      }
    };

    await Promise.all(Array.from({ length: TILE_CONCURRENCY }, () => worker()));
    return added;
  }
}
