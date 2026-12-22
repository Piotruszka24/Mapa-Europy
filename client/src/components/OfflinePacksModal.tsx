import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Crosshair,
  HardDrive,
  Loader2,
  Share2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteOfflinePack,
  exportOfflinePackFile,
  importPackFile,
  listOfflinePacks,
  type ImportPackProgress,
  type OfflinePackMeta,
} from '../services/offlinePackStore';
import { precacheOfflineFonts } from '../map/styles';

interface OfflinePacksModalProps {
  onClose: () => void;
  activePackIds: string[];
  onTogglePack: (packId: string) => void;
  onFocusPack: (packId: string) => void;
  onPacksChanged?: () => void;
}

function formatSizeMB(sizeBytes: number): string {
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('pl-PL', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export function OfflinePacksModal({
  onClose,
  activePackIds,
  onTogglePack,
  onFocusPack,
  onPacksChanged,
}: OfflinePacksModalProps) {
  const [packs, setPacks] = useState<OfflinePackMeta[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isImporting, setIsImporting] = useState(false);
  const [progress, setProgress] = useState<ImportPackProgress | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [sharingState, setSharingState] = useState<{ id: string; percent: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isBusy = isImporting || deletingId !== null || sharingState !== null;

  const activeSet = useMemo(() => new Set(activePackIds), [activePackIds]);

  const activeSummary = useMemo(() => {
    const active = packs.filter((p) => activeSet.has(p.id));
    const totalBytes = active.reduce((sum, p) => sum + p.sizeBytes, 0);
    return { count: active.length, totalBytes };
  }, [packs, activeSet]);

  const loadPacks = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const items = await listOfflinePacks();
      setPacks(items);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Nie udało się odczytać zapisanych paczek offline.'
      );
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPacks();
  }, [loadPacks]);

  const handlePickFile = () => {
    if (isBusy) return;
    fileInputRef.current?.click();
  };

  const handleFileChange = async (ev: ChangeEvent<HTMLInputElement>) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;

    setIsImporting(true);
    setError(null);
    setSuccessMessage(null);
    setProgress({ phase: 'reading', processed: 0, total: 1, percent: 5, currentFile: file.name });

    try {
      const imported = await importPackFile(file, (nextProgress) => {
        setProgress(nextProgress);
      });

      setPacks((prev) => [imported, ...prev]);
      setSuccessMessage(
        `Zaimportowano paczkę „${imported.manifest.name}” (${formatSizeMB(imported.sizeBytes)}).`
      );
      onPacksChanged?.();

      if (navigator.onLine) {
        void precacheOfflineFonts();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się zaimportować paczki.');
    } finally {
      setIsImporting(false);
      setProgress(null);
    }
  };

  const handleShare = async (pack: OfflinePackMeta) => {
    if (isBusy) return;

    setSharingState({ id: pack.id, percent: 0 });
    setError(null);
    setSuccessMessage(null);

    try {
      const file = await exportOfflinePackFile(pack.id, (percent) => {
        setSharingState({
          id: pack.id,
          percent: Math.max(0, Math.min(100, Math.round(percent))),
        });
      });

      const canNativeShare =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [file] });

      if (canNativeShare) {
        try {
          await navigator.share({
            files: [file],
            title: pack.manifest.name,
            text: 'Paczka mapy offline EuroMap',
          });
          setSuccessMessage(`Udostępniono paczkę „${pack.manifest.name}”.`);
        } catch (shareErr) {
          if (!isAbortError(shareErr)) {
            setError(
              'Ta przeglądarka blokuje bezpośrednie udostępnianie plików .mapack. Plik nie został automatycznie zapisany w Pobranych.'
            );
          }
        }
      } else {
        const objectUrl = URL.createObjectURL(file);
        const link = document.createElement('a');
        link.href = objectUrl;
        link.download = file.name;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);

        setSuccessMessage(
          `Zapisano plik „${file.name}” — możesz go teraz przesłać znajomemu ręcznie.`
        );
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Nie udało się przygotować paczki do wysłania.'
      );
    } finally {
      setSharingState(null);
    }
  };

  const handleDelete = async (pack: OfflinePackMeta) => {
    if (isBusy) return;
    const confirmed = window.confirm(
      `Usunąć paczkę offline „${pack.manifest.name}” (${formatSizeMB(pack.sizeBytes)}) z pamięci urządzenia?`
    );
    if (!confirmed) return;

    setDeletingId(pack.id);
    setError(null);
    setSuccessMessage(null);

    try {
      await deleteOfflinePack(pack.id);
      setPacks((prev) => prev.filter((item) => item.id !== pack.id));
      onPacksChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nie udało się usunąć paczki.');
    } finally {
      setDeletingId(null);
    }
  };

  const progressLabel =
    progress?.phase === 'reading'
      ? `Otwieranie archiwum ${progress.currentFile ?? ''}...`
      : progress?.phase === 'saving'
        ? `Zapisywanie plików: ${progress.processed} / ${progress.total}`
        : 'Kończenie importu...';

  const headerSubtitle = isLoading
    ? 'Mapy zapisane w pamięci tego urządzenia'
    : activeSummary.count > 0
      ? `Aktywne: ${activeSummary.count} • ${formatSizeMB(activeSummary.totalBytes)}`
      : 'Mapy zapisane w pamięci tego urządzenia • brak aktywnych';

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/40 dark:bg-slate-950/60 backdrop-blur-sm p-2.5 sm:p-4">
      <div className="w-full max-w-lg max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100 overflow-hidden">
        {/* Nagłówek */}
        <div className="shrink-0 flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5 min-w-0">
            <HardDrive className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-semibold">Paczki offline ({packs.length})</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {headerSubtitle}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting || sharingState !== null}
            className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 transition disabled:opacity-40 shrink-0"
            aria-label="Zamknij"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Przewijana zawartość */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Przycisk importu */}
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".mapack,.zip,application/zip,application/octet-stream"
              onChange={(e) => void handleFileChange(e)}
              disabled={isBusy}
              className="hidden"
            />
            <button
              type="button"
              onClick={handlePickFile}
              disabled={isBusy}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white shadow transition disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {isImporting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Importowanie...
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Importuj plik .mapack / .mapack.zip
                </>
              )}
            </button>
            <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
              Możesz włączyć kilka paczek naraz — regiony i własne prostokąty połączą się
              automatycznie (mniejsza paczka ma pierwszeństwo na styku).
            </p>

            {/* Pasek postępu */}
            {isImporting && progress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] text-slate-700 dark:text-slate-300">
                  <span className="truncate pr-2">{progressLabel}</span>
                  <span className="font-mono shrink-0">{progress.percent}%</span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-150"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Komunikat błędu */}
          {error && (
            <div className="flex items-start gap-2 rounded-xl bg-red-50 dark:bg-red-500/15 border border-red-200 dark:border-red-500/40 p-3 text-xs text-red-700 dark:text-red-200">
              <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Komunikat sukcesu */}
          {successMessage && (
            <div className="flex items-start gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 border border-emerald-200 dark:border-emerald-500/40 p-3 text-xs text-emerald-800 dark:text-emerald-100">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>{successMessage}</span>
            </div>
          )}

          {/* Lista zapisanych paczek */}
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-500 dark:text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              Wczytywanie zapisanych paczek...
            </div>
          ) : packs.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 py-6 px-4 text-center text-xs text-slate-500">
              Brak zapisanych paczek offline. Kliknij przycisk powyżej i wskaż pobrany plik{' '}
              <span className="font-mono">.mapack</span>.
            </p>
          ) : (
            <ul className="space-y-2.5">
              {packs.map((pack) => {
                const { manifest } = pack;
                const isDeleting = deletingId === pack.id;
                const isSharing = sharingState?.id === pack.id;
                const isActive = activeSet.has(pack.id);
                const demCount = manifest.layers.demTiles?.count ?? 0;
                const hsCount = manifest.layers.hillshadeTiles?.count ?? 0;

                return (
                  <li
                    key={pack.id}
                    className={`rounded-xl border p-3.5 space-y-2.5 ${
                      isActive
                        ? 'bg-emerald-50/80 border-emerald-500/50 dark:bg-emerald-500/10 dark:border-emerald-500/50'
                        : 'bg-slate-50/70 border-slate-200 dark:bg-slate-950/70 dark:border-slate-800'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                            {manifest.name}
                          </span>
                          {isActive && (
                            <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 text-[10px] font-medium dark:text-emerald-300 shrink-0">
                              Aktywna
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                          {formatSizeMB(pack.sizeBytes)} • {formatDate(pack.importedAt)}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => onTogglePack(pack.id)}
                          disabled={isBusy}
                          aria-pressed={isActive}
                          title={isActive ? 'Wyłącz tę paczkę z mapy' : 'Włącz tę paczkę na mapie'}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition disabled:opacity-40 ${
                            isActive
                              ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700 dark:border-emerald-500'
                              : 'bg-white border-emerald-500/50 text-emerald-700 hover:bg-emerald-50 dark:bg-slate-900 dark:border-emerald-500/40 dark:text-emerald-300 dark:hover:bg-emerald-500/15'
                          }`}
                        >
                          {isActive && <Check className="w-3.5 h-3.5" />}
                          {isActive ? 'Aktywna' : 'Włącz'}
                        </button>

                        {isActive && (
                          <button
                            type="button"
                            onClick={() => onFocusPack(pack.id)}
                            disabled={isBusy}
                            className="p-1.5 rounded-lg bg-white border border-sky-200 text-sky-700 hover:bg-sky-50 dark:bg-slate-900 dark:border-sky-500/40 dark:text-sky-300 dark:hover:bg-sky-500/20 transition disabled:opacity-40"
                            title={`Pokaż „${manifest.name}” na mapie`}
                            aria-label={`Pokaż ${manifest.name} na mapie`}
                          >
                            <Crosshair className="w-3.5 h-3.5" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => void handleShare(pack)}
                          disabled={isBusy}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-medium border bg-white border-slate-200 text-slate-700 hover:bg-slate-100 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800 transition disabled:opacity-40"
                          title={`Udostępnij ${manifest.fileName}`}
                        >
                          {isSharing ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              <span className="font-mono">{sharingState.percent}%</span>
                            </>
                          ) : (
                            <>
                              <Share2 className="w-3.5 h-3.5" />
                              Udostępnij
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleDelete(pack)}
                          disabled={isBusy}
                          className="p-1.5 rounded-lg bg-white border border-slate-200 text-rose-600 hover:bg-rose-50 hover:border-rose-300 dark:bg-slate-900 dark:border-slate-700 dark:text-rose-300 dark:hover:bg-rose-500/20 dark:hover:border-rose-500/40 transition disabled:opacity-40"
                          title={`Usuń ${manifest.name}`}
                          aria-label={`Usuń ${manifest.name}`}
                        >
                          {isDeleting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600 dark:text-slate-300">
                      <span>Podkład: {manifest.layers.basemap ? 'TAK' : 'brak'}</span>
                      <span>GeoJSON: {manifest.layers.geojson.length}</span>
                      <span>
                        DEM: {demCount} • Cień: {hsCount}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400">
                        z{manifest.minZoom}–z{manifest.maxZoom}
                      </span>
                    </div>

                    {manifest.warnings.length > 0 && (
                      <ul className="pt-1.5 border-t border-slate-200 dark:border-slate-800 space-y-0.5 text-[11px] text-amber-700 dark:text-amber-200 list-disc list-inside">
                        {manifest.warnings.map((warning) => (
                          <li key={warning}>{warning}</li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Stopka */}
        <div className="shrink-0 flex justify-end px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
          <button
            type="button"
            onClick={onClose}
            disabled={isImporting || sharingState !== null}
            className="px-4 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition disabled:opacity-40"
          >
            Zamknij
          </button>
        </div>
      </div>
    </div>
  );
}
