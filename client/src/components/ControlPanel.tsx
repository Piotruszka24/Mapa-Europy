import { useState } from 'react';
import {
  Layers,
  Mountain,
  Route,
  Server,
  Globe,
  RefreshCw,
  ChevronUp,
  ChevronDown,
  HardDrive,
  Waves,
  Smartphone,
  Share2,
  Sun,
  Moon,
} from 'lucide-react';
import type { LayerVisibility, MapSourceMode, ServerStatus } from '../types/map';
import type { OfflinePackMeta } from '../services/offlinePackStore';
import type { ThemeMode } from '../hooks/useTheme';

export interface ControlPanelProps {
  sourceMode: MapSourceMode;
  onSourceModeChange: (mode: MapSourceMode) => void;
  activeOfflinePack: OfflinePackMeta | null;
  layers: LayerVisibility;
  onToggleLayer: (layer: keyof LayerVisibility) => void;
  serverStatus: ServerStatus | null;
  serverError: string | null;
  isCheckingServer: boolean;
  onRefreshServer: () => void;
  coords: { lng: number; lat: number; zoom: number };
  isSelectingBbox: boolean;
  onStartSelectBbox: () => void;
  onCancelSelectBbox: () => void;
  onOpenOfflinePacks: () => void;
  onOpenShareApp: () => void;
  theme: ThemeMode;
  onSetTheme: (theme: ThemeMode) => void;
  embedded?: boolean;
}

