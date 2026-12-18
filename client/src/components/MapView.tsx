import { useCallback, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import type {
  LayerVisibility,
  MapSourceMode,
  ServerStatus,
  ZoomDetailMode,
} from '../types/map';
import type { RouteData, Waypoint } from '../types/route';
import {
  buildLocalPcStyle,
  DETAIL_ZOOM_THRESHOLD,
  ONLINE_BASEMAP_STYLE_URL,
  ONLINE_DEM_TILE_URL,
  ONLINE_OUTDOOR_HD_TILE_URL,
  ONLINE_TRAILS_TILE_URL,
  OVERLAY_IDS,
} from '../map/styles';
import { getServerBaseUrl } from '../services/serverApi';

interface MapViewProps {
  sourceMode: MapSourceMode;
  detailMode: ZoomDetailMode;
  serverStatus: ServerStatus | null;
  layers: LayerVisibility;
  isPlanningMode: boolean;
  waypoints: Waypoint[];
  route: RouteData | null;
  fitBoundsTrigger: number;
  onAddWaypoint: (coords: { lng: number; lat: number }) => void;
  onMoveWaypoint: (id: string, coords: { lng: number; lat: number }) => void;
  onRemoveWaypoint: (id: string) => void;
  onMapCoordinatesChange?: (coords: { lng: number; lat: number; zoom: number }) => void;
  onDetailZoomAvailableChange?: (available: boolean) => void;
}

const INITIAL_CENTER: [number, number] = [19.95, 49.25];
const INITIAL_ZOOM = 11;

const ROUTE_IDS = {
  source: 'euromap-route-source',
  shadowLayer: 'euromap-route-shadow',
  casingLayer: 'euromap-route-casing',
  lineLayer: 'euromap-route-line',
} as const;

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

function createMarkerElement(index: number, total: number): HTMLDivElement {
  const isStart = index === 0;
  const isEnd = index === total - 1 && total > 1;
  const bg = isStart ? '#10b981' : isEnd ? '#ef4444' : '#f59e0b';
  const label = String(index + 1);

  const el = document.createElement('div');
  el.style.width = '34px';
  el.style.height = '34px';
  el.style.borderRadius = '9999px';
  el.style.backgroundColor = bg;
  el.style.color = '#ffffff';
  el.style.border = '3px solid #ffffff';
  el.style.boxShadow = '0 4px 14px rgba(0, 0, 0, 0.65)';
  el.style.display = 'flex';
  el.style.alignItems = 'center';
  el.style.justifyContent = 'center';
  el.style.fontWeight = '800';
  el.style.fontSize = '15px';
  el.style.fontFamily = 'system-ui, sans-serif';
  el.style.cursor = 'grab';
  el.style.userSelect = 'none';
  el.title = `Punkt ${label} • Przeciągnij, aby zmienić trasę • Prawy klik = usuń`;
  el.textContent = label;
  return el;
}

export function MapView({
  sourceMode,
  detailMode,
  serverStatus,
  layers,
  isPlanningMode,
  waypoints,
  route,
  fitBoundsTrigger,
  onAddWaypoint,
  onMoveWaypoint,
  onRemoveWaypoint,
  onMapCoordinatesChange,
  onDetailZoomAvailableChange,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const isFirstStyleRun = useRef(true);
  const lastDetailZoomState = useRef<boolean | null>(null);

  const layersRef = useRef<LayerVisibility>(layers);
  const detailModeRef = useRef<ZoomDetailMode>(detailMode);
  const serverStatusRef = useRef<ServerStatus | null>(serverStatus);
  const isPlanningModeRef = useRef(isPlanningMode);
  const routeRef = useRef<RouteData | null>(route);
  const onAddWaypointRef = useRef(onAddWaypoint);
  const onMoveWaypointRef = useRef(onMoveWaypoint);
  const onRemoveWaypointRef = useRef(onRemoveWaypoint);
  const onMapCoordinatesChangeRef = useRef(onMapCoordinatesChange);
  const onDetailZoomAvailableChangeRef = useRef(onDetailZoomAvailableChange);

  layersRef.current = layers;
  detailModeRef.current = detailMode;
  serverStatusRef.current = serverStatus;
  isPlanningModeRef.current = isPlanningMode;
  routeRef.current = route;
  onAddWaypointRef.current = onAddWaypoint;
  onMoveWaypointRef.current = onMoveWaypoint;
  onRemoveWaypointRef.current = onRemoveWaypoint;
  onMapCoordinatesChangeRef.current = onMapCoordinatesChange;
  onDetailZoomAvailableChangeRef.current = onDetailZoomAvailableChange;

  const ensureRouteLayers = useCallback((map: maplibregl.Map) => {
    const currentRoute = routeRef.current;
    const lineColor = currentRoute?.profile === 'car' ? '#2563eb' : '#9333ea';

    if (!map.getSource(ROUTE_IDS.source)) {
      map.addSource(ROUTE_IDS.source, {
        type: 'geojson',
        data: currentRoute ? currentRoute.geojson : EMPTY_FEATURE_COLLECTION,
      });
    } else {
      const src = map.getSource(ROUTE_IDS.source) as maplibregl.GeoJSONSource;
      src.setData(currentRoute ? currentRoute.geojson : EMPTY_FEATURE_COLLECTION);
    }

    if (!map.getLayer(ROUTE_IDS.shadowLayer)) {
      map.addLayer({
        id: ROUTE_IDS.shadowLayer,
        type: 'line',
        source: ROUTE_IDS.source,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#0f172a',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 9, 14, 14],
          'line-opacity': 0.55,
        },
      });
    }

    if (!map.getLayer(ROUTE_IDS.casingLayer)) {
      map.addLayer({
        id: ROUTE_IDS.casingLayer,
        type: 'line',
        source: ROUTE_IDS.source,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 7, 14, 11],
          'line-opacity': 0.95,
        },
      });
    }

    if (!map.getLayer(ROUTE_IDS.lineLayer)) {
      map.addLayer({
        id: ROUTE_IDS.lineLayer,
        type: 'line',
        source: ROUTE_IDS.source,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': lineColor,
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4.5, 14, 7],
        },
      });
    } else {
      map.setPaintProperty(ROUTE_IDS.lineLayer, 'line-color', lineColor);
    }
  }, []);

  const applyOverlays = useCallback(
    (map: maplibregl.Map) => {
      const currentLayers = layersRef.current;
      const currentDetailMode = detailModeRef.current;
      const status = serverStatusRef.current;
      const baseUrl = getServerBaseUrl();

      const styleLayers = map.getStyle()?.layers ?? [];
      const firstSymbolLayerId = styleLayers.find((layer) => layer.type === 'symbol')?.id;

      // 1. Cieniowanie terenu (Hillshade) – dokładnie jak w bazowym wektorze
      if (!map.getSource(OVERLAY_IDS.demSource)) {
        const localDemFile = status?.detected.dem;
        const demSourceConfig: maplibregl.RasterDEMSourceSpecification = localDemFile
          ? {
              type: 'raster-dem',
              url: `pmtiles://${baseUrl}/maps/${encodeURIComponent(localDemFile)}`,
              encoding: 'terrarium',
              tileSize: 256,
              maxzoom: 12,
            }
          : {
              type: 'raster-dem',
              tiles: [ONLINE_DEM_TILE_URL],
              encoding: 'terrarium',
              tileSize: 256,
              maxzoom: 12,
            };

        map.addSource(OVERLAY_IDS.demSource, demSourceConfig);
      }

      if (!map.getLayer(OVERLAY_IDS.hillshadeLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.hillshadeLayer,
            type: 'hillshade',
            source: OVERLAY_IDS.demSource,
            layout: {
              visibility: currentLayers.hillshade ? 'visible' : 'none',
            },
            paint: {
              'hillshade-exaggeration': 0.7,
              'hillshade-shadow-color': '#1e293b',
              'hillshade-highlight-color': '#ffffff',
              'hillshade-accent-color': '#334155',
            },
          },
          firstSymbolLayerId
        );
      }

      // 2. Warstwa szlaków turystycznych Europy (Waymarked Trails)
      if (!map.getSource(OVERLAY_IDS.trailsSource)) {
        const localTrailsFile = status?.detected.trails;
        const trailsSourceConfig: maplibregl.RasterSourceSpecification = localTrailsFile
          ? {
              type: 'raster',
              url: `pmtiles://${baseUrl}/maps/${encodeURIComponent(localTrailsFile)}`,
              tileSize: 256,
            }
          : {
              type: 'raster',
              tiles: [ONLINE_TRAILS_TILE_URL],
              tileSize: 256,
              maxzoom: 17,
              attribution: '© Waymarked Trails',
            };

        map.addSource(OVERLAY_IDS.trailsSource, trailsSourceConfig);
      }

      if (!map.getLayer(OVERLAY_IDS.trailsLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.trailsLayer,
            type: 'raster',
            source: OVERLAY_IDS.trailsSource,
            layout: {
              visibility: currentLayers.trails ? 'visible' : 'none',
            },
            paint: {
              'raster-opacity': 0.95,
            },
          },
          firstSymbolLayerId
        );
      }

      // 3. Opcjonalna warstwa Góry HD (aktywna wyłącznie przy zbliżeniu >= z11 i gdy użytkownik ją wybierze)
      if (!map.getSource(OVERLAY_IDS.outdoorHdSource)) {
        map.addSource(OVERLAY_IDS.outdoorHdSource, {
          type: 'raster',
          tiles: [ONLINE_OUTDOOR_HD_TILE_URL],
          tileSize: 256,
          maxzoom: 18,
          attribution: '© Freemap Slovakia',
        });
      }

      if (!map.getLayer(OVERLAY_IDS.outdoorHdLayer)) {
        map.addLayer({
          id: OVERLAY_IDS.outdoorHdLayer,
          type: 'raster',
          source: OVERLAY_IDS.outdoorHdSource,
          minzoom: DETAIL_ZOOM_THRESHOLD,
          layout: {
            visibility: currentDetailMode === 'outdoor-hd' ? 'visible' : 'none',
          },
          paint: {
            'raster-opacity': 1,
          },
        });
      }

      // 4. Warstwa wyznaczonej trasy ZAWSZE na samym wierzchu (nad Wektorem i nad Górami HD)
      ensureRouteLayers(map);
    },
    [ensureRouteLayers]
  );

  // Inicjalizacja instancji MapLibre (zawsze na bazowym wektorze)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: ONLINE_BASEMAP_STYLE_URL,
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
      maxPitch: 60,
      attributionControl: { compact: true },
    });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');

    const handleStyleReady = () => {
      applyOverlays(map);
    };

    map.on('load', handleStyleReady);
    map.on('style.load', handleStyleReady);

    map.on('click', (e) => {
      if (!isPlanningModeRef.current) return;
      onAddWaypointRef.current({ lng: e.lngLat.lng, lat: e.lngLat.lat });
    });

    const syncDetailZoomState = () => {
      const available = map.getZoom() >= DETAIL_ZOOM_THRESHOLD;
      if (lastDetailZoomState.current !== available) {
        lastDetailZoomState.current = available;
        onDetailZoomAvailableChangeRef.current?.(available);
      }
    };

    const emitCoords = () => {
      const center = map.getCenter();
      onMapCoordinatesChangeRef.current?.({
        lng: center.lng,
        lat: center.lat,
        zoom: map.getZoom(),
      });
      syncDetailZoomState();
    };

    map.on('zoom', syncDetailZoomState);
    map.on('moveend', emitCoords);
    map.on('load', emitCoords);

    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      map.remove();
      mapRef.current = null;
      isFirstStyleRun.current = true;
      lastDetailZoomState.current = null;
    };
  }, [applyOverlays]);

  // Kursor w trybie planowania
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = isPlanningMode ? 'crosshair' : '';
  }, [isPlanningMode]);

  // Zmiana źródła podkładu Online <-> Lokalny PC (z { diff: false }, żeby zawsze odpalić style.load)
  useEffect(() => {
    if (isFirstStyleRun.current) {
      isFirstStyleRun.current = false;
      return;
    }

    const map = mapRef.current;
    if (!map) return;

    if (sourceMode === 'pc-local' && serverStatus?.detected.basemap) {
      map.setStyle(buildLocalPcStyle(serverStatus.detected.basemap), { diff: false });
    } else if (sourceMode === 'online') {
      map.setStyle(ONLINE_BASEMAP_STYLE_URL, { diff: false });
    }
  }, [sourceMode, serverStatus?.detected.basemap]);

  // Przełączanie widoczności szlaków i cieniowania terenu
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    if (map.getLayer(OVERLAY_IDS.trailsLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.trailsLayer,
        'visibility',
        layers.trails ? 'visible' : 'none'
      );
    }

    if (map.getLayer(OVERLAY_IDS.hillshadeLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.hillshadeLayer,
        'visibility',
        layers.hillshade ? 'visible' : 'none'
      );
    }
  }, [layers]);

  // Błyskawiczne przełączanie Wektor <-> Góry HD (bez przeładowywania stylu!)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    if (map.getLayer(OVERLAY_IDS.outdoorHdLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.outdoorHdLayer,
        'visibility',
        detailMode === 'outdoor-hd' ? 'visible' : 'none'
      );
    }
  }, [detailMode]);

  // Aktualizacja trasy na mapie
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.isStyleLoaded()) {
      ensureRouteLayers(map);
    } else {
      map.once('load', () => ensureRouteLayers(map));
    }
  }, [route, ensureRouteLayers]);

  // Markery 1, 2, 3...
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((marker) => marker.remove());
    markersRef.current = [];

    waypoints.forEach((wp, index) => {
      const el = createMarkerElement(index, waypoints.length);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
      });

      el.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onRemoveWaypointRef.current(wp.id);
      });

      const marker = new maplibregl.Marker({
        element: el,
        draggable: true,
      })
        .setLngLat([wp.lng, wp.lat])
        .addTo(map);

      marker.on('dragstart', () => {
        el.style.cursor = 'grabbing';
      });

      marker.on('dragend', () => {
        el.style.cursor = 'grab';
        const pos = marker.getLngLat();
        onMoveWaypointRef.current(wp.id, { lng: pos.lng, lat: pos.lat });
      });

      markersRef.current.push(marker);
    });
  }, [waypoints]);

  // Dopasowanie widoku do trasy
  useEffect(() => {
    if (fitBoundsTrigger === 0) return;
    const map = mapRef.current;
    if (!map || !route || route.points.length === 0) return;

    const bounds = new maplibregl.LngLatBounds();
    for (const pt of route.points) {
      bounds.extend([pt.lng, pt.lat]);
    }
    map.fitBounds(bounds, { padding: 80, maxZoom: 15, duration: 600 });
  }, [fitBoundsTrigger, route]);

  return <div ref={containerRef} className="w-full h-full" />;
}
