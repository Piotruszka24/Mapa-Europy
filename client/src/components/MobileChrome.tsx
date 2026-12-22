import { useEffect, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Bookmark,
  Car,
  ChevronUp,
  Footprints,
  Globe,
  HardDrive,
  Layers,
  Loader2,
  LocateFixed,
  Maximize2,
  Menu,
  Mountain,
  Route,
  Search,
  Server,
  Smartphone,
  Waves,
  X,
} from 'lucide-react';
import { ControlPanel, type ControlPanelProps } from './ControlPanel';
import { RoutePanel, type RoutePanelProps } from './RoutePanel';
import { MobileBottomSheet, type SheetSnap } from './MobileBottomSheet';
import { PlaceDetailsCard } from './PlaceDetailsCard';
import type { SelectedPlace } from '../types/map';

type OverlaySheet = 'none' | 'layers' | 'menu';
type MenuTab = 'map' | 'saved';

interface MobileChromeProps {
  routePanelProps: Omit<RoutePanelProps, 'embedded'>;
  controlPanelProps: Omit<ControlPanelProps, 'embedded'>;
  isRouteStatsOpen: boolean;
  isGpsActive: boolean;
  onTriggerGps: () => void;
  selectedPlace: SelectedPlace | null;
  onClosePlace: () => void;
  onAddPlaceToRoute: (place: SelectedPlace) => void;
  onSetPlaceAsStart: (place: SelectedPlace) => void;

}

