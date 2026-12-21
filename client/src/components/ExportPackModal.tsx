import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  MapPin,
  Smartphone,
  X,
} from 'lucide-react';
import { getServerBaseUrl } from '../services/serverApi';
import { PacksList } from './PacksList';

type BboxTuple = [number, number, number, number]; // [west, south, east, north]

interface TileLayerSummary {
  count: number;
  minZoom: number;
  maxZoom: number;
}

interface ExportPackResponse {
  pack: {
    name: string;
    fileName: string;
    sizeBytes: number;
    sizeMB: number;
    updatedAt: string;
  };
  manifest: {
    name: string;
    fileName: string;
    layers: {
      basemap: string | null;
      geojson: string[];
      demTiles: TileLayerSummary | null;
      hillshadeTiles: TileLayerSummary | null;
    };
    warnings: string[];
  };
}

interface ExportPackModalProps {
  bbox: BboxTuple;
  onClose: () => void;
  onRedraw: () => void;
  onExported?: (fileName: string) => void;
}

const MIN_ZOOM = 8;
const DEM_MAX_ZOOM = 13;
const HS_MAX_ZOOM = 14;
const MAX_TILES_LIMIT = 12_000;

const ZOOM_OPTIONS = [
  { value: 12, label: 'z12 — lekka (mały plik)' },
  { value: 13, label: 'z13 — zalecana (pełny DEM)' },
  { value: 14, label: 'z14 — maksymalna (ostry cień HD)' },
] as const;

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

function countTilesInRange(bbox: BboxTuple, minZ: number, maxZ: number): number {
  if (minZ > maxZ) return 0;
  const [w, s, e, n] = bbox;
  let total = 0;
  for (let z = minZ; z <= maxZ; z++) {
    const xCount = lonToTileX(e, z) - lonToTileX(w, z) + 1;
    const yCount = latToTileY(s, z) - latToTileY(n, z) + 1;
    total += xCount * yCount;
  }
  return total;
}

