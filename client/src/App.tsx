import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CloudOff, Map as MapIcon, Mountain, WifiOff } from 'lucide-react';
import { MapView } from './components/MapView';
import { ExportPackModal } from './components/ExportPackModal';
import { OfflinePacksModal } from './components/OfflinePacksModal';
import { ShareAppModal } from './components/ShareAppModal';
import { DesktopSidebar, type SidebarTab } from './components/DesktopSidebar';
import { MobileChrome } from './components/MobileChrome';
import { ElevationChart } from './components/ElevationChart';
import type { SourceSelectionMode } from './components/ControlPanel';
import { useTheme } from './hooks/useTheme';
import { fetchServerStatus } from './services/serverApi';
import { calculateRoute } from './services/brouterApi';
import { reverseGeocode } from './services/geocodeApi';
import { analyzeRoute } from './services/routeAnalysis';
import type { SearchResult } from './services/searchService';
import { saveRoute, type SavedRoute } from './services/savedRoutesStore';
import { downloadGpxFile, exportRouteToGpx } from './services/gpxUtils';
import {
  getOfflinePack,
  pointInBbox,
  sortPacksByPriority,
  type OfflinePackMeta,
} from './services/offlinePackStore';
import { setActiveOfflinePacks as setActiveOfflinePacksInProtocol } from './map/offlineProtocol';
import type {
  LayerVisibility,
  MapSourceMode,
  SelectedPlace,
  ServerStatus,
  ZoomDetailMode,
} from './types/map';
import type { RouteData, RoutingProfile, Waypoint } from './types/route';
import type { AnalyzedRoutePoint, HikingPaceMode, RouteColorMode } from './types/analysis';

const LEGACY_ACTIVE_OFFLINE_PACK_KEY = 'euromap:activeOfflinePackId';
const ACTIVE_OFFLINE_PACK_IDS_KEY = 'euromap:activeOfflinePackIds';
const SOURCE_SELECTION_MODE_KEY = 'euromap:sourceSelectionMode';
const HIKING_PACE_MODE_KEY = 'euromap_hiking_pace_mode';
const HIKING_SPEED_KMH_KEY = 'euromap_hiking_speed_kmh';
const AUTO_SWITCH_DEBOUNCE_MS = 700;

const VALID_SELECTION_MODES = new Set<string>(['auto', 'online', 'offline', 'pc-local']);

function loadSourceSelectionMode(): SourceSelectionMode {
  try {
    const raw = localStorage.getItem(SOURCE_SELECTION_MODE_KEY);
    if (raw && VALID_SELECTION_MODES.has(raw)) {
      return raw as SourceSelectionMode;
    }
  } catch {
    // Ignoruj brak dostępu do storage (np. tryb prywatny)
  }
  return 'auto';
}

function saveSourceSelectionMode(mode: SourceSelectionMode): void {
  try {
    localStorage.setItem(SOURCE_SELECTION_MODE_KEY, mode);
  } catch {
    // Ignoruj błąd zapisu
  }
}

function loadHikingPaceMode(): HikingPaceMode {
  try {
    return localStorage.getItem(HIKING_PACE_MODE_KEY) === 'custom' ? 'custom' : 'standard';
  } catch {
    return 'standard';
  }
}

function loadCustomSpeedKmh(): number {
  try {
    const raw = Number(localStorage.getItem(HIKING_SPEED_KMH_KEY));
    return Number.isFinite(raw) && raw >= 2.0 && raw <= 7.0 ? raw : 4.0;
  } catch {
    return 4.0;
  }
}

function saveActiveOfflinePackIds(ids: string[]): void {
  try {
    if (ids.length > 0) {
      localStorage.setItem(ACTIVE_OFFLINE_PACK_IDS_KEY, JSON.stringify(ids));
    } else {
      localStorage.removeItem(ACTIVE_OFFLINE_PACK_IDS_KEY);
    }
    localStorage.removeItem(LEGACY_ACTIVE_OFFLINE_PACK_KEY);
  } catch {
    // Ignoruj błąd zapisu
  }
}