function formatDistance(meters: number): string {
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1).replace('.', ',')} km`;
}

function formatDuration(seconds: number): string {
  const totalMin = Math.max(1, Math.round(seconds / 60));
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  return `${h}:${m.toString().padStart(2, '0')} g`;
}

export function MobileChrome({
  routePanelProps,
  controlPanelProps,
  isRouteStatsOpen,
  isGpsActive,
  onTriggerGps,
  selectedPlace,
  onClosePlace,
  onAddPlaceToRoute,
  onSetPlaceAsStart,

}: MobileChromeProps) {
  const [overlaySheet, setOverlaySheet] = useState<OverlaySheet>('none');
  const [menuTab, setMenuTab] = useState<MenuTab>('map');
  const [routeSnap, setRouteSnap] = useState<SheetSnap>('peek');
  const [routePeekHeight, setRoutePeekHeight] = useState(0);
  const [placeSheetHeight, setPlaceSheetHeight] = useState(0);
  const [isMobileInlineStatsOpen, setIsMobileInlineStatsOpen] = useState(false);
  const [isSearchNoticeOpen, setIsSearchNoticeOpen] = useState(false);
  const [gpsNotice, setGpsNotice] = useState<string | null>(null);

  const {
    profile,
    onProfileChange,
    waypoints,
    route,
    analysis,
    isRouting,
    routingError,
    onClearRoute,
    onFitRoute,
    onToggleStats,
  } = routePanelProps;

  const hasRouteOrWaypoints = Boolean(route || waypoints.length > 0);
  const hasAnalysis = Boolean(analysis && analysis.totalDistanceM > 0);
   const showPlaceSheet = overlaySheet === 'none' && Boolean(selectedPlace) && !isRouteStatsOpen;
  const showRouteSheet =
    overlaySheet === 'none' && !showPlaceSheet && hasRouteOrWaypoints && !isRouteStatsOpen;


  // Reset stanu karty po wyczyszczeniu trasy
  useEffect(() => {
    if (!hasRouteOrWaypoints) {
      setRouteSnap('peek');
      setRoutePeekHeight(0);
      setIsMobileInlineStatsOpen(false);
    }
  }, [hasRouteOrWaypoints]);

  // Ukryj ostrzeżenie GPS, gdy lokalizacja zadziała
  useEffect(() => {
    if (isGpsActive) {
      setGpsNotice(null);
    }
  }, [isGpsActive]);

  const openOverlaySheet = (next: OverlaySheet) => {
    setIsSearchNoticeOpen(false);
    setGpsNotice(null);
    setOverlaySheet((prev) => (prev === next ? 'none' : next));
  };

  const handleGpsClick = () => {
    setIsSearchNoticeOpen(false);
    if (typeof window !== 'undefined' && !window.isSecureContext) {
      setGpsNotice(
        'GPS wymaga HTTPS lub dodania tego adresu w chrome://flags/#unsafely-treat-insecure-origin-as-secure.'
      );
    } else {
      setGpsNotice(null);
    }
    onTriggerGps();
  };

  const handleOpenElevationProfile = () => {
    setOverlaySheet('none');
    setRouteSnap('peek');
    if (!isRouteStatsOpen) {
      onToggleStats();
    }
  };

  const wrappedControlPanelProps: Omit<ControlPanelProps, 'embedded'> = {
    ...controlPanelProps,
    onOpenOfflinePacks: () => {
      setOverlaySheet('none');
      controlPanelProps.onOpenOfflinePacks();
    },
    onStartSelectBbox: () => {
      setOverlaySheet('none');
      controlPanelProps.onStartSelectBbox();
    },
    onOpenShareApp: () => {
      setOverlaySheet('none');
      controlPanelProps.onOpenShareApp();
    },

  };


  const canUseLocalPc = Boolean(controlPanelProps.serverStatus?.hasLocalBasemap);
  const hasOfflineVectorTrails = Boolean(
    controlPanelProps.activeOfflinePack?.manifest.layers.geojson.some((entry) =>
      entry.endsWith('topo-trails.geojson')
    )
  );
  const usingVectorTrails = Boolean(
    (controlPanelProps.serverStatus?.hasLocalVectorTrails &&
      controlPanelProps.sourceMode === 'pc-local') ||
      (controlPanelProps.sourceMode === 'offline' && hasOfflineVectorTrails)
  );

  // Widoczność i pozycja 3 okrągłych przycisków w lewym dolnym rogu
  const hideFabButtons =
    overlaySheet !== 'none' ||
    isRouteStatsOpen ||
    (showRouteSheet && routeSnap === 'expanded');

  const fabBottomPx =
    showPlaceSheet && placeSheetHeight > 0
      ? placeSheetHeight + 12
      : showRouteSheet && routeSnap === 'peek' && routePeekHeight > 0
        ? routePeekHeight + 12
        : 20;

  const startLabel = waypoints[0]?.name || 'Start';
  const endLabel = waypoints[waypoints.length - 1]?.name || 'Koniec';

  return (
    <div className="md:hidden pointer-events-none fixed inset-0 z-20">
      {/* Górny pasek wyszukiwania (zaślepka) */}
      <div className="pointer-events-auto absolute top-3 inset-x-3">
        <button
          type="button"
          onClick={() => {
            setGpsNotice(null);
            setIsSearchNoticeOpen((prev) => !prev);
          }}
          className="w-full h-12 px-4 rounded-full bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-lg flex items-center gap-3 text-left text-sm text-slate-500 dark:text-slate-400 active:scale-[0.99] transition"
        >
          <Search className="w-4 h-4 text-slate-400 shrink-0" />
          <span className="truncate flex-1">Wyszukaj miejsce...</span>
        </button>

        {isSearchNoticeOpen && (
          <div className="mt-2 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-slate-700 dark:text-slate-200">
            <span>Wyszukiwanie pojawi się wkrótce.</span>
            <button
              type="button"
              onClick={() => setIsSearchNoticeOpen(false)}
              aria-label="Zamknij komunikat"
              className="p-1 rounded-full hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {gpsNotice && (
          <div className="mt-2 rounded-2xl bg-amber-50/95 dark:bg-slate-900/95 backdrop-blur-md border border-amber-300 dark:border-amber-500/40 shadow-xl px-3.5 py-2.5 flex items-start justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
            <AlertCircle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            <span className="flex-1 break-words leading-snug">{gpsNotice}</span>
            <button
              type="button"
              onClick={() => setGpsNotice(null)}
              aria-label="Zamknij ostrzeżenie GPS"
              className="p-0.5 rounded-full hover:bg-amber-200/60 dark:hover:bg-slate-800 text-amber-700 dark:text-amber-300 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 3 okrągłe przyciski w lewym dolnym rogu */}
      {!hideFabButtons && (
        <div
          className="pointer-events-auto absolute left-3 flex flex-col gap-2.5 transition-[bottom] duration-200 ease-out"
          style={{ bottom: `${fabBottomPx}px` }}
        >
          <button
            type="button"
            onClick={() => openOverlaySheet('layers')}
            aria-label="Warstwy i źródło mapy"
            title="Warstwy i źródło mapy"
            className="w-11 h-11 rounded-full bg-white/95 hover:bg-slate-50 active:scale-95 dark:bg-slate-900/95 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-slate-700 dark:text-slate-200 transition"
          >
            <Layers className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={handleGpsClick}
            aria-label="Moja lokalizacja GPS"
            title="Moja lokalizacja GPS"
            className={`w-11 h-11 rounded-full active:scale-95 border shadow-lg flex items-center justify-center transition ${
              isGpsActive
                ? 'bg-sky-50 border-sky-400 text-sky-600 ring-2 ring-sky-400/40 dark:bg-sky-950/90 dark:border-sky-500 dark:text-sky-300'
                : 'bg-white/95 hover:bg-slate-50 border-slate-200 text-slate-700 dark:bg-slate-900/95 dark:hover:bg-slate-800 dark:border-slate-700/80 dark:text-slate-200'
            }`}
          >
            <LocateFixed className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => {
              setMenuTab('map');
              openOverlaySheet('menu');
            }}
            aria-label="Menu"
            title="Menu"
            className="w-11 h-11 rounded-full bg-white/95 hover:bg-slate-50 active:scale-95 dark:bg-slate-900/95 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700/80 shadow-lg flex items-center justify-center text-slate-700 dark:text-slate-200 transition"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>
      )}

      {/* Karta 1: Szybki wybór warstw i źródła mapy */}
      <MobileBottomSheet
        isOpen={overlaySheet === 'layers'}
        onClose={() => setOverlaySheet('none')}
        title="Mapa i warstwy"
        subtitle="Źródło podkładu i nakładki topograficzne"
      >
        <div className="p-4 space-y-4">
          <div className="space-y-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Źródło podkładu
            </span>
            <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => controlPanelProps.onSourceModeChange('online')}
                className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
                  controlPanelProps.sourceMode === 'online'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                Online
              </button>
              <button
                type="button"
                onClick={() => canUseLocalPc && controlPanelProps.onSourceModeChange('pc-local')}
                disabled={!canUseLocalPc}
                className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
                  controlPanelProps.sourceMode === 'pc-local'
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
                onClick={() => {
                  if (!controlPanelProps.activeOfflinePack) {
                    setOverlaySheet('none');
                  }
                  controlPanelProps.onSourceModeChange('offline');
                }}
                className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-lg text-[11px] font-medium leading-tight transition ${
                  controlPanelProps.sourceMode === 'offline'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                Offline (Tel.)
              </button>
            </div>

            {controlPanelProps.sourceMode === 'offline' && controlPanelProps.activeOfflinePack && (
              <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-[11px] text-emerald-800 dark:text-emerald-200">
                <span className="truncate">
                  Aktywna: {controlPanelProps.activeOfflinePack.manifest.name}
                </span>
                <button
                  type="button"
                  onClick={wrappedControlPanelProps.onOpenOfflinePacks}
                  className="text-emerald-700 dark:text-emerald-300 underline underline-offset-2 shrink-0"
                >
                  Zmień
                </button>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Warstwy topograficzne
            </span>

            <button
              type="button"
              onClick={() => controlPanelProps.onToggleLayer('trails')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-xs font-medium transition ${
                controlPanelProps.layers.trails
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200'
                  : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-950/50 dark:border-slate-800 dark:text-slate-400'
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
                {controlPanelProps.layers.trails ? 'WŁ' : 'WYŁ'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => controlPanelProps.onToggleLayer('contours')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-xs font-medium transition ${
                controlPanelProps.layers.contours
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200'
                  : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-950/50 dark:border-slate-800 dark:text-slate-400'
              }`}
            >
              <span className="flex items-center gap-2">
                <Waves className="w-4 h-4 text-orange-500 dark:text-orange-300" />
                Warstwice wektorowe (HD)
              </span>
              <span className="text-[10px] uppercase font-semibold">
                {controlPanelProps.layers.contours ? 'WŁ' : 'WYŁ'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => controlPanelProps.onToggleLayer('hillshade')}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl border text-xs font-medium transition ${
                controlPanelProps.layers.hillshade
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900 dark:bg-emerald-500/15 dark:border-emerald-500/50 dark:text-emerald-200'
                  : 'bg-slate-50 border-slate-200 text-slate-600 dark:bg-slate-950/50 dark:border-slate-800 dark:text-slate-400'
              }`}
            >
              <span className="flex items-center gap-2">
                <Mountain className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                Cieniowanie terenu (Hillshade)
              </span>
              <span className="text-[10px] uppercase font-semibold">
                {controlPanelProps.layers.hillshade ? 'WŁ' : 'WYŁ'}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={wrappedControlPanelProps.onOpenOfflinePacks}
            className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-sm transition"
          >
            <HardDrive className="w-4 h-4" />
            Paczki offline
          </button>
        </div>
      </MobileBottomSheet>

      {/* Karta 2: Pełne menu (ustawienia mapy + zapisane) */}
      <MobileBottomSheet
        isOpen={overlaySheet === 'menu'}
        onClose={() => setOverlaySheet('none')}
        title="EuroMap Topo"
        subtitle="Ustawienia, paczki offline i zapisane trasy"
      >
        <div className="grid grid-cols-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
          <button
            type="button"
            onClick={() => setMenuTab('map')}
            className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition ${
              menuTab === 'map'
                ? 'border-emerald-600 text-emerald-700 bg-white dark:bg-slate-900 dark:text-emerald-300'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            <Layers className="w-4 h-4" />
            Mapa i ustawienia
          </button>
          <button
            type="button"
            onClick={() => setMenuTab('saved')}
            className={`flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition ${
              menuTab === 'saved'
                ? 'border-emerald-600 text-emerald-700 bg-white dark:bg-slate-900 dark:text-emerald-300'
                : 'border-transparent text-slate-600 dark:text-slate-400'
            }`}
          >
            <Bookmark className="w-4 h-4" />
            Zapisane
          </button>
        </div>

        {menuTab === 'map' ? (
          <ControlPanel {...wrappedControlPanelProps} embedded />
        ) : (
          <div className="p-4">
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-800 p-6 text-center space-y-1.5">
              <Bookmark className="w-6 h-6 text-slate-400 dark:text-slate-500 mx-auto" />
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Zapisane trasy pojawią się wkrótce
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Tutaj zapiszesz ulubione wycieczki i zaimportujesz ślady GPX.
              </p>
            </div>
          </div>
        )}
      </MobileBottomSheet>

      {/* Karta 3: Trasa (peek / expanded) */}
      <MobileBottomSheet
        isOpen={showRouteSheet}
        snap={routeSnap}
        expandable
        onSnapChange={setRouteSnap}
        onClose={onClearRoute}
        closeLabel="Wyczyść trasę"
        title="Planer trasy"
        subtitle={
          hasAnalysis && analysis
            ? `${formatDistance(analysis.totalDistanceM)} • ${formatDuration(analysis.durationSec)}`
            : `Punktów na trasie: ${waypoints.length}`
        }
        onHeightChange={setRoutePeekHeight}
        peekContent={
          <div className="space-y-3">
            {/* Dystans, czas i Start -> Koniec */}
            <div
              onClick={() => setRouteSnap('expanded')}
              className="pr-10 cursor-pointer space-y-0.5"
            >
              {hasAnalysis && analysis ? (
                <>
                  <div className="flex items-baseline gap-2.5 flex-wrap">
                    <span className="text-xl font-bold text-slate-900 dark:text-white tracking-tight">
                      {formatDistance(analysis.totalDistanceM)}
                    </span>
                    <span className="text-sm font-semibold text-slate-600 dark:text-slate-300">
                      {formatDuration(analysis.durationSec)}
                    </span>
                    <span className="text-xs font-medium text-amber-600 dark:text-amber-300">
                      +{analysis.totalAscendM} m
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {startLabel} → {endLabel}
                  </p>
                </>
              ) : isRouting ? (
                <div className="flex items-center gap-2 py-1 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>Wyznaczanie trasy…</span>
                </div>
              ) : routingError ? (
                <div className="flex items-center gap-2 py-1 text-xs font-medium text-rose-600 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span className="line-clamp-2">{routingError}</span>
                </div>
              ) : (
                <>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    Wybrano punkt startowy
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {waypoints[0]?.name || 'Dodaj kolejny punkt, aby wyznaczyć trasę'}
                  </p>
                </>
              )}
            </div>

            {/* Pasek wyboru profilu + szybkie ikony profilu i dopasowania */}
            <div className="flex items-center gap-2">
              <div className="flex-1 grid grid-cols-2 gap-1 p-1 rounded-full bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onProfileChange('hiking')}
                  className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-semibold transition ${
                    profile === 'hiking'
                      ? 'bg-emerald-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Footprints className="w-3.5 h-3.5" />
                  Pieszo
                </button>
                <button
                  type="button"
                  onClick={() => onProfileChange('car')}
                  className={`flex items-center justify-center gap-1.5 py-2 px-3 rounded-full text-xs font-semibold transition ${
                    profile === 'car'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Car className="w-3.5 h-3.5" />
                  Auto
                </button>
              </div>

              {hasAnalysis && (
                <>
                  <button
                    type="button"
                    onClick={handleOpenElevationProfile}
                    aria-label="Wyświetl profil wysokościowy"
                    title="Wyświetl profil wysokościowy"
                    className="w-10 h-10 rounded-full bg-slate-100 hover:bg-slate-200 border border-slate-200 text-emerald-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:border-slate-700 dark:text-emerald-300 flex items-center justify-center shrink-0 transition"
                  >
                    <Activity className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={onFitRoute}
                    aria-label="Dopasuj widok mapy do trasy"
                    title="Dopasuj widok mapy do trasy"
                    className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm flex items-center justify-center shrink-0 transition"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>

            <button
              type="button"
              onClick={() => setRouteSnap('expanded')}
              className="w-full flex items-center justify-center gap-1 text-[11px] text-slate-400 dark:text-slate-500 hover:text-slate-600 dark:hover:text-slate-300 pt-0.5"
            >
              <ChevronUp className="w-3.5 h-3.5" />
              Przeciągnij w górę po punkty
            </button>
          </div>
        }
      >
        <div className="px-4 pt-3">
          <p className="rounded-xl bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 px-3 py-2 text-[11px] text-center text-slate-600 dark:text-slate-400">
            Przytrzymaj palec na mapie, aby dodać punkt
          </p>
        </div>

        <RoutePanel
          {...routePanelProps}
          isStatsOpen={isMobileInlineStatsOpen}
          onToggleStats={() => setIsMobileInlineStatsOpen((prev) => !prev)}
          embedded
        />

        {hasAnalysis && (
          <div className="px-4 pb-5 pt-1 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={handleOpenElevationProfile}
              className="w-full mt-3 flex items-center gap-3 px-3.5 py-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-left text-emerald-800 dark:bg-emerald-500/15 dark:hover:bg-emerald-500/25 dark:border-emerald-500/40 dark:text-emerald-200 transition"
            >
              <Activity className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div>
                <div className="text-xs font-semibold">Wyświetl profil wysokościowy</div>
                <div className="text-[11px] text-emerald-700/80 dark:text-emerald-300/80">
                  Interaktywny wykres wysokości i nachylenia (%)
                </div>
              </div>
            </button>
          </div>
        )}
      </MobileBottomSheet>

            {/* Karta 4: Szczegóły wybranego miejsca (bez przyciemnienia tła — mapa i pinezka zostają widoczne) */}
      <MobileBottomSheet
        isOpen={showPlaceSheet}
        snap="peek"
        expandable
        onClose={onClosePlace}
        closeLabel="Zamknij kartę miejsca"
        onHeightChange={setPlaceSheetHeight}
        peekContent={
          selectedPlace ? (
            <PlaceDetailsCard
              place={selectedPlace}
              waypointsCount={waypoints.length}
              onAddToRoute={onAddPlaceToRoute}
              onSetAsStart={onSetPlaceAsStart}
              onClose={onClosePlace}
              variant="mobile"
            />
          ) : null
        }
      >
        {null}
      </MobileBottomSheet>

    </div>
  );
}