export function ExportPackModal({ bbox, onClose, onRedraw, onExported }: ExportPackModalProps) {
  const [name, setName] = useState('');
  const [maxZoom, setMaxZoom] = useState(13);
  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportPackResponse | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [west, south, east, north] = bbox;

  const tileEstimate = useMemo(() => {
    const dem = countTilesInRange(bbox, MIN_ZOOM, Math.min(maxZoom, DEM_MAX_ZOOM));
    const hs = countTilesInRange(bbox, MIN_ZOOM, Math.min(maxZoom, HS_MAX_ZOOM));
    return { dem, hs, total: dem + hs };
  }, [bbox, maxZoom]);

  const exceedsLimit = tileEstimate.total > MAX_TILES_LIMIT;

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Wpisz nazwę regionu (np. Tatry Wysokie).');
      return;
    }
    if (exceedsLimit) {
      setError(`Wybrany obszar przekracza limit ${MAX_TILES_LIMIT} kafelków.`);
      return;
    }

    setIsExporting(true);
    setError(null);
    setResult(null);

    try {
      const res = await fetch(`${getServerBaseUrl()}/api/packs/export`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: trimmed,
          bbox,
          minZoom: MIN_ZOOM,
          maxZoom,
        }),
      });

      const data = (await res.json()) as ExportPackResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Błąd serwera (HTTP ${res.status})`);
      }

      setResult(data);
      setRefreshKey((k) => k + 1);
      onExported?.(data.pack.fileName);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się wygenerować paczki.');
    } finally {
      setIsExporting(false);
    }
  };

  const downloadUrl = result
    ? `${getServerBaseUrl()}/api/packs/${encodeURIComponent(result.pack.fileName)}`
    : null;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 dark:bg-slate-950/60 backdrop-blur-sm p-2.5 sm:p-4">
      <div className="w-full max-w-lg max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
        {/* Nagłówek */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold">Eksport regionu (.mapack)</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Paczka offline na telefon
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition disabled:opacity-40"
            aria-label="Zamknij"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Przewijana zawartość: formularz + lista paczek */}
        <div className="flex-1 overflow-y-auto">
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {/* Zaznaczone współrzędne */}
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="flex items-center gap-1.5 font-medium text-slate-700 dark:text-slate-300">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  Zaznaczony obszar (bbox)
                </span>
                <button
                  type="button"
                  onClick={onRedraw}
                  disabled={isExporting}
                  className="text-emerald-600 hover:text-emerald-700 dark:text-sky-400 dark:hover:text-sky-300 underline underline-offset-2 disabled:opacity-40"
                >
                  Zaznacz ponownie
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                <span>W: {west.toFixed(4)}°</span>
                <span>S: {south.toFixed(4)}°</span>
                <span>E: {east.toFixed(4)}°</span>
                <span>N: {north.toFixed(4)}°</span>
              </div>
            </div>

            {/* Nazwa regionu */}
            <div className="space-y-1.5">
              <label
                htmlFor="pack-name"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Nazwa regionu
              </label>
              <input
                id="pack-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                disabled={isExporting}
                placeholder="np. Tatry Wysokie"
                maxLength={64}
                autoFocus
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
              />
            </div>

            {/* Maksymalny zoom */}
            <div className="space-y-1.5">
              <label
                htmlFor="pack-max-zoom"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Szczegółowość kafelków (maxZoom)
              </label>
              <select
                id="pack-max-zoom"
                value={maxZoom}
                onChange={(e) => setMaxZoom(Number(e.target.value))}
                disabled={isExporting}
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
              >
                {ZOOM_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p
                className={`text-[11px] ${
                  exceedsLimit
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                Szacunkowo kafelków LiDAR (DEM + cień):{' '}
                <strong className="text-slate-800 dark:text-slate-200">
                  {tileEstimate.total.toLocaleString('pl-PL')}
                </strong>{' '}
                (limit: {MAX_TILES_LIMIT.toLocaleString('pl-PL')})
                {exceedsLimit && ' — zmniejsz prostokąt lub obniż zoom.'}
              </p>
            </div>

            {/* Błąd */}
            {error && (
              <div className="flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/40 p-3 text-xs text-red-700 dark:text-red-200">
                <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Sukces */}
            {result && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/40 p-3 space-y-2 text-xs text-emerald-900 dark:text-emerald-100">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-300">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    Gotowe: {result.pack.fileName}
                  </span>
                  <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-200">
                    {result.pack.sizeMB.toFixed(2)} MB
                  </span>
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                  <div>Podkład wektorowy: {result.manifest.layers.basemap ? 'TAK' : 'brak'}</div>
                  <div>Warstwy GeoJSON: {result.manifest.layers.geojson.length}</div>
                  <div>
                    Kafelki DEM: {result.manifest.layers.demTiles?.count ?? 0} • Cień:{' '}
                    {result.manifest.layers.hillshadeTiles?.count ?? 0}
                  </div>
                </div>
                {result.manifest.warnings.length > 0 && (
                  <ul className="pt-1 border-t border-emerald-200 dark:border-emerald-500/30 space-y-0.5 text-[11px] text-amber-700 dark:text-amber-200 list-disc list-inside">
                    {result.manifest.warnings.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                )}
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={result.pack.fileName}
                    className="inline-flex items-center gap-1.5 mt-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Pobierz plik .mapack
                  </a>
                )}
              </div>
            )}

            {/* Przyciski akcji */}
            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={isExporting}
                className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40"
              >
                Zamknij
              </button>
              <button
                type="submit"
                disabled={isExporting || exceedsLimit || !name.trim()}
                className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shadow transition disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {isExporting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Generowanie...
                  </>
                ) : (
                  'Generuj .mapack'
                )}
              </button>
            </div>
          </form>

          {/* Lista zapisanych paczek i kody QR */}
          <div className="border-t border-slate-200 dark:border-slate-800 px-5 py-4 bg-slate-50/80 dark:bg-slate-900/40">
            <PacksList refreshKey={refreshKey} />
          </div>
        </div>
      </div>
    </div>
  );
}
