import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Mountain, Map as MapIcon } from 'lucide-react';
import { MapView } from './components/MapView';
import { ExportPackModal } from './components/ExportPackModal';
import { OfflinePacksModal } from './components/OfflinePacksModal';
import { ShareAppModal } from './components/ShareAppModal';
import { DesktopSidebar, type SidebarTab } from './components/DesktopSidebar';
import { MobileChrome } from './components/MobileChrome';
import { ElevationChart } from './components/ElevationChart';
import { useTheme } from './hooks/useTheme';
import { fetchServerStatus } from './services/serverApi';
import { calculateRoute } from './services/brouterApi';
import { reverseGeocode } from './services/geocodeApi';
import { analyzeRoute } from './services/routeAnalysis';
import { getOfflinePack, type OfflinePackMeta } from './services/offlinePackStore';
import type {
  LayerVisibility,
  MapSourceMode,
  SelectedPlace,
  ServerStatus,
  ZoomDetailMode,
} from './types/map';
import type { RouteData, RoutingProfile, Waypoint } from './types/route';
import type { AnalyzedRoutePoint, RouteColorMode } from './types/analysis';

const ACTIVE_OFFLINE_PACK_KEY = 'euromap:activeOfflinePackId';
const LAST_SOURCE_MODE_KEY = 'euromap:lastSourceMode';

function saveLastSourceMode(mode: MapSourceMode): void {
  try {
    localStorage.setItem(LAST_SOURCE_MODE_KEY, mode);
  } catch {
    // Ignoruj błąd zapisu (np. tryb prywatny)
  }
}

function isStandaloneHttpsOrigin(): boolean {
  if (typeof window === 'undefined') return false;
  const { protocol, hostname } = window.location;
  const host = hostname.toLowerCase();
  const isLocal =
    host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  return protocol === 'https:' && !isLocal;
}


