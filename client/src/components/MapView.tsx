import { useCallback, useEffect, useRef } from 'react';
import maplibregl from 'maplibre-gl';
import type {
  LayerVisibility,
  MapSourceMode,
  ServerStatus,
  ZoomDetailMode,
} from '../types/map';
import type { RouteData, Waypoint } from '../types/route';
import type { AnalyzedRoutePoint, RouteAnalysis, RouteColorMode } from '../types/analysis';
import {
  buildLocalPcStyle,
  DETAIL_ZOOM_THRESHOLD,
  getActiveDemConfig,
  ONLINE_BASEMAP_STYLE_URL,
  ONLINE_OUTDOOR_HD_TILE_URL,
  ONLINE_TRAILS_TILE_URL,
  OVERLAY_IDS,
} from '../map/styles';
import { getContourProtocolUrl } from '../map/protocols';
import { registerTopoIcons, TOPO_ICON_IDS } from '../map/icons';
import { getServerBaseUrl } from '../services/serverApi';

interface MapViewProps {
  sourceMode: MapSourceMode;
  detailMode: ZoomDetailMode;
  serverStatus: ServerStatus | null;
  layers: LayerVisibility;
  isPlanningMode: boolean;
  waypoints: Waypoint[];
  route: RouteData | null;
  analysis: RouteAnalysis | null;
  routeColorMode: RouteColorMode;
  hoveredPoint: AnalyzedRoutePoint | null;
  focusPoint: { lng: number; lat: number; seq: number } | null;
  fitBoundsTrigger: number;
  onAddWaypoint: (coords: { lng: number; lat: number }) => void;
  onMoveWaypoint: (id: string, coords: { lng: number; lat: number }) => void;
  onRemoveWaypoint: (id: string) => void;
  onHoverPointIndexChange?: (index: number | null) => void;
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
  hitLayer: 'euromap-route-hit',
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

function createHoverMarkerElements(): {
  root: HTMLDivElement;
  badge: HTMLDivElement;
  dot: HTMLDivElement;
} {
  const root = document.createElement('div');
  root.style.pointerEvents = 'none';
  root.style.position = 'relative';
  root.style.display = 'flex';
  root.style.alignItems = 'center';
  root.style.justifyContent = 'center';

  const badge = document.createElement('div');
  badge.style.position = 'absolute';
  badge.style.bottom = '18px';
  badge.style.left = '50%';
  badge.style.transform = 'translateX(-50%)';
  badge.style.whiteSpace = 'nowrap';
  badge.style.padding = '3px 7px';
  badge.style.borderRadius = '9999px';
  badge.style.backgroundColor = 'rgba(15, 23, 42, 0.92)';
  badge.style.color = '#f8fafc';
  badge.style.border = '1px solid rgba(148, 163, 184, 0.45)';
  badge.style.boxShadow = '0 4px 12px rgba(0, 0, 0, 0.45)';
  badge.style.fontSize = '11px';
  badge.style.fontWeight = '700';
  badge.style.fontFamily = 'system-ui, sans-serif';

  const dot = document.createElement('div');
  dot.style.width = '18px';
  dot.style.height = '18px';
  dot.style.borderRadius = '9999px';
  dot.style.border = '3px solid #ffffff';
  dot.style.boxShadow = '0 0 0 4px rgba(15, 23, 42, 0.45), 0 3px 10px rgba(0, 0, 0, 0.55)';

  root.appendChild(badge);
  root.appendChild(dot);
  return { root, badge, dot };
}

function findNearestPointIndex(
  points: AnalyzedRoutePoint[],
  lng: number,
  lat: number
): number | null {
  if (points.length === 0) return null;
  const cosLat = Math.cos((lat * Math.PI) / 180);
  let bestIdx = 0;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < points.length; i++) {
    const dx = (points[i].lng - lng) * cosLat;
    const dy = points[i].lat - lat;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }
  return bestIdx;
}

