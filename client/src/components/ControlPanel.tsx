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

export type SourceSelectionMode = 'auto' | MapSourceMode;

export interface ControlPanelProps {
  sourceMode: MapSourceMode;
  sourceSelectionMode: SourceSelectionMode;
  onSourceSelectionModeChange: (mode: SourceSelectionMode) => void;
  activeOfflinePacks: OfflinePackMeta[];
  layers: LayerVisibility;
  onToggleLayer: (layer: keyof LayerVisibility) => void;
  serverStatus: ServerStatus | null;
  serverError: string | null;
  isCheckingServer: boolean;
  onRefreshServer: () => void;
  isOnline: boolean;
  isStandalonePwa: boolean;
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

interface SourceModeSelectorProps {
  sourceMode: MapSourceMode;
  sourceSelectionMode: SourceSelectionMode;
  onSourceSelectionModeChange: (mode: SourceSelectionMode) => void;
  activeOfflinePacks: OfflinePackMeta[];
  onOpenOfflinePacks: () => void;
  isOnline: boolean;
  showPcControls: boolean;
  canUseLocalPc: boolean;
}

function formatPackCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  if (count === 1) return '1 paczka';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
    return `${count} paczki`;
  }
  return `${count} paczek`;
}

export function SourceModeSelector({
  sourceMode,
  sourceSelectionMode,
  onSourceSelectionModeChange,
  activeOfflinePacks,
  onOpenOfflinePacks,
  isOnline,
  showPcControls,
  canUseLocalPc,
}: SourceModeSelectorProps) {
  const isAuto = sourceSelectionMode === 'auto';
  const showLocalPcButton = showPcControls && canUseLocalPc;

  const activeManualMode: MapSourceMode =
    sourceSelectionMode === 'pc-local' && !showLocalPcButton
      ? 'online'
      : sourceSelectionMode === 'auto'
        ? sourceMode
        : sourceSelectionMode;

  const handleToggleAuto = () => {
    if (isAuto) {
      const nextManual: MapSourceMode =
        sourceMode === 'pc-local' && !showLocalPcButton
          ? 'online'
          : sourceMode === 'offline' && activeOfflinePacks.length === 0
            ? 'online'
            : sourceMode;
      onSourceSelectionModeChange(nextManual);
    } else {
      onSourceSelectionModeChange('auto');
    }
  };

  let autoStatusLabel = 'Aktywne: Online';
  let autoDotClass = 'bg-sky-500 dark:bg-sky-400';

  if (sourceMode === 'pc-local') {
    autoStatusLabel = 'Aktywne: Lokalny PC';
    autoDotClass = 'bg-emerald-500 dark:bg-emerald-400';
  } else if (sourceMode === 'offline') {
    autoStatusLabel = `Aktywne: Offline (${formatPackCount(activeOfflinePacks.length)})`;
    autoDotClass = 'bg-emerald-500 dark:bg-emerald-400';
  } else if (!isOnline) {
    autoStatusLabel = 'Brak sieci (brak aktywnych paczek)';
    autoDotClass = 'bg-amber-500 dark:bg-amber-400';
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5" />
          Źródło podkładu
        </span>
      </div>

      {/* Przełącznik trybu automatycznego */}
      <button
        type="button"
        role="switch"
        aria-checked={isAuto}
        onClick={handleToggleAuto}
        className="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 hover:bg-slate-100/80 dark:hover:bg-slate-900/80 transition"
      >
        <span className="text-xs font-medium text-slate-800 dark:text-slate-100">
          Tryb automatyczny
        </span>
        <span
          className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
            isAuto ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
          }`}
        >
          <span
            className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
              isAuto ? 'translate-x-[18px]' : 'translate-x-[3px]'
            }`}
          />
        </span>
      </button>

      {isAuto ? (
        <div className="rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
            <span className={`w-2 h-2 rounded-full shrink-0 ${autoDotClass}`} />
            <span className="truncate">{autoStatusLabel}</span>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
            Automatycznie korzysta z paczek na ich obszarze i bez zasięgu.
          </p>
        </div>
      ) : (
        <div
          className={`grid gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 ${
            showLocalPcButton ? 'grid-cols-3' : 'grid-cols-2'
          }`}
        >
          <button
            type="button"
            onClick={() => onSourceSelectionModeChange('online')}
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
              activeManualMode === 'online'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            Online
          </button>

          {showLocalPcButton && (
            <button
              type="button"
              onClick={() => onSourceSelectionModeChange('pc-local')}
              title="Użyj lokalnego pliku PMTiles z dysku PC (styl alpejski HD)"
              className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
                activeManualMode === 'pc-local'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Server className="w-3.5 h-3.5" />
              Lokalny PC
            </button>
          )}

          <button
            type="button"
            onClick={() => onSourceSelectionModeChange('offline')}
            title={
              activeOfflinePacks.length > 0
                ? `Aktywne paczki offline: ${activeOfflinePacks.length}`
                : 'Wybierz lub zaimportuj paczkę .mapack'
            }
            className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
              activeManualMode === 'offline'
                ? 'bg-emerald-600 text-white shadow-sm'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
            }`}
          >
            <Smartphone className="w-3.5 h-3.5" />
            Offline
          </button>
        </div>
      )}

      {sourceMode === 'offline' && activeOfflinePacks.length > 0 && (
        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-[11px] text-emerald-800 dark:text-emerald-200">
          <span className="truncate">
            {activeOfflinePacks.length === 1
              ? `Aktywna: ${activeOfflinePacks[0].manifest.name}`
              : `Aktywne paczki: ${activeOfflinePacks.length}`}
          </span>
          <button
            type="button"
            onClick={onOpenOfflinePacks}
            className="text-emerald-700 dark:text-emerald-300 underline underline-offset-2 shrink-0 hover:text-emerald-900 dark:hover:text-emerald-100"
          >
            Zarządzaj
          </button>
        </div>
      )}
    </div>
  );
}

export function ControlPanel({
  sourceMode,
  sourceSelectionMode,
  onSourceSelectionModeChange,
  activeOfflinePacks,
  layers,
  onToggleLayer,
  serverStatus,
  serverError,
  isCheckingServer,
  onRefreshServer,
  isOnline,
  isStandalonePwa,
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

  const showPcControls = !isStandalonePwa && Boolean(serverStatus);
  const canUseLocalPc = Boolean(serverStatus?.hasLocalBasemap);
  const valhallaLocal = serverStatus?.valhalla?.mode === 'local';
  const hasTopoHd = Boolean(
    serverStatus?.hasLocalTopoTerrain && serverStatus?.hasLocalVectorTrails
  );
  const hasOfflineVectorTrails = activeOfflinePacks.some((pack) =>
    pack.manifest.layers.geojson.some((entry) => entry.endsWith('topo-trails.geojson'))
  );
  const usingVectorTrails = Boolean(
    (serverStatus?.hasLocalVectorTrails && sourceMode === 'pc-local') ||
      (sourceMode === 'offline' && hasOfflineVectorTrails)
  );
  const hgtCount = serverStatus?.hgtInfo?.fileCount ?? 0;

  const content = (
    <div className={embedded ? 'p-4 space-y-4' : 'p-4 space-y-4'}>
      {/* Status serwera PC (widoczny wyłącznie gdy serwer PC działa i aplikacja nie jest samodzielnym PWA) */}
      {showPcControls && serverStatus ? (
        <div className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-100">
              <span className="w-2 h-2 rounded-full bg-emerald-500 dark:bg-emerald-400" />
              <span>Serwer PC połączony</span>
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
        </div>
      ) : !isStandalonePwa ? (
        <div className="hidden md:block">
          <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="truncate" title={serverError ?? undefined}>
              Serwer PC offline
            </span>
            <button
              type="button"
              onClick={onRefreshServer}
              disabled={isCheckingServer}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-slate-200/70 dark:hover:bg-slate-800 text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white transition disabled:opacity-50 shrink-0"
              title="Sprawdź ponownie połączenie z lokalnym serwerem PC"
            >
              <RefreshCw className={`w-3 h-3 ${isCheckingServer ? 'animate-spin' : ''}`} />
              Odśwież
            </button>
          </div>
        </div>
      ) : null}

      {/* Przełącznik źródła mapy (Tryb automatyczny / ręczny) */}
      <SourceModeSelector
        sourceMode={sourceMode}
        sourceSelectionMode={sourceSelectionMode}
        onSourceSelectionModeChange={onSourceSelectionModeChange}
        activeOfflinePacks={activeOfflinePacks}
        onOpenOfflinePacks={onOpenOfflinePacks}
        isOnline={isOnline}
        showPcControls={showPcControls}
        canUseLocalPc={canUseLocalPc}
      />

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

      {/* Magazyn paczek offline, eksport (tylko z PC) i QR */}
      <div className="space-y-2">
        <button
          type="button"
          onClick={onOpenOfflinePacks}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-emerald-300 dark:border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 hover:bg-emerald-100 dark:hover:bg-emerald-500/25 text-xs font-medium transition"
        >
          <HardDrive className="w-4 h-4" />
          Paczki offline
        </button>

        {showPcControls && (
          <button
            type="button"
            onClick={isSelectingBbox ? onCancelSelectBbox : onStartSelectBbox}
            className={`w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl border text-xs font-medium transition ${
              isSelectingBbox
                ? 'bg-amber-50 border-amber-400 text-amber-800 hover:bg-amber-100 dark:bg-amber-500/20 dark:border-amber-500/60 dark:text-amber-200 dark:hover:bg-amber-500/30'
                : 'bg-sky-50 border-sky-200 text-sky-800 hover:bg-sky-100 dark:bg-sky-500/15 dark:border-sky-500/40 dark:text-sky-200 dark:hover:bg-sky-500/25'
            }`}
          >
            <Smartphone className="w-4 h-4" />
            {isSelectingBbox ? 'Anuluj zaznaczanie obszaru' : 'Eksportuj na telefon (.mapack)'}
          </button>
        )}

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