function createWaypointId(): string {
  return `wp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function formatPlaceSubtitle(place: SelectedPlace): string | undefined {
  const parts: string[] = [];
  if (place.kindLabel && place.kind !== 'point') {
    parts.push(place.kindLabel);
  }
  if (typeof place.ele === 'number' && Number.isFinite(place.ele)) {
    parts.push(`${Math.round(place.ele)} m n.p.m.`);
  }
  if (parts.length > 0) return parts.join(' • ');
  return place.subtitle;
}

export default function App() {
  const { theme, isDark, setTheme } = useTheme();
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('planner');

  const [sourceMode, setSourceMode] = useState<MapSourceMode>('online');
  const [detailMode, setDetailMode] = useState<ZoomDetailMode>('vector');
  const [isDetailZoomAvailable, setIsDetailZoomAvailable] = useState(true);
  const [layers, setLayers] = useState<LayerVisibility>({
    trails: true,
    hillshade: true,
    contours: true,
  });
  const [serverStatus, setServerStatus] = useState<ServerStatus | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [isCheckingServer, setIsCheckingServer] = useState(false);
  const [coords, setCoords] = useState({ lng: 19.95, lat: 49.25, zoom: 11 });

  const [isPlanningMode, setIsPlanningMode] = useState(true);
  const [profile, setProfile] = useState<RoutingProfile>('hiking');
  const [waypoints, setWaypoints] = useState<Waypoint[]>([]);
  const [route, setRoute] = useState<RouteData | null>(null);
  const [routeColorMode, setRouteColorMode] = useState<RouteColorMode>('solid');
  const [isRouteStatsOpen, setIsRouteStatsOpen] = useState(false);
  const [hoveredPointIndex, setHoveredPointIndex] = useState<number | null>(null);
  const [focusPoint, setFocusPoint] = useState<{ lng: number; lat: number; seq: number } | null>(
    null
  );
  const [isRouting, setIsRouting] = useState(false);
  const [routingError, setRoutingError] = useState<string | null>(null);
  const [fitBoundsTrigger, setFitBoundsTrigger] = useState(0);

  const [selectedPlace, setSelectedPlace] = useState<SelectedPlace | null>(null);

  const [isSelectingBbox, setIsSelectingBbox] = useState(false);
  const [selectedBbox, setSelectedBbox] = useState<[number, number, number, number] | null>(null);
  const [isOfflinePacksOpen, setIsOfflinePacksOpen] = useState(false);
  const [isShareAppOpen, setIsShareAppOpen] = useState(false);
  const [activeOfflinePack, setActiveOfflinePack] = useState<OfflinePackMeta | null>(null);

  const gpsTriggerRef = useRef<(() => boolean) | null>(null);
  const [isGpsActive, setIsGpsActive] = useState(false);

  const handleTriggerGps = useCallback(() => {
    gpsTriggerRef.current?.();
  }, []);

  // Przywrócenie ostatnio wybranej paczki offline z localStorage
  useEffect(() => {
    const savedId = localStorage.getItem(ACTIVE_OFFLINE_PACK_KEY);
    if (!savedId) return;

    void getOfflinePack(savedId)
      .then((pack) => {
        if (pack) {
          setActiveOfflinePack(pack);
                    const lastMode = localStorage.getItem(LAST_SOURCE_MODE_KEY);
          if (!navigator.onLine || lastMode === 'offline') {
            setSourceMode('offline');
          }

        } else {
          localStorage.removeItem(ACTIVE_OFFLINE_PACK_KEY);
        }
      })
      .catch(() => {});
  }, []);

  const handleStartSelectBbox = () => {
    setSelectedPlace(null);
    setSelectedBbox(null);
    setIsSelectingBbox(true);
  };

  const handleCancelSelectBbox = () => {
    setIsSelectingBbox(false);
    setSelectedBbox(null);
  };

  const handleSelectBbox = (bbox: [number, number, number, number]) => {
    setSelectedBbox(bbox);
    setIsSelectingBbox(false);
  };

    const handleSelectOfflinePack = useCallback(async (packId: string) => {
    const pack = await getOfflinePack(packId);
    if (!pack) return;
    setActiveOfflinePack(pack);
    localStorage.setItem(ACTIVE_OFFLINE_PACK_KEY, pack.id);
    setSourceMode('offline');
    saveLastSourceMode('offline');
    setIsOfflinePacksOpen(false);
  }, []);

  const handleOfflinePacksChanged = useCallback(async () => {
    if (!activeOfflinePack) return;
    const stillExists = await getOfflinePack(activeOfflinePack.id);
    if (!stillExists) {
      setActiveOfflinePack(null);
      localStorage.removeItem(ACTIVE_OFFLINE_PACK_KEY);
      setSourceMode((prev) => {
        if (prev === 'offline') {
          saveLastSourceMode('online');
          return 'online';
        }
        return prev;
      });
    }
  }, [activeOfflinePack]);

  const handleSourceModeChange = useCallback(
    (nextMode: MapSourceMode) => {
      if (nextMode === 'offline' && !activeOfflinePack) {
        setIsOfflinePacksOpen(true);
        return;
      }
      setSourceMode(nextMode);
      if (nextMode !== 'pc-local' || Boolean(serverStatus)) {
        saveLastSourceMode(nextMode);
      }
    },
    [activeOfflinePack, serverStatus]
  );

  const analysis = useMemo(() => (route ? analyzeRoute(route) : null), [route]);

  const hoveredPoint = useMemo(() => {
    if (!analysis || hoveredPointIndex === null) return null;
    return analysis.points[hoveredPointIndex] ?? null;
  }, [analysis, hoveredPointIndex]);

  // Reset aktywnego punktu podglądu po przeliczeniu lub wyczyszczeniu trasy
  useEffect(() => {
    setHoveredPointIndex(null);
  }, [route]);

    const checkServer = useCallback(async () => {
    if (isStandaloneHttpsOrigin()) {
      setServerStatus(null);
      setServerError(
        'Tryb samodzielny PWA (HTTPS). Generowanie nowych paczek .mapack odbywa się na komputerze.'
      );
      setIsCheckingServer(false);
      return;
    }

    setIsCheckingServer(true);
    setServerError(null);
    try {
      const status = await fetchServerStatus();
      setServerStatus(status);
    } catch {
      setServerStatus(null);
      setServerError('Nie wykryto lokalnego serwera PC. Mapa działa w trybie Online.');
    } finally {
      setIsCheckingServer(false);
    }
  }, []);


  useEffect(() => {
    void checkServer();
  }, [checkServer]);

  useEffect(() => {
    if (waypoints.length < 2) {
      setRoute(null);
      setRoutingError(null);
      setIsRouting(false);
      setIsRouteStatsOpen(false);
      return;
    }

    const controller = new AbortController();
    setIsRouting(true);
    setRoutingError(null);

    calculateRoute(waypoints, profile, controller.signal)
      .then((result) => {
        setRoute(result);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setRoutingError(
          err instanceof Error ? err.message : 'Nie udało się wyznaczyć trasy.'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsRouting(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [waypoints, profile]);

  const enrichWaypointName = useCallback((id: string, lng: number, lat: number) => {
    void reverseGeocode(lng, lat).then(({ name, subtitle }) => {
      setWaypoints((prev) =>
        prev.map((wp) => (wp.id === id ? { ...wp, name, subtitle } : wp))
      );
    });
  }, []);

  const handleToggleLayer = (layer: keyof LayerVisibility) => {
    setLayers((prev) => ({ ...prev, [layer]: !prev[layer] }));
  };

  const handleAddWaypoint = useCallback(
    (pos: { lng: number; lat: number; name?: string; subtitle?: string }) => {
      const id = createWaypointId();
      const customName = pos.name?.trim();
      setWaypoints((prev) => [
        ...prev,
        {
          id,
          lng: pos.lng,
          lat: pos.lat,
          ...(customName ? { name: customName } : {}),
          ...(pos.subtitle ? { subtitle: pos.subtitle } : {}),
        },
      ]);
      if (!customName) {
        enrichWaypointName(id, pos.lng, pos.lat);
      }
    },
    [enrichWaypointName]
  );

  const handleSetStartWaypoint = useCallback(
    (pos: { lng: number; lat: number; name?: string; subtitle?: string }) => {
      const id = createWaypointId();
      const customName = pos.name?.trim();
      setWaypoints((prev) => [
        {
          id,
          lng: pos.lng,
          lat: pos.lat,
          ...(customName ? { name: customName } : {}),
          ...(pos.subtitle ? { subtitle: pos.subtitle } : {}),
        },
        ...prev,
      ]);
      if (!customName) {
        enrichWaypointName(id, pos.lng, pos.lat);
      }
    },
    [enrichWaypointName]
  );

  const handleSelectPlace = useCallback((place: SelectedPlace) => {
    setSelectedPlace(place);
    setIsSidebarOpen(true);
  }, []);

  const handleClosePlace = useCallback(() => {
    setSelectedPlace(null);
  }, []);

  const handleAddPlaceToRoute = useCallback(
    (place: SelectedPlace) => {
      const isGenericPoint = place.kind === 'point';
      handleAddWaypoint({
        lng: place.lng,
        lat: place.lat,
        name: isGenericPoint ? undefined : place.name,
        subtitle: isGenericPoint ? undefined : formatPlaceSubtitle(place),
      });
      setSelectedPlace(null);
      setSidebarTab('planner');
      setIsSidebarOpen(true);
    },
    [handleAddWaypoint]
  );

  const handleSetPlaceAsStart = useCallback(
    (place: SelectedPlace) => {
      const isGenericPoint = place.kind === 'point';
      handleSetStartWaypoint({
        lng: place.lng,
        lat: place.lat,
        name: isGenericPoint ? undefined : place.name,
        subtitle: isGenericPoint ? undefined : formatPlaceSubtitle(place),
      });
      setSelectedPlace(null);
      setSidebarTab('planner');
      setIsSidebarOpen(true);
    },
    [handleSetStartWaypoint]
  );

  const handleMoveWaypoint = useCallback(
    (id: string, pos: { lng: number; lat: number }) => {
      setWaypoints((prev) =>
        prev.map((wp) =>
          wp.id === id ? { ...wp, lng: pos.lng, lat: pos.lat, subtitle: 'Aktualizowanie...' } : wp
        )
      );
      enrichWaypointName(id, pos.lng, pos.lat);
    },
    [enrichWaypointName]
  );

  const handleRemoveWaypoint = useCallback((id: string) => {
    setWaypoints((prev) => prev.filter((wp) => wp.id !== id));
  }, []);

  const handleUndoWaypoint = useCallback(() => {
    setWaypoints((prev) => prev.slice(0, -1));
  }, []);

  const handleReverseWaypoints = useCallback(() => {
    setWaypoints((prev) => [...prev].reverse());
  }, []);

  const handleClearRoute = useCallback(() => {
    setWaypoints([]);
    setRoute(null);
    setRoutingError(null);
    setHoveredPointIndex(null);
    setIsRouteStatsOpen(false);
  }, []);

  const handleCloseRouteStats = useCallback(() => {
    setIsRouteStatsOpen(false);
    setHoveredPointIndex(null);
  }, []);

  const handleToggleRouteStats = useCallback(() => {
    setIsRouteStatsOpen((prev) => {
      if (prev) setHoveredPointIndex(null);
      return !prev;
    });
  }, []);

  const handleSelectChartPoint = useCallback((point: AnalyzedRoutePoint) => {
    setFocusPoint((prev) => ({
      lng: point.lng,
      lat: point.lat,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const routePanelProps = {
    isPlanningMode,
    onTogglePlanningMode: () => setIsPlanningMode((prev) => !prev),
    profile,
    onProfileChange: setProfile,
    waypoints,
    route,
    analysis,
    routeColorMode,
    onRouteColorModeChange: setRouteColorMode,
    isStatsOpen: isRouteStatsOpen,
    onToggleStats: handleToggleRouteStats,
    isRouting,
    routingError,
    onRemoveWaypoint: handleRemoveWaypoint,
    onUndoWaypoint: handleUndoWaypoint,
    onReverseWaypoints: handleReverseWaypoints,
    onClearRoute: handleClearRoute,
    onFitRoute: () => setFitBoundsTrigger((n) => n + 1),
  };

  const controlPanelProps = {
    sourceMode,
    onSourceModeChange: handleSourceModeChange,
    activeOfflinePack,
    layers,
    onToggleLayer: handleToggleLayer,
    serverStatus,
    serverError,
    isCheckingServer,
    onRefreshServer: checkServer,
    coords,
    isSelectingBbox,
    onStartSelectBbox: handleStartSelectBbox,
    onCancelSelectBbox: handleCancelSelectBbox,
    onOpenOfflinePacks: () => setIsOfflinePacksOpen(true),
    onOpenShareApp: () => setIsShareAppOpen(true),
    theme,
    onSetTheme: setTheme,
  };

  return (
    <main
      className={`relative w-full h-full overflow-hidden bg-slate-100 dark:bg-slate-950 ${
        isSidebarOpen ? 'euromap-sidebar-open' : ''
      }`}
    >
      <MapView
        sourceMode={sourceMode}
        detailMode={detailMode}
        serverStatus={serverStatus}
        activeOfflinePack={activeOfflinePack}
        layers={layers}
        isPlanningMode={isPlanningMode}
        waypoints={waypoints}
        route={route}
        analysis={analysis}
        routeColorMode={routeColorMode}
        hoveredPoint={hoveredPoint}
        focusPoint={focusPoint}
        fitBoundsTrigger={fitBoundsTrigger}
        onAddWaypoint={handleAddWaypoint}
        onMoveWaypoint={handleMoveWaypoint}
        onRemoveWaypoint={handleRemoveWaypoint}
        onHoverPointIndexChange={setHoveredPointIndex}
        onMapCoordinatesChange={setCoords}
        onDetailZoomAvailableChange={setIsDetailZoomAvailable}
        isSelectingBbox={isSelectingBbox}
        selectedBbox={selectedBbox}
        onSelectBbox={handleSelectBbox}
        selectedPlace={selectedPlace}
        onSelectPlace={handleSelectPlace}
        gpsTriggerRef={gpsTriggerRef}
        onGpsActiveChange={setIsGpsActive}
      />

      {/* Nakładka dla pływających elementów (na desktopie centrowana obok prawego panelu) */}
      <div
        className={`pointer-events-none absolute inset-y-0 left-0 right-0 z-10 transition-[right] duration-200 ${
          isSidebarOpen ? 'md:right-96' : ''
        }`}
      >
        {/* Pływający przełącznik widoku: na telefonie pod paskiem wyszukiwania po lewej, na PC wyśrodkowany u góry */}
        {isDetailZoomAvailable && sourceMode !== 'offline' && (
          <div className="pointer-events-auto absolute top-[4.5rem] left-3 translate-x-0 md:top-3 md:left-1/2 md:-translate-x-1/2 flex items-center gap-1 p-1 rounded-full bg-white/95 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-lg">
            <button
              type="button"
              onClick={() => setDetailMode('vector')}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                detailMode === 'vector'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" />
              Wektor
            </button>
            <button
              type="button"
              onClick={() => setDetailMode('outdoor-hd')}
              className={`flex items-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
                detailMode === 'outdoor-hd'
                  ? 'bg-emerald-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              <Mountain className="w-3.5 h-3.5" />
              Góry HD
            </button>
          </div>
        )}

        {/* Baner podczas rysowania prostokąta do eksportu */}
        {isSelectingBbox && (
          <div className="pointer-events-auto absolute top-32 md:top-16 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-4 py-2 rounded-full bg-white/95 dark:bg-slate-900/95 border border-emerald-500/60 text-slate-900 dark:text-slate-100 text-xs font-medium shadow-xl whitespace-nowrap max-w-[calc(100%-1.5rem)]">
            <span className="truncate">
              Przeciągnij lewym przyciskiem myszy po mapie, aby zaznaczyć region
            </span>
            <button
              type="button"
              onClick={handleCancelSelectBbox}
              className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 text-amber-700 dark:bg-slate-800 dark:hover:bg-slate-700 dark:text-amber-300 transition shrink-0"
            >
              Anuluj
            </button>
          </div>
        )}

        {/* Wykres profilu wysokości (wyświetlany wyłącznie po rozwinięciu statystyk / profilu) */}
        {isRouteStatsOpen && analysis && analysis.totalDistanceM > 0 && (
          <div className="pointer-events-none absolute bottom-3 inset-x-2 md:inset-x-3 md:px-12 flex justify-center z-30">
            <ElevationChart
              analysis={analysis}
              colorMode={routeColorMode}
              onColorModeChange={setRouteColorMode}
              hoveredPointIndex={hoveredPointIndex}
              onHoverPointChange={setHoveredPointIndex}
              onSelectPoint={handleSelectChartPoint}
              onClose={handleCloseRouteStats}
              isDark={isDark}
            />
          </div>
        )}
      </div>

      {/* Interfejs mobilny (< md) */}
      <MobileChrome
        routePanelProps={routePanelProps}
        controlPanelProps={controlPanelProps}
        isRouteStatsOpen={isRouteStatsOpen}
        isGpsActive={isGpsActive}
        onTriggerGps={handleTriggerGps}
        selectedPlace={selectedPlace}
        onClosePlace={handleClosePlace}
        onAddPlaceToRoute={handleAddPlaceToRoute}
        onSetPlaceAsStart={handleSetPlaceAsStart}
      />

      {/* Zintegrowany, zwijany panel boczny po prawej (desktop) */}
      <DesktopSidebar
        isOpen={isSidebarOpen}
        onToggleOpen={() => setIsSidebarOpen((prev) => !prev)}
        activeTab={sidebarTab}
        onTabChange={setSidebarTab}
        routePanelProps={routePanelProps}
        controlPanelProps={controlPanelProps}
        selectedPlace={selectedPlace}
        onClosePlace={handleClosePlace}
        onAddPlaceToRoute={handleAddPlaceToRoute}
        onSetPlaceAsStart={handleSetPlaceAsStart}
      />

      {selectedBbox && !isSelectingBbox && (
        <ExportPackModal
          bbox={selectedBbox}
          onClose={handleCancelSelectBbox}
          onRedraw={handleStartSelectBbox}
        />
      )}

      {isOfflinePacksOpen && (
        <OfflinePacksModal
          activePackId={activeOfflinePack?.id ?? null}
          onClose={() => setIsOfflinePacksOpen(false)}
          onSelectPack={(packId) => void handleSelectOfflinePack(packId)}
          onPacksChanged={() => void handleOfflinePacksChanged()}
        />
      )}

      {isShareAppOpen && <ShareAppModal onClose={() => setIsShareAppOpen(false)} />}

    </main>
  );
}
