import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bookmark,
  Car,
  Clock,
  Download,
  Footprints,
  Navigation,
  Ruler,
  Trash2,
  TrendingUp,
  Upload,
} from 'lucide-react';
import {
  deleteSavedRoute,
  listSavedRoutes,
  saveRoute,
  type SavedRoute,
} from '../services/savedRoutesStore';
import { downloadGpxFile, exportRouteToGpx, parseGpxFile } from '../services/gpxUtils';
import { analyzeRoute } from '../services/routeAnalysis';

export interface SavedRoutesPanelProps {
  refreshKey: number;
  onOpenRoute: (saved: SavedRoute) => void;
}

function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatDuration(seconds: number): string {
  const totalMin = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  return `${h} h ${m.toString().padStart(2, '0')} min`;
}

export function SavedRoutesPanel({ refreshKey, onOpenRoute }: SavedRoutesPanelProps) {
  const [routes, setRoutes] = useState<SavedRoute[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadRoutes = useCallback(async () => {
    setIsLoading(true);
    try {
      const items = await listSavedRoutes();
      setRoutes(items);
    } catch {
      setError('Nie udało się wczytać zapisanych tras.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadRoutes();
  }, [loadRoutes, refreshKey]);

  const handleImportGpx = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setError(null);
    try {
      const xmlText = await file.text();
      const parsed = parseGpxFile(xmlText, file.name);
      const analysis = analyzeRoute(parsed.route);

      const saved = await saveRoute({
        name: parsed.name,
        profile: parsed.route.profile,
        waypoints: parsed.waypoints,
        route: parsed.route,
        summary: {
          distanceM: analysis.totalDistanceM,
          durationSec: analysis.durationSec,
          ascendM: analysis.totalAscendM,
          descendM: analysis.totalDescendM,
        },
      });

      await loadRoutes();
      onOpenRoute(saved);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zaimportować pliku GPX.');
    }
  };

  const handleDelete = async (saved: SavedRoute) => {
    if (!window.confirm(`Usunąć zapisaną trasę „${saved.name}”?`)) return;
    setError(null);
    try {
      await deleteSavedRoute(saved.id);
      setRoutes((prev) => prev.filter((item) => item.id !== saved.id));
    } catch {
      setError('Nie udało się usunąć trasy.');
    }
  };

  const handleExport = (saved: SavedRoute) => {
    const xml = exportRouteToGpx(saved.name, saved.route, saved.waypoints);
    downloadGpxFile(saved.name, xml);
  };

  return (
    <div className="p-4 space-y-3">
      <input
        ref={fileInputRef}
        type="file"
        accept=".gpx,application/gpx+xml,application/xml,text/xml"
        onChange={(e) => void handleImportGpx(e)}
        className="hidden"
      />

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm transition"
      >
        <Upload className="w-4 h-4" />
        Importuj plik .gpx
      </button>

      {error && (
        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-[11px] text-rose-700 dark:text-rose-200">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600 dark:text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {isLoading ? (
        <p className="text-center text-xs text-slate-500 dark:text-slate-400 py-6">
          Wczytywanie tras...
        </p>
      ) : routes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 p-6 text-center space-y-1.5">
          <Bookmark className="w-6 h-6 text-slate-400 dark:text-slate-500 mx-auto" />
          <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Brak zapisanych tras
          </p>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Wyznacz trasę w planerze i kliknij „Zapisz” albo zaimportuj gotowy plik .gpx.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {routes.map((saved) => (
            <div
              key={saved.id}
              className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {saved.name}
                  </h3>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 flex items-center gap-1.5">
                    {saved.profile === 'car' ? (
                      <Car className="w-3 h-3 text-blue-500" />
                    ) : (
                      <Footprints className="w-3 h-3 text-emerald-500" />
                    )}
                    <span>{new Date(saved.createdAt).toLocaleDateString('pl-PL')}</span>
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                <span className="inline-flex items-center gap-1">
                  <Ruler className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                  {formatDistance(saved.summary.distanceM)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3 text-sky-600 dark:text-sky-400" />
                  {formatDuration(saved.summary.durationSec)}
                </span>
                <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-300">
                  <TrendingUp className="w-3 h-3" />+{saved.summary.ascendM} m
                </span>
              </div>

              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() => onOpenRoute(saved)}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold transition"
                >
                  <Navigation className="w-3.5 h-3.5" />
                  Otwórz
                </button>
                <button
                  type="button"
                  onClick={() => handleExport(saved)}
                  title="Eksportuj do pliku .gpx"
                  className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  GPX
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(saved)}
                  title="Usuń trasę"
                  aria-label="Usuń trasę"
                  className="p-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-600 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/20 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