function loadStoredActivePackIds(): string[] {
  try {
    const raw = localStorage.getItem(ACTIVE_OFFLINE_PACK_IDS_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(
          new Set(
            parsed.filter(
              (item): item is string => typeof item === 'string' && item.trim().length > 0
            )
          )
        );
      }
    }

    const legacyId = localStorage.getItem(LEGACY_ACTIVE_OFFLINE_PACK_KEY);
    if (legacyId && legacyId.trim()) {
      return [legacyId.trim()];
    }
  } catch {
    // Ignoruj uszkodzony JSON lub brak dostępu do storage
  }
  return [];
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
  const isStandalonePwa = useMemo(() => isStandaloneHttpsOrigin(), []);

  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('planner');

  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [sourceSelectionMode, setSourceSelectionMode] = useState<SourceSelectionMode>(() =>
    loadSourceSelectionMode()
  );
  const [debouncedInOfflinePackArea, setDebouncedInOfflinePackArea] = useState(false);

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
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [isOfflinePacksOpen, setIsOfflinePacksOpen] = useState(false);
  const [isShareAppOpen, setIsShareAppOpen] = useState(false);

  const [activeOfflinePacks, setActiveOfflinePacks] = useState<OfflinePackMeta[]>([]);
  const [offlineFocusRequest, setOfflineFocusRequest] = useState<{
    packId: string;
    seq: number;
  } | null>(null);

  const activeOfflinePacksRef = useRef<OfflinePackMeta[]>(activeOfflinePacks);
  activeOfflinePacksRef.current = activeOfflinePacks;
  const sourceSelectionModeRef = useRef<SourceSelectionMode>(sourceSelectionMode);
  sourceSelectionModeRef.current = sourceSelectionMode;
  const coordsRef = useRef(coords);
  coordsRef.current = coords;
  // Okno ochronne, aby animacja fitBounds (np. „Pokaż na mapie”) nie przełączyła w locie trybu auto na online
  const autoOfflineGraceUntilRef = useRef(0);

  const activeOfflinePackIds = useMemo(
    () => activeOfflinePacks.map((pack) => pack.id),
    [activeOfflinePacks]
  );

  const gpsTriggerRef = useRef<(() => boolean) | null>(null);
  const [isGpsActive, setIsGpsActive] = useState(false);

  const handleTriggerGps = useCallback(() => {
    gpsTriggerRef.current?.();
  }, []);

  // Śledzenie stanu sieci (online / offline)
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Synchronizacja aktywnych paczek z routerem offlineProtocol
  useEffect(() => {
    setActiveOfflinePacksInProtocol(activeOfflinePacks);
  }, [activeOfflinePacks]);

  // Sprawdzenie, czy środek mapy (przy zoom >= 8) leży wewnątrz którejkolwiek aktywnej paczki
  const rawInOfflinePackArea = useMemo(() => {
    if (activeOfflinePacks.length === 0 || coords.zoom < 8) return false;
    return activeOfflinePacks.some((pack) =>
      pointInBbox(coords.lng, coords.lat, pack.manifest.bbox)
    );
  }, [activeOfflinePacks, coords.zoom, coords.lng, coords.lat]);

  // Debounce 700 ms wyłącznie dla automatycznego przełączania przy przesuwaniu mapy online
  useEffect(() => {
    if (activeOfflinePacks.length === 0) {
      setDebouncedInOfflinePackArea(false);
      return;
    }

    if (rawInOfflinePackArea === debouncedInOfflinePackArea) {
      return;
    }

    const remainingGrace = autoOfflineGraceUntilRef.current - Date.now();
    const delayMs =
      !rawInOfflinePackArea && remainingGrace > AUTO_SWITCH_DEBOUNCE_MS
        ? remainingGrace
        : AUTO_SWITCH_DEBOUNCE_MS;

    const timer = window.setTimeout(() => {
      setDebouncedInOfflinePackArea(rawInOfflinePackArea);
    }, delayMs);

    return () => window.clearTimeout(timer);
  }, [rawInOfflinePackArea, debouncedInOfflinePackArea, activeOfflinePacks.length]);

  const canUseLocalPc = !isStandalonePwa && Boolean(serverStatus?.hasLocalBasemap);
  const hasOfflinePacks = activeOfflinePacks.length > 0;

  // Efektywne źródło podkładu przekazywane do MapView
  const sourceMode: MapSourceMode = useMemo(() => {
    if (sourceSelectionMode !== 'auto') {
      if (sourceSelectionMode === 'offline') {
        return hasOfflinePacks ? 'offline' : 'online';
      }
      if (sourceSelectionMode === 'pc-local') {
        return canUseLocalPc ? 'pc-local' : 'online';
      }
      return 'online';
    }

    if (canUseLocalPc) return 'pc-local';
    if (!isOnline && hasOfflinePacks) return 'offline';
    if (hasOfflinePacks && debouncedInOfflinePackArea) return 'offline';
    return 'online';
  }, [
    sourceSelectionMode,
    hasOfflinePacks,
    canUseLocalPc,
    isOnline,
    debouncedInOfflinePackArea,
  ]);

  // Przywrócenie zapisanej listy aktywnych paczek (z migracją ze starego pojedynczego klucza)
  useEffect(() => {
    const savedIds = loadStoredActivePackIds();
    if (savedIds.length === 0) return;

    void Promise.all(savedIds.map((id) => getOfflinePack(id)))
      .then((results) => {
        const valid = sortPacksByPriority(
          results.filter((pack): pack is OfflinePackMeta => pack !== null)
        );
        saveActiveOfflinePackIds(valid.map((pack) => pack.id));
        if (valid.length === 0) return;

        setActiveOfflinePacksInProtocol(valid);
        setActiveOfflinePacks(valid);

        const currentCoords = coordsRef.current;
        const startsInsidePack =
          currentCoords.zoom >= 8 &&
          valid.some((pack) => pointInBbox(currentCoords.lng, currentCoords.lat, pack.manifest.bbox));
        if (startsInsidePack) {
          setDebouncedInOfflinePackArea(true);
        }

        const currentSelection = sourceSelectionModeRef.current;
        if (currentSelection === 'offline' || (currentSelection === 'auto' && !navigator.onLine)) {
          setOfflineFocusRequest((prev) => ({ packId: valid[0].id, seq: (prev?.seq ?? 0) + 1 }));
        }
      })
      .catch(() => {});
  }, []);

  const handleOpenExportModal = () => {
    setSelectedPlace(null);
    setIsSelectingBbox(false);
    setSelectedBbox(null);
    setIsExportModalOpen(true);
  };

  const handleStartSelectBbox = () => {
    setSelectedPlace(null);
    setSelectedBbox(null);
    setIsExportModalOpen(false);
    setIsSelectingBbox(true);
  };

  const handleCancelSelectBbox = () => {
    setIsSelectingBbox(false);
    setSelectedBbox(null);
    setIsExportModalOpen(false);
  };

  const handleSelectBbox = (bbox: [number, number, number, number]) => {
    setSelectedBbox(bbox);
    setIsSelectingBbox(false);
    setIsExportModalOpen(true);
  };

  const handleToggleOfflinePack = useCallback(
    async (packId: string) => {
      const current = activeOfflinePacksRef.current;
      const isCurrentlyActive = current.some((pack) => pack.id === packId);

      if (isCurrentlyActive) {
        const next = sortPacksByPriority(current.filter((pack) => pack.id !== packId));
        setActiveOfflinePacksInProtocol(next);
        setActiveOfflinePacks(next);
        saveActiveOfflinePackIds(next.map((pack) => pack.id));

        if (next.length === 0 && sourceSelectionModeRef.current === 'offline') {
          setSourceSelectionMode('online');
          saveSourceSelectionMode('online');
        }
        return;
      }

      const pack = await getOfflinePack(packId);
      if (!pack) return;

      const latest = activeOfflinePacksRef.current;
      if (latest.some((item) => item.id === pack.id)) return;

      const wasEmpty = latest.length === 0;
      const next = sortPacksByPriority([...latest, pack]);
      setActiveOfflinePacksInProtocol(next);
      setActiveOfflinePacks(next);
      saveActiveOfflinePackIds(next.map((item) => item.id));

      if (wasEmpty) {
        if (sourceSelectionModeRef.current === 'auto') {
          if (!canUseLocalPc) {
            autoOfflineGraceUntilRef.current = Date.now() + 2500;
            setDebouncedInOfflinePackArea(true);
            setOfflineFocusRequest((prev) => ({ packId: pack.id, seq: (prev?.seq ?? 0) + 1 }));
          }
        } else {
          setSourceSelectionMode('offline');
          saveSourceSelectionMode('offline');
          setOfflineFocusRequest((prev) => ({ packId: pack.id, seq: (prev?.seq ?? 0) + 1 }));
        }
      }
    },
    [canUseLocalPc]
  );

  const handleFocusOfflinePack = useCallback(
    (packId: string) => {
      if (!activeOfflinePacksRef.current.some((pack) => pack.id === packId)) return;

      if (sourceSelectionModeRef.current === 'auto' && !canUseLocalPc) {
        autoOfflineGraceUntilRef.current = Date.now() + 2500;
        setDebouncedInOfflinePackArea(true);
      } else if (sourceSelectionModeRef.current !== 'offline') {
        setSourceSelectionMode('offline');
        saveSourceSelectionMode('offline');
      }

      setOfflineFocusRequest((prev) => ({ packId, seq: (prev?.seq ?? 0) + 1 }));
      setIsOfflinePacksOpen(false);
    },
    [canUseLocalPc]
  );

  const handleOfflinePacksChanged = useCallback(async () => {
    const current = activeOfflinePacksRef.current;
    if (current.length === 0) return;

    const results = await Promise.all(current.map((pack) => getOfflinePack(pack.id)));
    const remaining = sortPacksByPriority(
      results.filter((pack): pack is OfflinePackMeta => pack !== null)
    );

    if (remaining.length !== current.length) {
      setActiveOfflinePacksInProtocol(remaining);
      setActiveOfflinePacks(remaining);
      saveActiveOfflinePackIds(remaining.map((pack) => pack.id));
      if (remaining.length === 0 && sourceSelectionModeRef.current === 'offline') {
        setSourceSelectionMode('online');
        saveSourceSelectionMode('online');
      }
    }
  }, []);

  const handleSourceSelectionModeChange = useCallback(
    (nextMode: SourceSelectionMode) => {
      if (nextMode === 'offline' && activeOfflinePacksRef.current.length === 0) {
        setIsOfflinePacksOpen(true);
        return;
      }
      if (nextMode === 'pc-local' && !canUseLocalPc) {
        return;
      }
      setSourceSelectionMode(nextMode);
      saveSourceSelectionMode(nextMode);
    },
    [canUseLocalPc]
  );

  const [savedRoutesRefreshKey, setSavedRoutesRefreshKey] = useState(0);
  const skipNextRouteCalcRef = useRef(false);
  const [hikingPaceMode, setHikingPaceMode] = useState<HikingPaceMode>(() => loadHikingPaceMode());
  const [customSpeedKmh, setCustomSpeedKmh] = useState<number>(() => loadCustomSpeedKmh());

  const paceMultiplier = hikingPaceMode === 'custom' ? 4.0 / customSpeedKmh : 1.0;
  const analysis = useMemo(
    () => (route ? analyzeRoute(route, paceMultiplier) : null),
    [route, paceMultiplier]
  );

  const hoveredPoint = useMemo(() => {
    if (!analysis || hoveredPointIndex === null) return null;
    return analysis.points[hoveredPointIndex] ?? null;
  }, [analysis, hoveredPointIndex]);

  useEffect(() => {
    setHoveredPointIndex(null);
  }, [route]);

  const checkServer = useCallback(async () => {
    if (isStandalonePwa) {
      setServerStatus(null);
      setServerError(null);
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
  }, [isStandalonePwa]);

  useEffect(() => {
    void checkServer();
  }, [checkServer]);

  useEffect(() => {
    if (skipNextRouteCalcRef.current) {
      skipNextRouteCalcRef.current = false;
      return;
    }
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

    calculateRoute(waypoints, profile, controller.signal, {
      useLocalServer: Boolean(serverStatus),
      activeOfflinePacks,
      preferOffline: !isOnline || sourceSelectionMode === 'offline',
    })
      .then((result) => {
        setRoute(result);
      })
      .catch((err: unknown) => {
        if (err instanceof Error && err.name === 'AbortError') return;
        setRoutingError(err instanceof Error ? err.message : 'Nie udało się wyznaczyć trasy.');
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsRouting(false);
        }
      });

    return () => {
      controller.abort();
    };
  }, [waypoints, profile, serverStatus, activeOfflinePacks, isOnline, sourceSelectionMode]);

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

  const handleSelectSearchResult = useCallback((result: SearchResult) => {
    setSelectedPlace({
      name: result.name,
      kind: result.kind,
      kindLabel: result.kindLabel,
      ele: result.ele,
      lng: result.lng,
      lat: result.lat,
      subtitle: result.subtitle,
    });
    setIsSidebarOpen(true);
    setFocusPoint((prev) => ({
      lng: result.lng,
      lat: result.lat,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const handleSaveCurrentRoute = useCallback(async () => {
    if (!route || !analysis || analysis.totalDistanceM <= 0) return;
    const defaultName =
      waypoints.length >= 2 && waypoints[0].name && waypoints[waypoints.length - 1].name
        ? `${waypoints[0].name} – ${waypoints[waypoints.length - 1].name}`
        : `Trasa ${new Date().toLocaleDateString('pl-PL')}`;

    const name = window.prompt('Podaj nazwę trasy:', defaultName);
    if (!name || !name.trim()) return;

    await saveRoute({
      name: name.trim(),
      profile,
      waypoints,
      route,
      summary: {
        distanceM: analysis.totalDistanceM,
        durationSec: analysis.durationSec,
        ascendM: analysis.totalAscendM,
        descendM: analysis.totalDescendM,
      },
    });
    setSavedRoutesRefreshKey((k) => k + 1);
    setSidebarTab('saved');
    setIsSidebarOpen(true);
  }, [route, analysis, waypoints, profile]);

  const handleExportCurrentGpx = useCallback(() => {
    if (!route) return;
    const name =
      waypoints.length >= 2 && waypoints[0].name && waypoints[waypoints.length - 1].name
        ? `${waypoints[0].name} – ${waypoints[waypoints.length - 1].name}`
        : 'trasa-euromap';
    downloadGpxFile(name, exportRouteToGpx(name, route, waypoints));
  }, [route, waypoints]);

  const handleOpenSavedRoute = useCallback((saved: SavedRoute) => {
    skipNextRouteCalcRef.current = true;
    setSelectedPlace(null);
    setRoutingError(null);
    setProfile(saved.profile);
    setWaypoints(saved.waypoints);
    setRoute(saved.route);
    setHoveredPointIndex(null);
    setIsRouteStatsOpen(true);
    setSidebarTab('planner');
    setIsSidebarOpen(true);
    setFitBoundsTrigger((n) => n + 1);
  }, []);

  const handleSelectChartPoint = useCallback((point: AnalyzedRoutePoint) => {
    setFocusPoint((prev) => ({
      lng: point.lng,
      lat: point.lat,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

  const handleHikingPaceModeChange = useCallback((mode: HikingPaceMode) => {
    setHikingPaceMode(mode);
    try {
      localStorage.setItem(HIKING_PACE_MODE_KEY, mode);
    } catch {
      // Ignoruj błąd zapisu
    }
  }, []);

  const handleCustomSpeedKmhChange = useCallback((speed: number) => {
    setCustomSpeedKmh(speed);
    try {
      localStorage.setItem(HIKING_SPEED_KMH_KEY, String(speed));
    } catch {
      // Ignoruj błąd zapisu
    }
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
    onSaveRoute: () => void handleSaveCurrentRoute(),
    onExportGpx: handleExportCurrentGpx,
    hikingPaceMode,
    onHikingPaceModeChange: handleHikingPaceModeChange,
    customSpeedKmh,
    onCustomSpeedKmhChange: handleCustomSpeedKmhChange,
  };

  const controlPanelProps = {
    sourceMode,
    sourceSelectionMode,
    onSourceSelectionModeChange: handleSourceSelectionModeChange,
    activeOfflinePacks,
    layers,
    onToggleLayer: handleToggleLayer,
    serverStatus,
    serverError,
    isCheckingServer,
    onRefreshServer: checkServer,
    isOnline,
    isStandalonePwa,
    coords,
    isSelectingBbox,
    onStartSelectBbox: handleOpenExportModal,
    onCancelSelectBbox: handleCancelSelectBbox,
    onOpenOfflinePacks: () => setIsOfflinePacksOpen(true),
    onOpenShareApp: () => setIsShareAppOpen(true),
    theme,
    onSetTheme: setTheme,
  };

  const showDetailToggle = isDetailZoomAvailable && sourceMode !== 'offline';
  const showOfflineStatusPill = !isOnline || sourceSelectionMode === 'offline';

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
        activeOfflinePacks={activeOfflinePacks}
        offlineFocusRequest={offlineFocusRequest}
        restrictOfflineBounds={!isOnline || sourceSelectionMode === 'offline'}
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

      {/* Nakładka dla pływających elementów */}
      <div
        className={`pointer-events-none absolute inset-y-0 left-0 right-0 z-10 transition-[right] duration-200 ${
          isSidebarOpen ? 'md:right-96' : ''
        }`}
      >
        {/* Pływający przełącznik widoku */}
        {showDetailToggle && (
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

        {/* Dyskretna pigułka statusu (tylko przy braku sieci lub ręcznie wymuszonym trybie Offline) */}
        {showOfflineStatusPill && (
          <div
            className={`pointer-events-none absolute top-[6.6rem] right-3 left-auto translate-x-0 md:right-auto md:left-1/2 md:-translate-x-1/2 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border border-slate-200 dark:border-slate-700/80 shadow-md text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap ${
              showDetailToggle ? 'md:top-16' : 'md:top-3'
            }`}
          >
            {!isOnline ? (
              <>
                <WifiOff className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>{sourceMode === 'offline' ? 'Brak sieci • Offline' : 'Brak sieci'}</span>
              </>
            ) : (
              <>
                <CloudOff className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Tryb offline</span>
              </>
            )}
          </div>
        )}

        {/* Baner podczas rysowania prostokąta do eksportu */}
        {isSelectingBbox && (
          <div
            className={`pointer-events-auto absolute top-32 left-1/2 -translate-x-1/2 z-20 flex items-center gap-3 px-4 py-2 rounded-full bg-white/95 dark:bg-slate-900/95 border border-emerald-500/60 text-slate-900 dark:text-slate-100 text-xs font-medium shadow-xl whitespace-nowrap max-w-[calc(100%-1.5rem)] ${
              showDetailToggle && showOfflineStatusPill ? 'md:top-24' : 'md:top-16'
            }`}
          >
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

        {/* Wykres profilu wysokości */}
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
        onSelectSearchResult={handleSelectSearchResult}
        savedRoutesRefreshKey={savedRoutesRefreshKey}
        onOpenSavedRoute={handleOpenSavedRoute}
      />

      {/* Panel boczny po prawej (desktop) */}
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
        onSelectSearchResult={handleSelectSearchResult}
        savedRoutesRefreshKey={savedRoutesRefreshKey}
        onOpenSavedRoute={handleOpenSavedRoute}
      />

      {isExportModalOpen && !isSelectingBbox && (
        <ExportPackModal
          bbox={selectedBbox}
          onClose={handleCancelSelectBbox}
          onRedraw={handleStartSelectBbox}
        />
      )}

      {isOfflinePacksOpen && (
        <OfflinePacksModal
          activePackIds={activeOfflinePackIds}
          onClose={() => setIsOfflinePacksOpen(false)}
          onTogglePack={(packId) => void handleToggleOfflinePack(packId)}
          onFocusPack={handleFocusOfflinePack}
          onPacksChanged={() => void handleOfflinePacksChanged()}
        />
      )}

      {isShareAppOpen && <ShareAppModal onClose={() => setIsShareAppOpen(false)} />}
    </main>
  );
}
