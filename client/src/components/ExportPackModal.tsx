import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Crop,
  Download,
  Layers,
  Loader2,
  Map as MapIcon,
  MapPin,
  Mountain,
  Search,
  Smartphone,
  X,
} from 'lucide-react';
import { getServerBaseUrl } from '../services/serverApi';
import { PRESET_REGIONS, type PresetRegion } from '../data/presetRegions';
import { PacksList } from './PacksList';

type BboxTuple = [number, number, number, number]; // [west, south, east, north]
type ExportTab = 'presets' | 'custom';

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
  bbox: BboxTuple | null;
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

function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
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
  const [activeTab, setActiveTab] = useState<ExportTab>(bbox ? 'custom' : 'presets');
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  const [name, setName] = useState('');
  const [maxZoom, setMaxZoom] = useState<number>(13);
  const [includeDem, setIncludeDem] = useState(true);
  const [includeHillshade, setIncludeHillshade] = useState(true);

  const [isExporting, setIsExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ExportPackResponse | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const lastAutoNameRef = useRef('');

  useEffect(() => {
    if (bbox) {
      setActiveTab('custom');
      setError(null);
      setResult(null);
    }
  }, [bbox]);

  const selectedPreset = useMemo(
    () => PRESET_REGIONS.find((region) => region.id === selectedPresetId) ?? null,
    [selectedPresetId]
  );

  const activeBbox: BboxTuple | null =
    activeTab === 'presets' ? (selectedPreset?.bbox ?? null) : bbox;

  const { mountainRegions, adminRegions } = useMemo(() => {
    const query = normalizeSearch(searchQuery);
    const filtered = query
      ? PRESET_REGIONS.filter(
          (region) =>
            normalizeSearch(region.name).includes(query) ||
            normalizeSearch(region.description).includes(query)
        )
      : PRESET_REGIONS;

    return {
      mountainRegions: filtered.filter((r) => r.category === 'mountains'),
      adminRegions: filtered.filter((r) => r.category === 'region'),
    };
  }, [searchQuery]);

  const layerCounts = useMemo(() => {
    if (!activeBbox) return { dem: 0, hs: 0 };
    return {
      dem: countTilesInRange(activeBbox, MIN_ZOOM, Math.min(maxZoom, DEM_MAX_ZOOM)),
      hs: countTilesInRange(activeBbox, MIN_ZOOM, Math.min(maxZoom, HS_MAX_ZOOM)),
    };
  }, [activeBbox, maxZoom]);

  const tileEstimate = useMemo(() => {
    const dem = includeDem ? layerCounts.dem : 0;
    const hs = includeHillshade ? layerCounts.hs : 0;
    return { dem, hs, total: dem + hs };
  }, [layerCounts, includeDem, includeHillshade]);

  const exceedsLimit = tileEstimate.total > MAX_TILES_LIMIT;

  const handleSelectPreset = (region: PresetRegion) => {
    if (isExporting) return;
    setSelectedPresetId(region.id);
    setMaxZoom(region.recommendedMaxZoom);
    setError(null);
    setResult(null);

    if (name.trim() === '' || name === lastAutoNameRef.current) {
      setName(region.name);
      lastAutoNameRef.current = region.name;
    }
  };

  const handleSubmit = async (ev: FormEvent) => {
    ev.preventDefault();
    const trimmed = name.trim();
    if (!activeBbox) {
      setError(
        activeTab === 'presets'
          ? 'Wybierz region z listy lub przełącz na zakładkę „Własny prostokąt”.'
          : 'Zaznacz prostokąt na mapie przed wygenerowaniem paczki.'
      );
      return;
    }
    if (!trimmed) {
      setError('Wpisz nazwę regionu (np. Tatry Wysokie).');
      return;
    }
    if (exceedsLimit) {
      setError(
        `Wybrany obszar przekracza limit ${MAX_TILES_LIMIT.toLocaleString('pl-PL')} kafelków. Obniż maxZoom lub odznacz cieniowanie HD / DEM.`
      );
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
          bbox: activeBbox,
          minZoom: MIN_ZOOM,
          maxZoom,
          includeDem,
          includeHillshade,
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

  const renderPresetCard = (region: PresetRegion) => {
    const isSelected = selectedPresetId === region.id;
    return (
      <button
        key={region.id}
        type="button"
        onClick={() => handleSelectPreset(region)}
        disabled={isExporting}
        className={`w-full text-left rounded-xl border px-3 py-2.5 transition disabled:opacity-50 ${
          isSelected
            ? 'bg-emerald-50 border-emerald-500 ring-1 ring-emerald-500/30 dark:bg-emerald-500/15 dark:border-emerald-400'
            : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50 dark:bg-slate-950/70 dark:border-slate-800 dark:hover:border-slate-700 dark:hover:bg-slate-900'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <span
            className={`text-xs font-semibold leading-snug ${
              isSelected
                ? 'text-emerald-900 dark:text-emerald-200'
                : 'text-slate-800 dark:text-slate-100'
            }`}
          >
            {region.name}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
              z{region.recommendedMaxZoom}
            </span>
            {isSelected && (
              <span className="w-4 h-4 rounded-full bg-emerald-600 text-white flex items-center justify-center">
                <Check className="w-2.5 h-2.5" />
              </span>
            )}
          </div>
        </div>
        <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 leading-snug line-clamp-2">
          {region.description}
        </p>
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 dark:bg-slate-950/60 backdrop-blur-sm p-2.5 sm:p-4">
      <div className="w-full max-w-xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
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

        {/* Zakładki */}
        <div className="shrink-0 grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => {
              setActiveTab('presets');
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition disabled:opacity-50 ${
              activeTab === 'presets'
                ? 'border-emerald-600 text-emerald-700 bg-white dark:bg-slate-900 dark:text-emerald-300'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            Gotowe regiony
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => {
              setActiveTab('custom');
              setError(null);
            }}
            className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition disabled:opacity-50 ${
              activeTab === 'custom'
                ? 'border-emerald-600 text-emerald-700 bg-white dark:bg-slate-900 dark:text-emerald-300'
                : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Crop className="w-3.5 h-3.5" />
            Własny prostokąt
          </button>
        </div>

        {/* Przewijana zawartość: formularz + lista paczek */}
        <div className="flex-1 overflow-y-auto">
          <form onSubmit={handleSubmit} className="p-5 space-y-4">
            {/* Wybór obszaru */}
            {activeTab === 'presets' ? (
              <div className="space-y-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    disabled={isExporting}
                    placeholder="Szukaj pasma lub województwa (np. Tatry, Śnieżka)..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
                  />
                </div>

                <div className="max-h-56 overflow-y-auto pr-1 space-y-3">
                  {mountainRegions.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <Mountain className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Pasma górskie ({mountainRegions.length})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {mountainRegions.map(renderPresetCard)}
                      </div>
                    </div>
                  )}

                  {adminRegions.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <Layers className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        Województwa / regiony ({adminRegions.length})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {adminRegions.map(renderPresetCard)}
                      </div>
                    </div>
                  )}

                  {mountainRegions.length === 0 && adminRegions.length === 0 && (
                    <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      Brak regionów pasujących do wyszukiwania.
                    </p>
                  )}
                </div>

                {selectedPreset && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-emerald-50/70 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 px-3 py-2 text-[11px] text-emerald-900 dark:text-emerald-200">
                    <span className="flex items-center gap-1.5 font-medium">
                      <MapPin className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      Wybrano: <strong>{selectedPreset.name}</strong>
                    </span>
                    <span className="font-mono text-[10px] text-emerald-800/80 dark:text-emerald-300/80">
                      {selectedPreset.bbox[0].toFixed(2)}°–{selectedPreset.bbox[2].toFixed(2)}°E,{' '}
                      {selectedPreset.bbox[1].toFixed(2)}°–{selectedPreset.bbox[3].toFixed(2)}°N
                    </span>
                  </div>
                )}
              </div>
            ) : bbox ? (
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
                  <span>W: {bbox[0].toFixed(4)}°</span>
                  <span>S: {bbox[1].toFixed(4)}°</span>
                  <span>E: {bbox[2].toFixed(4)}°</span>
                  <span>N: {bbox[3].toFixed(4)}°</span>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/50 p-5 text-center space-y-3">
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Nie zaznaczono jeszcze własnego prostokąta na mapie.
                </p>
                <button
                  type="button"
                  onClick={onRedraw}
                  disabled={isExporting}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-xs font-semibold text-white shadow-sm transition disabled:opacity-50"
                >
                  <Crop className="w-4 h-4" />
                  Zaznacz prostokąt na mapie
                </button>
              </div>
            )}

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
                className="w-full px-3 py-2 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 disabled:opacity-50"
              />
            </div>

            {/* Warstwy rzeźby terenu (opcjonalne dla dużych obszarów) */}
            <div className="space-y-2">
              <span className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Warstwy rzeźby terenu (LiDAR)
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/70 transition">
                  <input
                    type="checkbox"
                    checked={includeDem}
                    onChange={(e) => setIncludeDem(e.target.checked)}
                    disabled={isExporting}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-emerald-600"
                  />
                  <span className="text-xs leading-snug">
                    <span className="font-medium text-slate-800 dark:text-slate-100 block">
                      Dane wysokościowe DEM (warstwice)
                    </span>
                    {activeBbox && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        ~{layerCounts.dem.toLocaleString('pl-PL')} kafelków
                      </span>
                    )}
                  </span>
                </label>

                <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 px-3 py-2.5 cursor-pointer hover:bg-slate-100/70 dark:hover:bg-slate-900/70 transition">
                  <input
                    type="checkbox"
                    checked={includeHillshade}
                    onChange={(e) => setIncludeHillshade(e.target.checked)}
                    disabled={isExporting}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-emerald-600"
                  />
                  <span className="text-xs leading-snug">
                    <span className="font-medium text-slate-800 dark:text-slate-100 block">
                      Cieniowanie terenu HD (Hillshade)
                    </span>
                    {activeBbox && (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                        ~{layerCounts.hs.toLocaleString('pl-PL')} kafelków
                      </span>
                    )}
                  </span>
                </label>
              </div>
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

              {activeBbox ? (
                includeDem || includeHillshade ? (
                  <p
                    className={`text-[11px] leading-snug ${
                      exceedsLimit
                        ? 'text-amber-700 dark:text-amber-300'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Szacunkowo kafelków LiDAR:{' '}
                    <strong className="text-slate-800 dark:text-slate-200">
                      {tileEstimate.total.toLocaleString('pl-PL')}
                    </strong>{' '}
                    (limit: {MAX_TILES_LIMIT.toLocaleString('pl-PL')})
                    {exceedsLimit &&
                      ' — zmniejsz obszar, obniż maxZoom lub odznacz cieniowanie HD / DEM.'}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Zostanie zapisany sam podkład wektorowy i warstwy GeoJSON (bez kafelków DEM i
                    cieniowania HD).
                  </p>
                )
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Wybierz region z listy lub zaznacz prostokąt, aby oszacować liczbę kafelków.
                </p>
              )}
            </div>

            {/* Notatka o łączeniu paczek */}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 px-3 py-2">
              Paczki gotowych regionów i własne prostokąty łączą się ze sobą na telefonie po
              włączeniu ich w oknie <strong className="text-slate-700 dark:text-slate-300">Paczki offline</strong>.
            </p>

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
                disabled={isExporting || !activeBbox || exceedsLimit || !name.trim()}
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