export function ControlPanel({
  sourceMode,
  onSourceModeChange,
  activeOfflinePack,
  layers,
  onToggleLayer,
  serverStatus,
  serverError,
  isCheckingServer,
  onRefreshServer,
  coords,
  isSelectingBbox,
  onStartSelectBbox,
  onCancelSelectBbox,
  onOpenOfflinePacks,
  onOpenShareApp,
  theme,
  onSetTheme,
  embedded = false,
}: ControlPanelProps) {
  const [expanded, setExpanded] = useState(true);

  const isStandalonePwa = Boolean(serverError?.startsWith('Tryb samodzielny'));
  const canUseLocalPc = Boolean(serverStatus?.hasLocalBasemap);
  const valhallaLocal = serverStatus?.valhalla?.mode === 'local';
  const hasTopoHd = Boolean(
    serverStatus?.hasLocalTopoTerrain && serverStatus?.hasLocalVectorTrails
  );
  const hasOfflineVectorTrails = Boolean(
    activeOfflinePack?.manifest.layers.geojson.some((entry) =>
      entry.endsWith('topo-trails.geojson')
    )
  );
  const usingVectorTrails = Boolean(
    (serverStatus?.hasLocalVectorTrails && sourceMode === 'pc-local') ||
      (sourceMode === 'offline' && hasOfflineVectorTrails)
  );
  const hgtCount = serverStatus?.hgtInfo?.fileCount ?? 0;

  const content = (
    <div className={embedded ? 'p-4 space-y-4' : 'p-4 space-y-4'}>
      {/* Status serwera PC i lokalnych danych */}
      <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
            <span
              className={`w-2 h-2 rounded-full ${
                serverStatus
                  ? 'bg-emerald-500 dark:bg-emerald-400'
                  : isStandalonePwa
                    ? 'bg-slate-400 dark:bg-slate-500'
                    : 'bg-amber-500 dark:bg-amber-400'
              }`}
            />
            <span>
              {serverStatus
                ? 'Serwer PC połączony'
                : isStandalonePwa
                  ? 'Tryb samodzielny PWA'
                  : 'Brak połączenia z PC Hub'}
            </span>
             </div>
          <button
            type="button"
            onClick={onRefreshServer}
            disabled={isCheckingServer}
            className="p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 transition disabled:opacity-50"
            title="Odśwież status serwera PC"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isCheckingServer ? 'animate-spin' : ''}`} />
          </button>
        </div>

        {serverError && (
          <p
            className={`text-[11px] leading-snug ${
              isStandalonePwa
                ? 'text-slate-600 dark:text-slate-300'
                : 'text-amber-700 dark:text-amber-300/90'
            }`}
          >
            {serverError}
          </p>
        )}

        {serverStatus && (
          <>
            <div className="flex flex-wrap gap-1.5 text-[10px] font-medium">
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  serverStatus.hasLocalBasemap
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-300'
                    : 'bg-white border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-500'
                }`}
              >
                Mapa PC: {serverStatus.hasLocalBasemap ? 'OK' : 'Brak'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  hasTopoHd
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-300'
                    : 'bg-white border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-500'
                }`}
              >
                Topo HD: {hasTopoHd ? 'OK' : 'Brak'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  serverStatus.hasLocalDem
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-300'
                    : 'bg-white border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-500'
                }`}
              >
                DEM LiDAR: {serverStatus.hasLocalDem ? 'OK' : 'SRTM'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  serverStatus.hasLocalHillshade
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-300'
                    : 'bg-white border-slate-200 text-slate-400 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-500'
                }`}
              >
                Cień HD: {serverStatus.hasLocalHillshade ? 'OK' : 'Brak'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-full border ${
                  valhallaLocal
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700 dark:bg-emerald-500/15 dark:border-emerald-500/40 dark:text-emerald-300'
                    : 'bg-sky-50 border-sky-200 text-sky-700 dark:bg-sky-500/10 dark:border-sky-500/30 dark:text-sky-300'
                }`}
              >
                Routing: {valhallaLocal ? 'Lokalny PC' : 'Online'}
              </span>
            </div>

            <div className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 shrink-0" />
              {serverStatus.files.length > 0 || hgtCount > 0 ? (
                <span className="truncate">
                  PMTiles:{' '}
                  <strong className="text-slate-800 dark:text-slate-200">
                    {serverStatus.files.length}
                  </strong>
                  {hgtCount > 0 && (
                    <>
                      {' '}
                      • LiDAR .hgt:{' '}
                      <strong className="text-slate-800 dark:text-slate-200">{hgtCount}</strong>
                    </>
                  )}
                </span>
              ) : (
                <span>Wrzuć .pmtiles do server/data/ (npm run data:tatry)</span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Przełącznik źródła mapy */}
      <div className="space-y-1.5">
        <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5" />
          Źródło podkładu
        </label>
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onSourceModeChange('online')}
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
              sourceMode === 'online'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            Online
          </button>
          <button
            type="button"
            onClick={() => canUseLocalPc && onSourceModeChange('pc-local')}
            disabled={!canUseLocalPc}
            title={
              canUseLocalPc
                ? 'Użyj lokalnego pliku PMTiles z dysku PC (styl alpejski HD)'
                : 'Pobierz mapę komendą: npm run data:tatry -w server'
            }
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
              sourceMode === 'pc-local'
                ? 'bg-emerald-600 text-white shadow-sm'
                : canUseLocalPc
                  ? 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  : 'text-slate-400 dark:text-slate-600 cursor-not-allowed'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            Lokalny PC
          </button>
          <button
            type="button"
            onClick={() => onSourceModeChange('offline')}
            title={
              activeOfflinePack
                ? `Użyj paczki offline: ${activeOfflinePack.manifest.name}`
                : 'Wybierz lub zaimportuj paczkę .mapack'
            }
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
              sourceMode === 'offline'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            Offline (Tel.)
          </button>
        </div>

        {sourceMode === 'offline' && activeOfflinePack && (
          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-[11px] text-emerald-800 dark:text-emerald-200">
            <span className="truncate">Aktywna: {activeOfflinePack.manifest.name}</span>
            <button
              type="button"
              onClick={onOpenOfflinePacks}
              className="text-emerald-700 dark:text-emerald-300 underline underline-offset-2 shrink-0 hover:text-emerald-900 dark:hover:text-emerald-100"
            >
              Zmień
            </button>
          </div>
        )}
      </div>

      {/* Warstwy topograficzne */}
      <div className="space-y-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Warstwy topograficzne
        </span>

        <button
          type="button"
          onClick={() => onToggleLayer('trails')}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs font-medium transition ${
            layers.trails
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-slate-950/50 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <span className="flex items-center gap-2">
            <Route className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <span>
              Szlaki{' '}
              <span className="text-[10px] text-slate-500 dark:text-slate-400">
                ({usingVectorTrails ? 'Wektor HD' : 'Waymarked'})
              </span>
            </span>
          </span>
          <span className="text-[10px] uppercase font-semibold">
            {layers.trails ? 'WŁ' : 'WYŁ'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onToggleLayer('contours')}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs font-medium transition ${
            layers.contours
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-slate-950/50 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <span className="flex items-center gap-2">
            <Waves className="w-4 h-4 text-orange-500 dark:text-orange-300" />
            Warstwice wektorowe (HD)
          </span>
          <span className="text-[10px] uppercase font-semibold">
            {layers.contours ? 'WŁ' : 'WYŁ'}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onToggleLayer('hillshade')}
          className={`w-full flex items-center justify-between px-3 py-2 rounded-xl border text-xs font-medium transition ${
            layers.hillshade
              ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200'
              : 'bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900 dark:bg-slate-950/50 dark:border-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          <span className="flex items-center gap-2">
            <Mountain className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            Cieniowanie terenu (Hillshade)
          </span>
          <span className="text-[10px] uppercase font-semibold">
            {layers.hillshade ? 'WŁ' : 'WYŁ'}
          </span>
        </button>
      </div>

      {/* Magazyn paczek offline i eksport */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={onOpenOfflinePacks}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-xs font-medium transition"
        >
          <HardDrive className="w-4 h-4" />
          Paczki offline
        </button>

        <button
          type="button"
          disabled={!serverStatus}
          onClick={isSelectingBbox ? onCancelSelectBbox : onStartSelectBbox}
          className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition disabled:opacity-40 disabled:cursor-not-allowed ${
            isSelectingBbox
              ? 'bg-amber-50 border-amber-400 text-amber-800 hover:bg-amber-100 dark:bg-amber-500/20 dark:border-amber-500/60 dark:text-amber-200 dark:hover:bg-amber-500/30'
              : 'bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100 dark:bg-sky-500/15 dark:border-sky-500/40 dark:text-sky-200 dark:hover:bg-sky-500/25'
          }`}
        >
          <Smartphone className="w-4 h-4" />
          {isSelectingBbox ? 'Anuluj zaznaczanie obszaru' : 'Eksportuj na telefon (.mapack)'}
        </button>

        <button
          type="button"
          onClick={onOpenShareApp}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition"
        >
          <Share2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          Udostępnij aplikację (QR)
        </button>

      </div>

      {/* Motyw interfejsu */}
      <div className="space-y-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          Motyw interfejsu
        </span>
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => onSetTheme('light')}
            className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition ${
              theme === 'light'
                ? 'bg-white text-slate-900 shadow-sm border border-slate-200'
                : 'text-slate-500 hover:text-slate-200'
            }`}
          >
            <Sun className="w-3.5 h-3.5 text-amber-500" />
            Jasny
          </button>
          <button
            type="button"
            onClick={() => onSetTheme('dark')}
            className={`flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-xs font-medium transition ${
              theme === 'dark'
                ? 'bg-slate-800 text-white shadow-sm border border-slate-700'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Moon className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-300" />
            Ciemny
          </button>
        </div>
      </div>

      {/* Współrzędne środka mapy */}
      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
        <span>
          {coords.lat.toFixed(4)}°N, {coords.lng.toFixed(4)}°E
        </span>
        <span>z{coords.zoom.toFixed(1)}</span>
      </div>
    </div>
  );

  if (embedded) {
    return content;
  }

  return (
    <div className="absolute top-3 left-3 z-10 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-2xl text-slate-900 dark:text-slate-100">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Mountain className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          <div>
            <h1 className="text-sm font-semibold leading-tight">EuroMap Topo</h1>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">PC Hub + PWA • Europa</p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 transition"
          aria-label={expanded ? 'Zwiń panel' : 'Rozwiń panel'}
        >
          {expanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {expanded && content}
    </div>
  );
}