export function MapView({
  sourceMode,
  detailMode,
  serverStatus,
  layers,
  isPlanningMode,
  waypoints,
  route,
  analysis,
  routeColorMode,
  hoveredPoint,
  focusPoint,
  fitBoundsTrigger,
  onAddWaypoint,
  onMoveWaypoint,
  onRemoveWaypoint,
  onHoverPointIndexChange,
  onMapCoordinatesChange,
  onDetailZoomAvailableChange,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const hoverMarkerRef = useRef<{
    marker: maplibregl.Marker;
    badge: HTMLDivElement;
    dot: HTMLDivElement;
    isAttached: boolean;
  } | null>(null);
  const lastMapHoverIdxRef = useRef<number | null>(null);
  const isFirstStyleRun = useRef(true);
  const lastDetailZoomState = useRef<boolean | null>(null);

  const layersRef = useRef<LayerVisibility>(layers);
  const detailModeRef = useRef<ZoomDetailMode>(detailMode);
  const serverStatusRef = useRef<ServerStatus | null>(serverStatus);
  const isPlanningModeRef = useRef(isPlanningMode);
  const routeRef = useRef<RouteData | null>(route);
  const analysisRef = useRef<RouteAnalysis | null>(analysis);
  const routeColorModeRef = useRef<RouteColorMode>(routeColorMode);
  const onAddWaypointRef = useRef(onAddWaypoint);
  const onMoveWaypointRef = useRef(onMoveWaypoint);
  const onRemoveWaypointRef = useRef(onRemoveWaypoint);
  const onHoverPointIndexChangeRef = useRef(onHoverPointIndexChange);
  const onMapCoordinatesChangeRef = useRef(onMapCoordinatesChange);
  const onDetailZoomAvailableChangeRef = useRef(onDetailZoomAvailableChange);

  layersRef.current = layers;
  detailModeRef.current = detailMode;
  serverStatusRef.current = serverStatus;
  isPlanningModeRef.current = isPlanningMode;
  routeRef.current = route;
  analysisRef.current = analysis;
  routeColorModeRef.current = routeColorMode;
  onAddWaypointRef.current = onAddWaypoint;
  onMoveWaypointRef.current = onMoveWaypoint;
  onRemoveWaypointRef.current = onRemoveWaypoint;
  onHoverPointIndexChangeRef.current = onHoverPointIndexChange;
  onMapCoordinatesChangeRef.current = onMapCoordinatesChange;
  onDetailZoomAvailableChangeRef.current = onDetailZoomAvailableChange;

  const ensureRouteLayers = useCallback((map: maplibregl.Map) => {
    const currentRoute = routeRef.current;
    const currentAnalysis = analysisRef.current;
    const currentColorMode = routeColorModeRef.current;

    const solidColor = currentRoute?.profile === 'car' ? '#2563eb' : '#9333ea';
    const hasColoredSegments = Boolean(
      currentAnalysis && currentAnalysis.coloredGeojson.features.length > 0
    );

    const routeData: GeoJSON.FeatureCollection = hasColoredSegments
      ? currentAnalysis!.coloredGeojson
      : currentRoute
        ? currentRoute.geojson
        : EMPTY_FEATURE_COLLECTION;

    const lineColorPaint: maplibregl.DataDrivenPropertyValueSpecification<string> =
      currentColorMode === 'slope' && hasColoredSegments
        ? ['coalesce', ['get', 'color'], solidColor]
        : solidColor;

    if (!map.getSource(ROUTE_IDS.source)) {
      map.addSource(ROUTE_IDS.source, {
        type: 'geojson',
        data: routeData,
      });
    } else {
      const src = map.getSource(ROUTE_IDS.source) as maplibregl.GeoJSONSource;
      src.setData(routeData);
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
          'line-color': lineColorPaint,
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 4.5, 14, 7],
        },
      });
    } else {
      map.setPaintProperty(ROUTE_IDS.lineLayer, 'line-color', lineColorPaint);
    }

    // Niewidoczna szersza warstwa trafień (24 px) do płynnego najeżdżania myszką na trasę
    if (!map.getLayer(ROUTE_IDS.hitLayer)) {
      map.addLayer({
        id: ROUTE_IDS.hitLayer,
        type: 'line',
        source: ROUTE_IDS.source,
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: {
          'line-color': '#000000',
          'line-width': 24,
          'line-opacity': 0,
        },
      });
    }
  }, []);

  const ensureTopoPoiLayers = useCallback((map: maplibregl.Map) => {
    const baseUrl = getServerBaseUrl();
    registerTopoIcons(map);

    if (!map.getSource(OVERLAY_IDS.topoPoisSource)) {
      map.addSource(OVERLAY_IDS.topoPoisSource, {
        type: 'geojson',
        data: `${baseUrl}/api/pois`,
      });
    }

    if (!map.getLayer(OVERLAY_IDS.topoWaterLabelLayer)) {
      map.addLayer({
        id: OVERLAY_IDS.topoWaterLabelLayer,
        type: 'symbol',
        source: OVERLAY_IDS.topoPoisSource,
        minzoom: 12,
        filter: ['==', ['get', 'kind'], 'water'],
        layout: {
          'symbol-sort-key': ['get', 'sortKey'],
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 15, 12.5],
          'text-max-width': 9,
        },
        paint: {
          'text-color': '#0c4a6e',
          'text-halo-color': 'rgba(255, 255, 255, 0.9)',
          'text-halo-width': 1.8,
        },
      });
    }

    if (!map.getLayer(OVERLAY_IDS.topoPassLayer)) {
      map.addLayer({
        id: OVERLAY_IDS.topoPassLayer,
        type: 'symbol',
        source: OVERLAY_IDS.topoPoisSource,
        minzoom: 12.5,
        filter: ['==', ['get', 'kind'], 'pass'],
        layout: {
          'symbol-sort-key': ['get', 'sortKey'],
          'icon-image': TOPO_ICON_IDS.pass,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.75, 15, 0.95],
          'text-field': [
            'case',
            ['!=', ['get', 'ele'], null],
            ['concat', ['get', 'name'], '\n', ['to-string', ['get', 'ele']]],
            ['get', 'name'],
          ],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 10, 15, 11.5],
          'text-anchor': 'top',
          'text-offset': [0, 0.65],
          'text-line-height': 1.1,
          'text-max-width': 10,
        },
        paint: {
          'text-color': '#44403c',
          'text-halo-color': 'rgba(255, 255, 255, 0.92)',
          'text-halo-width': 1.8,
        },
      });
    }

    if (!map.getLayer(OVERLAY_IDS.topoViewpointLayer)) {
      map.addLayer({
        id: OVERLAY_IDS.topoViewpointLayer,
        type: 'symbol',
        source: OVERLAY_IDS.topoPoisSource,
        minzoom: 13.5,
        filter: ['==', ['get', 'kind'], 'viewpoint'],
        layout: {
          'symbol-sort-key': ['get', 'sortKey'],
          'icon-image': TOPO_ICON_IDS.viewpoint,
          'icon-size': 0.85,
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.5,
          'text-anchor': 'top',
          'text-offset': [0, 0.75],
          'text-max-width': 9,
        },
        paint: {
          'text-color': '#0369a1',
          'text-halo-color': 'rgba(255, 255, 255, 0.92)',
          'text-halo-width': 1.6,
        },
      });
    }

    if (!map.getLayer(OVERLAY_IDS.topoPeakLayer)) {
      map.addLayer({
        id: OVERLAY_IDS.topoPeakLayer,
        type: 'symbol',
        source: OVERLAY_IDS.topoPoisSource,
        minzoom: 10.5,
        filter: ['==', ['get', 'kind'], 'peak'],
        layout: {
          'symbol-sort-key': ['get', 'sortKey'],
          'icon-image': TOPO_ICON_IDS.peak,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 10.5, 0.68, 14, 0.95],
          'text-field': [
            'case',
            ['!=', ['get', 'ele'], null],
            ['concat', ['get', 'name'], '\n', ['to-string', ['get', 'ele']]],
            ['get', 'name'],
          ],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10.5, 10, 14, 12.5],
          'text-anchor': 'top',
          'text-offset': [0, 0.72],
          'text-line-height': 1.12,
          'text-max-width': 11,
        },
        paint: {
          'text-color': '#1c1917',
          'text-halo-color': 'rgba(255, 255, 255, 0.95)',
          'text-halo-width': 2.2,
        },
      });
    }

    if (!map.getLayer(OVERLAY_IDS.topoHutLayer)) {
      map.addLayer({
        id: OVERLAY_IDS.topoHutLayer,
        type: 'symbol',
        source: OVERLAY_IDS.topoPoisSource,
        minzoom: 11,
        filter: ['==', ['get', 'kind'], 'hut'],
        layout: {
          'symbol-sort-key': ['get', 'sortKey'],
          'icon-image': TOPO_ICON_IDS.hut,
          'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.72, 14, 0.95],
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 14, 12],
          'text-anchor': 'top',
          'text-offset': [0, 0.85],
          'text-max-width': 11,
        },
        paint: {
          'text-color': '#991b1b',
          'text-halo-color': 'rgba(255, 255, 255, 0.95)',
          'text-halo-width': 2.2,
        },
      });
    }
  }, []);

  const applyOverlays = useCallback(
    (map: maplibregl.Map) => {
      const currentLayers = layersRef.current;
      const currentDetailMode = detailModeRef.current;
      const status = serverStatusRef.current;
      const baseUrl = getServerBaseUrl();
      const demConfig = getActiveDemConfig(status);

      const styleLayers = map.getStyle()?.layers ?? [];
      const firstSymbolLayerId = styleLayers.find((layer) => layer.type === 'symbol')?.id;

      // 1. Cieniowanie terenu (Hillshade)
      if (!map.getSource(OVERLAY_IDS.demSource)) {
        map.addSource(OVERLAY_IDS.demSource, {
          type: 'raster-dem',
          tiles: [demConfig.tileUrl],
          encoding: 'terrarium',
          tileSize: 256,
          maxzoom: demConfig.maxzoom,
        });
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
              'hillshade-exaggeration': status?.hasLocalDem ? 0.5 : 0.7,
              'hillshade-shadow-color': '#1e293b',
              'hillshade-highlight-color': '#ffffff',
              'hillshade-accent-color': '#334155',
            },
          },
          firstSymbolLayerId
        );
      }

      // 2. Ostre wektorowe warstwice w locie (maplibre-contour)
      if (!map.getSource(OVERLAY_IDS.contourSource)) {
        const contourUrl = getContourProtocolUrl(demConfig.tileUrl, demConfig.maxzoom);
        map.addSource(OVERLAY_IDS.contourSource, {
          type: 'vector',
          tiles: [contourUrl],
          maxzoom: 16,
        });
      }

      if (!map.getLayer(OVERLAY_IDS.contourLineLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.contourLineLayer,
            type: 'line',
            source: OVERLAY_IDS.contourSource,
            'source-layer': 'contours',
            minzoom: 11,
            layout: {
              visibility: currentLayers.contours ? 'visible' : 'none',
              'line-join': 'round',
            },
            paint: {
              'line-color': 'rgba(110, 74, 42, 0.52)',
              'line-width': ['match', ['get', 'level'], 1, 1.25, 0.55],
            },
          },
          firstSymbolLayerId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.contourLabelLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.contourLabelLayer,
            type: 'symbol',
            source: OVERLAY_IDS.contourSource,
            'source-layer': 'contours',
            minzoom: 12,
            filter: ['>', ['get', 'level'], 0],
            layout: {
              visibility: currentLayers.contours ? 'visible' : 'none',
              'symbol-placement': 'line',
              'text-size': 10,
              'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'],
              'text-font': ['Noto Sans Regular'],
              'text-padding': 6,
            },
            paint: {
              'text-color': '#6b4226',
              'text-halo-color': 'rgba(255, 255, 255, 0.85)',
              'text-halo-width': 1.4,
            },
          },
          firstSymbolLayerId
        );
      }

      // 3. Warstwa szlaków turystycznych Europy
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

      // 4. Szczyty, przełęcze, schroniska i stawy (ostre ikony HiDPI)
      ensureTopoPoiLayers(map);

      // 5. Opcjonalna warstwa Góry HD (przykrywa wektor i ikony, pod trasą)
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

      // 6. Warstwa wyznaczonej trasy ZAWSZE na samym wierzchu
      ensureRouteLayers(map);
    },
    [ensureRouteLayers, ensureTopoPoiLayers]
  );

  // Inicjalizacja instancji MapLibre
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

    // Synchronizacja Mapa -> Wykres (najechanie na linię trasy podświetla punkt na wykresie)
    map.on('mousemove', ROUTE_IDS.hitLayer, (e) => {
      const currentPoints = analysisRef.current?.points;
      if (!currentPoints || currentPoints.length === 0) return;

      if (!isPlanningModeRef.current) {
        map.getCanvas().style.cursor = 'pointer';
      }

      const idx = findNearestPointIndex(currentPoints, e.lngLat.lng, e.lngLat.lat);
      if (idx !== lastMapHoverIdxRef.current) {
        lastMapHoverIdxRef.current = idx;
        onHoverPointIndexChangeRef.current?.(idx);
      }
    });

    map.on('mouseleave', ROUTE_IDS.hitLayer, () => {
      map.getCanvas().style.cursor = isPlanningModeRef.current ? 'crosshair' : '';
      if (lastMapHoverIdxRef.current !== null) {
        lastMapHoverIdxRef.current = null;
        onHoverPointIndexChangeRef.current?.(null);
      }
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
      if (hoverMarkerRef.current) {
        hoverMarkerRef.current.marker.remove();
        hoverMarkerRef.current = null;
      }
      map.remove();
      mapRef.current = null;
      isFirstStyleRun.current = true;
      lastDetailZoomState.current = null;
      lastMapHoverIdxRef.current = null;
    };
  }, [applyOverlays]);

  // Kursor w trybie planowania
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = isPlanningMode ? 'crosshair' : '';
  }, [isPlanningMode]);

  // Zmiana źródła podkładu Online <-> Lokalny PC (z isFirstStyleRun oraz { diff: false })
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

  // Przełączanie widoczności szlaków, cieniowania i warstwic wektorowych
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

    const contourVis = layers.contours ? 'visible' : 'none';
    if (map.getLayer(OVERLAY_IDS.contourLineLayer)) {
      map.setLayoutProperty(OVERLAY_IDS.contourLineLayer, 'visibility', contourVis);
    }
    if (map.getLayer(OVERLAY_IDS.contourLabelLayer)) {
      map.setLayoutProperty(OVERLAY_IDS.contourLabelLayer, 'visibility', contourVis);
    }
  }, [layers]);

  // Błyskawiczne przełączanie Wektor <-> Góry HD (bez przeładowywania stylu)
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

  // Aktualizacja trasy i trybu kolorowania (Nachylenie % <-> Jednolity)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.isStyleLoaded()) {
      ensureRouteLayers(map);
    } else {
      map.once('load', () => ensureRouteLayers(map));
    }
  }, [route, analysis, routeColorMode, ensureRouteLayers]);

  // Synchronizacja Wykres -> Mapa: znacznik aktywnego punktu trasy z etykietą % i m n.p.m.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!hoveredPoint) {
      if (hoverMarkerRef.current?.isAttached) {
        hoverMarkerRef.current.marker.remove();
        hoverMarkerRef.current.isAttached = false;
      }
      return;
    }

    if (!hoverMarkerRef.current) {
      const { root, badge, dot } = createHoverMarkerElements();
      const marker = new maplibregl.Marker({ element: root, anchor: 'center' });
      hoverMarkerRef.current = { marker, badge, dot, isAttached: false };
    }

    const { marker, badge, dot } = hoverMarkerRef.current;
    const sign = hoveredPoint.gradePercent > 0 ? '+' : '';
    const dotColor =
      routeColorMode === 'slope'
        ? hoveredPoint.color
        : route?.profile === 'car'
          ? '#2563eb'
          : '#9333ea';

    dot.style.backgroundColor = dotColor;
    badge.textContent = `${sign}${hoveredPoint.gradePercent.toFixed(1)}% • ${Math.round(
      hoveredPoint.smoothedEle
    )} m`;

    marker.setLngLat([hoveredPoint.lng, hoveredPoint.lat]);
    if (!hoverMarkerRef.current.isAttached) {
      marker.addTo(map);
      hoverMarkerRef.current.isAttached = true;
    }
  }, [hoveredPoint, routeColorMode, route?.profile]);

  // Płynne wycentrowanie mapy po kliknięciu w wybrany punkt na wykresie
  useEffect(() => {
    if (!focusPoint) return;
    const map = mapRef.current;
    if (!map) return;

    map.easeTo({
      center: [focusPoint.lng, focusPoint.lat],
      zoom: Math.max(map.getZoom(), 14),
      duration: 450,
    });
  }, [focusPoint]);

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
