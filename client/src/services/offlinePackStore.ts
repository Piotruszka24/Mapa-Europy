import JSZip from 'jszip';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export type Bbox = [number, number, number, number]; // [west, south, east, north]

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

export interface OfflinePackMeta {
  id: string;
  manifest: PackManifest;
  sizeBytes: number;
  fileCount: number;
  importedAt: string;
}

export interface ImportPackProgress {
  phase: 'reading' | 'saving' | 'done';
  processed: number;
  total: number;
  percent: number;
  currentFile?: string;
}

interface OfflinePackFileRecord {
  key: string;
  packId: string;
  entryPath: string;
  blob: Blob;
}

interface EuroMapOfflineDB extends DBSchema {
  packs: {
    key: string;
    value: OfflinePackMeta;
  };
  files: {
    key: string;
    value: OfflinePackFileRecord;
    indexes: {
      'by-pack': string;
    };
  };
}

const DB_NAME = 'euromap-offline-packs';
const DB_VERSION = 1;
const BATCH_SIZE = 40;
const BATCH_MAX_BYTES = 8 * 1024 * 1024; // 8 MB

let dbPromise: Promise<IDBPDatabase<EuroMapOfflineDB>> | null = null;

/** Przybliżone pole prostokąta bbox (z korektą cos(lat)) do sortowania priorytetu paczek. */
export function bboxArea(bbox: Bbox): number {
  const [w, s, e, n] = bbox;
  const width = Math.max(0, e - w);
  const height = Math.max(0, n - s);
  const midLatRad = (((s + n) / 2) * Math.PI) / 180;
  const cosLat = Math.max(0.01, Math.cos(midLatRad));
  return width * height * cosLat;
}

/** Sprawdza, czy dwa prostokąty bbox mają część wspólną (łącznie ze stykiem krawędzi). */
export function bboxesIntersect(a: Bbox, b: Bbox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

/** Sprawdza, czy punkt (lng, lat) leży wewnątrz bbox. */
export function pointInBbox(lng: number, lat: number, bbox: Bbox): boolean {
  return lng >= bbox[0] && lng <= bbox[2] && lat >= bbox[1] && lat <= bbox[3];
}

/** Zamienia współrzędne kafelka Web Mercator (z, x, y) na zakres [west, south, east, north]. */
export function tileToBbox(z: number, x: number, y: number): Bbox {
  const n = 2 ** z;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const tileYToLat = (ty: number): number => {
    const rad = Math.atan(Math.sinh(Math.PI * (1 - (2 * ty) / n)));
    return (rad * 180) / Math.PI;
  };
  const north = tileYToLat(y);
  const south = tileYToLat(y + 1);
  return [west, south, east, north];
}

/** Wylicza wspólny bbox (unię) dla tablicy paczek. */
export function getCombinedBbox(packs: OfflinePackMeta[]): Bbox | null {
  if (packs.length === 0) return null;
  let w = Number.POSITIVE_INFINITY;
  let s = Number.POSITIVE_INFINITY;
  let e = Number.NEGATIVE_INFINITY;
  let n = Number.NEGATIVE_INFINITY;
  for (const pack of packs) {
    const [pw, ps, pe, pn] = pack.manifest.bbox;
    if (pw < w) w = pw;
    if (ps < s) s = ps;
    if (pe > e) e = pe;
    if (pn > n) n = pn;
  }
  return [w, s, e, n];
}

/**
 * Sortuje paczki według priorytetu nakładania:
 * 1) mniejsze pole bbox (dokładny prostokąt nadpisuje szerszy region),
 * 2) wyższy maxZoom,
 * 3) nowszy importedAt.
 */
export function sortPacksByPriority(packs: OfflinePackMeta[]): OfflinePackMeta[] {
  return [...packs].sort((a, b) => {
    const areaDiff = bboxArea(a.manifest.bbox) - bboxArea(b.manifest.bbox);
    if (Math.abs(areaDiff) > 1e-9) return areaDiff;

    const zoomDiff = b.manifest.maxZoom - a.manifest.maxZoom;
    if (zoomDiff !== 0) return zoomDiff;

    const dateDiff = b.importedAt.localeCompare(a.importedAt);
    if (dateDiff !== 0) return dateDiff;

    return a.id.localeCompare(b.id);
  });
}

function getDb(): Promise<IDBPDatabase<EuroMapOfflineDB>> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Ta przeglądarka nie obsługuje pamięci IndexedDB.'));
  }

  if (!dbPromise) {
    dbPromise = openDB<EuroMapOfflineDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('packs')) {
          db.createObjectStore('packs', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('files')) {
          const fileStore = db.createObjectStore('files', { keyPath: 'key' });
          fileStore.createIndex('by-pack', 'packId');
        }
      },
    });
  }

  return dbPromise;
}

function normalizeEntryPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .replace(/^\/+/, '');
}

function isIgnoredEntry(entryPath: string): boolean {
  if (!entryPath || entryPath.startsWith('__MACOSX/')) return true;
  const baseName = entryPath.split('/').pop() ?? '';
  return baseName === '.DS_Store' || baseName === 'Thumbs.db';
}

function makeFileKey(packId: string, entryPath: string): string {
  return `${packId}::${normalizeEntryPath(entryPath)}`;
}

function guessMimeType(entryPath: string): string {
  const lower = entryPath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.json') || lower.endsWith('.geojson')) return 'application/json';
  if (lower.endsWith('.pbf')) return 'application/x-protobuf';
  return 'application/octet-stream';
}

function slugifyId(raw: string): string {
  const cleaned = raw
    .replace(/\.mapack$/i, '')
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'L')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

  return cleaned || 'pack';
}

function createPackId(manifest: PackManifest): string {
  const slug = slugifyId(manifest.fileName || manifest.name);
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${slug}-${stamp}-${rand}`;
}

function isTileLayerSummary(value: unknown): value is TileLayerSummary {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.count === 'number' &&
    typeof rec.minZoom === 'number' &&
    typeof rec.maxZoom === 'number' &&
    typeof rec.pathTemplate === 'string'
  );
}

function parseManifest(rawText: string): PackManifest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Plik manifest.json wewnątrz paczki jest uszkodzony.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Nieprawidłowa struktura pliku manifest.json.');
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.version !== 1) {
    throw new Error(`Nieobsługiwana wersja paczki: ${String(obj.version ?? 'brak')}.`);
  }

  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  const fileName = typeof obj.fileName === 'string' ? obj.fileName.trim() : '';
  if (!name || !fileName) {
    throw new Error('Brak wymaganych pól name lub fileName w manifest.json.');
  }

  const bbox = obj.bbox;
  if (
    !Array.isArray(bbox) ||
    bbox.length !== 4 ||
    bbox.some((v) => typeof v !== 'number' || !Number.isFinite(v))
  ) {
    throw new Error('Nieprawidłowy zakres bbox w manifest.json.');
  }

  const layers = obj.layers as Record<string, unknown> | undefined;
  if (!layers || typeof layers !== 'object') {
    throw new Error('Brak sekcji layers w manifest.json.');
  }

  return {
    version: 1,
    name,
    fileName,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
    bbox: [bbox[0], bbox[1], bbox[2], bbox[3]],
    minZoom: typeof obj.minZoom === 'number' ? obj.minZoom : 8,
    maxZoom: typeof obj.maxZoom === 'number' ? obj.maxZoom : 14,
    layers: {
      basemap: typeof layers.basemap === 'string' ? layers.basemap : null,
      geojson: Array.isArray(layers.geojson)
        ? layers.geojson.filter((item): item is string => typeof item === 'string')
        : [],
      demTiles: isTileLayerSummary(layers.demTiles) ? layers.demTiles : null,
      hillshadeTiles: isTileLayerSummary(layers.hillshadeTiles) ? layers.hillshadeTiles : null,
    },
    warnings: Array.isArray(obj.warnings)
      ? obj.warnings.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

async function removePackRecords(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['packs', 'files'], 'readwrite');
  const fileStore = tx.objectStore('files');
  const keys = await fileStore.index('by-pack').getAllKeys(id);
  await Promise.all(keys.map((key) => fileStore.delete(key)));
  await tx.objectStore('packs').delete(id);
  await tx.done;
}

export async function importPackFile(
  file: File,
  onProgress?: (progress: ImportPackProgress) => void
): Promise<OfflinePackMeta> {
  onProgress?.({
    phase: 'reading',
    processed: 0,
    total: 1,
    percent: 5,
    currentFile: file.name,
  });

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(file);
  } catch {
    throw new Error(
      'Nie udało się otworzyć archiwum. Wybierz poprawny plik .mapack lub .mapack.zip.'
    );
  }

  const manifestEntry = zip.file('manifest.json');
  if (!manifestEntry) {
    throw new Error('Brak pliku manifest.json — to nie jest poprawna paczka EuroMap.');
  }

  const manifestText = await manifestEntry.async('text');
  const manifest = parseManifest(manifestText);

  const fileEntries = Object.entries(zip.files).filter(([rawPath, entry]) => {
    if (entry.dir) return false;
    return !isIgnoredEntry(normalizeEntryPath(rawPath));
  });

  const db = await getDb();
  const id = createPackId(manifest);
  const total = fileEntries.length;

  const flushBatch = async (batch: OfflinePackFileRecord[]) => {
    if (batch.length === 0) return;
    const tx = db.transaction('files', 'readwrite');
    const store = tx.objectStore('files');
    await Promise.all(batch.map((record) => store.put(record)));
    await tx.done;
  };

  try {
    let pending: OfflinePackFileRecord[] = [];
    let pendingBytes = 0;
    let processed = 0;

    onProgress?.({
      phase: 'saving',
      processed: 0,
      total,
      percent: 10,
    });

    for (const [rawPath, zipEntry] of fileEntries) {
      const entryPath = normalizeEntryPath(rawPath);
      const rawBlob = await zipEntry.async('blob');
      const mimeType = guessMimeType(entryPath);
      const blob = rawBlob.type === mimeType ? rawBlob : new Blob([rawBlob], { type: mimeType });

      pending.push({
        key: makeFileKey(id, entryPath),
        packId: id,
        entryPath,
        blob,
      });
      pendingBytes += blob.size;
      processed++;

      if (pending.length >= BATCH_SIZE || pendingBytes >= BATCH_MAX_BYTES) {
        await flushBatch(pending);
        pending = [];
        pendingBytes = 0;
      }

      if (processed === total || processed % 10 === 0 || blob.size >= 512 * 1024) {
        const percent = Math.min(95, 10 + Math.round((processed / Math.max(1, total)) * 85));
        onProgress?.({
          phase: 'saving',
          processed,
          total,
          percent,
          currentFile: entryPath,
        });
      }
    }

    await flushBatch(pending);

    const meta: OfflinePackMeta = {
      id,
      manifest,
      sizeBytes: file.size,
      fileCount: processed,
      importedAt: new Date().toISOString(),
    };

    await db.put('packs', meta);

    onProgress?.({
      phase: 'done',
      processed: total,
      total,
      percent: 100,
    });

    return meta;
  } catch (err) {
    await removePackRecords(id).catch(() => {});

    if (err instanceof DOMException && err.name === 'QuotaExceededError') {
      throw new Error('Brak wolnego miejsca w pamięci przeglądarki na zapisanie tej paczki.');
    }

    throw err;
  }
}

export async function exportOfflinePackFile(
  id: string,
  onProgress?: (percent: number) => void
): Promise<File> {
  onProgress?.(2);
  const db = await getDb();
  const pack = await db.get('packs', id);
  if (!pack) {
    throw new Error('Nie znaleziono wskazanej paczki offline w pamięci urządzenia.');
  }

  const records = await db.getAllFromIndex('files', 'by-pack', id);
  const zip = new JSZip();
  let hasManifest = false;

  const total = Math.max(1, records.length);
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const entryPath = normalizeEntryPath(record.entryPath);
    if (!entryPath) continue;
    if (entryPath === 'manifest.json') {
      hasManifest = true;
    }
    zip.file(entryPath, record.blob, { compression: 'STORE' });

    if (i === records.length - 1 || i % 25 === 0) {
      onProgress?.(2 + Math.round(((i + 1) / total) * 18));
    }
  }

  if (!hasManifest) {
    zip.file('manifest.json', JSON.stringify(pack.manifest, null, 2), {
      compression: 'STORE',
    });
  }

  onProgress?.(20);

  const blob = await zip.generateAsync(
    {
      type: 'blob',
      compression: 'STORE',
    },
    (metadata) => {
      const mapped = 20 + Math.round((metadata.percent / 100) * 80);
      onProgress?.(Math.min(100, mapped));
    }
  );

  onProgress?.(100);
  return new File([blob], pack.manifest.fileName, { type: 'application/octet-stream' });
}

export async function listOfflinePacks(): Promise<OfflinePackMeta[]> {
  const db = await getDb();
  const packs = await db.getAll('packs');
  packs.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
  return packs;
}

export async function getOfflinePack(id: string): Promise<OfflinePackMeta | null> {
  const db = await getDb();
  return (await db.get('packs', id)) ?? null;
}

export async function getOfflinePackBlob(id: string, entryPath: string): Promise<Blob | null> {
  const db = await getDb();
  const record = await db.get('files', makeFileKey(id, entryPath));
  return record?.blob ?? null;
}

export async function deleteOfflinePack(id: string): Promise<void> {
  await removePackRecords(id);
}
