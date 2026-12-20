import { useCallback, useEffect, useMemo, useState } from 'react';
import { Mountain, Map as MapIcon } from 'lucide-react';
import { MapView } from './components/MapView';
import { ExportPackModal } from './components/ExportPackModal';
import { OfflinePacksModal } from './components/OfflinePacksModal';
import { ControlPanel } from './components/ControlPanel';
import { RoutePanel } from './components/RoutePanel';
import { ElevationChart } from './components/ElevationChart';
import { fetchServerStatus } from './services/serverApi';
import { calculateRoute } from './services/brouterApi';
import { reverseGeocode } from './services/geocodeApi';
import { analyzeRoute } from './services/routeAnalysis';
import { getOfflinePack, type OfflinePackMeta } from './services/offlinePackStore';
import type {
  LayerVisibility,
  MapSourceMode,
  ServerStatus,
  ZoomDetailMode,
} from './types/map';
import type { RouteData, RoutingProfile, Waypoint } from './types/route';
import type { AnalyzedRoutePoint, RouteColorMode } from './types/analysis';

const ACTIVE_OFFLINE_PACK_KEY = 'euromap:activeOfflinePackId';

function createWaypointId(): string {
  return `wp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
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
  const [routeColorMode, setRouteColorMode] = useState<RouteColorMode>('slope');
  const [hoveredPointIndex, setHoveredPointIndex] = useState<number | null>(null);
  const [focusPoint, setFocusPoint] = useState<{ lng: number; lat: number; seq: number } | null>(
    null
  );
  const [isRouting, setIsRouting] = useState(false);
  const [routingError, setRoutingError] = useState<string | null>(null);
  const [fitBoundsTrigger, setFitBoundsTrigger] = useState(0);

  const [isSelectingBbox, setIsSelectingBbox] = useState(false);
  const [selectedBbox, setSelectedBbox] = useState<[number, number, number, number] | null>(null);
  const [isOfflinePacksOpen, setIsOfflinePacksOpen] = useState(false);
  const [activeOfflinePack, setActiveOfflinePack] = useState<OfflinePackMeta | null>(null);

  // Przywrócenie ostatnio wybranej paczki offline z localStorage
  useEffect(() => {
    const savedId = localStorage.getItem(ACTIVE_OFFLINE_PACK_KEY);
    if (!savedId) return;

    void getOfflinePack(savedId)
      .then((pack) => {
        if (pack) {
          setActiveOfflinePack(pack);
        } else {
          localStorage.removeItem(ACTIVE_OFFLINE_PACK_KEY);
        }
      })
      .catch(() => {});
  }, []);

  const handleStartSelectBbox = () => {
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
    setIsOfflinePacksOpen(false);
  }, []);

  const handleOfflinePacksChanged = useCallback(async () => {
    if (!activeOfflinePack) return;
    const stillExists = await getOfflinePack(activeOfflinePack.id);
    if (!stillExists) {
      setActiveOfflinePack(null);
      localStorage.removeItem(ACTIVE_OFFLINE_PACK_KEY);
      setSourceMode((prev) => (prev === 'offline' ? 'online' : prev));
    }
  }, [activeOfflinePack]);

  const handleSourceModeChange = useCallback(
    (nextMode: MapSourceMode) => {
      if (nextMode === 'offline' && !activeOfflinePack) {
        setIsOfflinePacksOpen(true);
        return;
      }
      setSourceMode(nextMode);
    },
    [activeOfflinePack]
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
    (pos: { lng: number; lat: number }) => {
      const id = createWaypointId();
      setWaypoints((prev) => [...prev, { id, lng: pos.lng, lat: pos.lat }]);
      enrichWaypointName(id, pos.lng, pos.lat);
    },
    [enrichWaypointName]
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
  }, []);

  const handleSelectChartPoint = useCallback((point: AnalyzedRoutePoint) => {
    setFocusPoint((prev) => ({
      lng: point.lng,
      lat: point.lat,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  return (
    <main className="relative w-full h-full overflow-hidden bg-slate-950">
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
      />

      {/* Pływający przełącznik widoku pojawiający się po przybliżeniu >= z11 */}
      {isDetailZoomAvailable && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-10 flex items-center gap-1 p-1 rounded-full bg-slate-900/90 backdrop-blur-md border border-slate-700/80 shadow-2xl">
          <button
            type="button"
            onClick={() => setDetailMode('vector')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
              detailMode === 'vector'
                ? 'bg-emerald-600 text-white shadow'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            Wektor
          </button>
          <button
            type="button"
            onClick={() => setDetailMode('outdoor-hd')}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-semibold transition ${
              detailMode === 'outdoor-hd'
                ? 'bg-emerald-600 text-white shadow'
                : 'text-slate-300 hover:text-white'
            }`}
          >
            <Mountain className="w-3.5 h-3.5" />
            Góry HD
          </button>
        </div>
      )}

      {/* Zwijany dolny panel: wykres profilu wysokości i nachylenia + zintegrowana legenda */}
      {analysis && analysis.totalDistanceM > 0 && (
        <ElevationChart
          analysis={analysis}
          colorMode={routeColorMode}
          onColorModeChange={setRouteColorMode}
          hoveredPointIndex={hoveredPointIndex}
          onHoverPointChange={setHoveredPointIndex}
          onSelectPoint={handleSelectChartPoint}
        />
      )}

      <ControlPanel
        sourceMode={sourceMode}
        onSourceModeChange={handleSourceModeChange}
        activeOfflinePack={activeOfflinePack}
        layers={layers}
        onToggleLayer={handleToggleLayer}
        serverStatus={serverStatus}
        serverError={serverError}
        isCheckingServer={isCheckingServer}
        onRefreshServer={checkServer}
        coords={coords}
        isSelectingBbox={isSelectingBbox}
        onStartSelectBbox={handleStartSelectBbox}
        onCancelSelectBbox={handleCancelSelectBbox}
        onOpenOfflinePacks={() => setIsOfflinePacksOpen(true)}
      />

      <RoutePanel
        isPlanningMode={isPlanningMode}
        onTogglePlanningMode={() => setIsPlanningMode((prev) => !prev)}
        profile={profile}
        onProfileChange={setProfile}
        waypoints={waypoints}
        route={route}
        analysis={analysis}
        routeColorMode={routeColorMode}
        onRouteColorModeChange={setRouteColorMode}
        isRouting={isRouting}
        routingError={routingError}
        onRemoveWaypoint={handleRemoveWaypoint}
        onUndoWaypoint={handleUndoWaypoint}
        onReverseWaypoints={handleReverseWaypoints}
        onClearRoute={handleClearRoute}
        onFitRoute={() => setFitBoundsTrigger((n) => n + 1)}
      />

      {isSelectingBbox && (
        <div className="absolute top-16 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-4 py-2 rounded-full bg-slate-900/95 border border-emerald-500/60 text-slate-100 text-xs font-medium shadow-xl">
          <span>Przeciągnij lewym przyciskiem myszy po mapie, aby zaznaczyć region</span>
          <button
            type="button"
            onClick={handleCancelSelectBbox}
            className="px-2 py-0.5 rounded-full bg-slate-800 hover:bg-slate-700 text-amber-300 transition"
          >
            Anuluj
          </button>
        </div>
      )}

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
    </main>
  );
}
