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
import { registerTopoIcons, TOPO_ICON_IDS, TOPO_PATTERN_IDS } from '../map/icons';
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

  const sourceModeRef = useRef<MapSourceMode>(sourceMode);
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

  sourceModeRef.current = sourceMode;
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
    const isLocal = sourceModeRef.current === 'pc-local';

    // Protomaps udostępnia Regular/Medium/Italic, a OpenFreeMap Liberty Regular/Bold/Italic
    const fontStrong: string[] = [isLocal ? 'Noto Sans Medium' : 'Noto Sans Bold'];
    const fontItalic: string[] = ['Noto Sans Italic'];

    if (!map.getSource(OVERLAY_IDS.topoPoisSource)) {
      map.addSource(OVERLAY_IDS.topoPoisSource, {
        type: 'geojson',
        data: `${baseUrl}/api/pois`,
      });
    }

    // 1. Stawy i jeziora górskie (kursywa, wyraźny kontrast na niebieskiej wodzie)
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
          'text-font': fontItalic,
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 15, 12.5],
          'text-max-width': 9,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#0b4f7c',
          'text-halo-color': 'rgba(255, 255, 255, 0.94)',
          'text-halo-width': 2.0,
        },
      });
    }

    // 2. Przełęcze (delikatna kursywa, żeby odróżniały się od szczytów)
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
          'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.72, 15, 0.9],
          'icon-padding': 3,
          'text-field': [
            'case',
            ['!=', ['get', 'ele'], null],
            [
              'format',
              ['get', 'name'],
              {},
              '\n',
              {},
              ['to-string', ['get', 'ele']],
              { 'font-scale': 0.9, 'text-color': '#57534e' },
            ],
            ['get', 'name'],
          ],
          'text-font': fontItalic,
          'text-size': ['interpolate', ['linear'], ['zoom'], 12.5, 9.5, 15, 11.2],
          'text-anchor': 'top',
          'text-offset': [0, 0.55],
          'text-line-height': 1.1,
          'text-max-width': 10,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#3f3b37',
          'text-halo-color': 'rgba(255, 255, 255, 0.94)',
          'text-halo-width': 1.9,
        },
      });
    }

    // 3. Punkty widokowe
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
          'icon-size': 0.82,
          'icon-padding': 3,
          'text-field': ['get', 'name'],
          'text-font': fontItalic,
          'text-size': 10,
          'text-anchor': 'top',
          'text-offset': [0, 0.7],
          'text-max-width': 9,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#0369a1',
          'text-halo-color': 'rgba(255, 255, 255, 0.92)',
          'text-halo-width': 1.7,
        },
      });
    }

    // 4. Szczyty (czysty trójkąt z halo + mocniejszy krój + hierarchia dla szczytów >= 2200 m)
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
          'icon-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.5,
            ['case', ['>=', ['coalesce', ['get', 'ele'], 0], 2200], 0.78, 0.56],
            14.5,
            ['case', ['>=', ['coalesce', ['get', 'ele'], 0], 2200], 1.05, 0.78],
          ],
          'icon-padding': 3,
          'text-field': [
            'case',
            ['!=', ['get', 'ele'], null],
            [
              'format',
              ['get', 'name'],
              {},
              '\n',
              {},
              ['to-string', ['get', 'ele']],
              { 'font-scale': 0.88, 'text-color': '#44403c' },
            ],
            ['get', 'name'],
          ],
          'text-font': fontStrong,
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.5,
            ['case', ['>=', ['coalesce', ['get', 'ele'], 0], 2200], 10.5, 9],
            14.5,
            ['case', ['>=', ['coalesce', ['get', 'ele'], 0], 2200], 13, 11],
          ],
          'text-anchor': 'top',
          'text-offset': [0, 0.5],
          'text-line-height': 1.1,
          'text-max-width': 11,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#18181b',
          'text-halo-color': 'rgba(255, 255, 255, 0.96)',
          'text-halo-width': 2.4,
        },
      });
    }

    // 5. Schroniska górskie (czerwona ikona domku HiDPI + wyraźna nazwa)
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
          'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.74, 14, 0.96],
          'icon-padding': 3,
          'text-field': ['get', 'name'],
          'text-font': fontStrong,
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 14, 12],
          'text-anchor': 'top',
          'text-offset': [0, 0.82],
          'text-max-width': 11,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#991b1b',
          'text-halo-color': 'rgba(255, 255, 255, 0.96)',
          'text-halo-width': 2.3,
        },
      });
    }
  }, []);

  const applyOverlays = useCallback(
    (map: maplibregl.Map) => {
      const currentSourceMode = sourceModeRef.current;
      const currentLayers = layersRef.current;
      const currentDetailMode = detailModeRef.current;
      const status = serverStatusRef.current;
      const baseUrl = getServerBaseUrl();
      const demConfig = getActiveDemConfig(status);

      // Rejestracja ikon i dużych bezszwowych faktur HiDPI (256×256 @2x)
      registerTopoIcons(map);

      const styleLayers = map.getStyle()?.layers ?? [];
      const firstSymbolLayerId = styleLayers.find((layer) => layer.type === 'symbol')?.id;
      const terrainBeforeId = map.getLayer('water-fill')
        ? 'water-fill'
        : map.getLayer('water')
          ? 'water'
          : firstSymbolLayerId;

      // 1. Pokrycie alpejskie (hale, kosodrzewina, gołe skały, piargi, lodowczyki) – POD wodą i hillshade
      if (!map.getSource(OVERLAY_IDS.topoTerrainSource)) {
        map.addSource(OVERLAY_IDS.topoTerrainSource, {
          type: 'geojson',
          data: `${baseUrl}/api/topo-terrain`,
        });
      }

      if (!map.getLayer(OVERLAY_IDS.topoFellLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoFellLayer,
            type: 'fill',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 10.5,
            filter: ['==', ['get', 'kind'], 'fell'],
            paint: {
              'fill-color': '#e7eed2',
              'fill-opacity': 0.88,
            },
          },
          terrainBeforeId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.topoScrubLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoScrubLayer,
            type: 'fill',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 10.5,
            filter: ['==', ['get', 'kind'], 'scrub'],
            paint: {
              'fill-pattern': TOPO_PATTERN_IDS.scrub,
              'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10.5, 0.76, 13, 0.94],
            },
          },
          terrainBeforeId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.topoRockLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoRockLayer,
            type: 'fill',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 10.5,
            filter: ['==', ['get', 'kind'], 'bare_rock'],
            paint: {
              'fill-pattern': TOPO_PATTERN_IDS.rock,
              'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10.5, 0.78, 13, 0.96],
            },
          },
          terrainBeforeId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.topoScreeLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoScreeLayer,
            type: 'fill',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 10.5,
            filter: ['==', ['get', 'kind'], 'scree'],
            paint: {
              'fill-pattern': TOPO_PATTERN_IDS.scree,
              'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10.5, 0.76, 13, 0.96],
            },
          },
          terrainBeforeId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.topoGlacierLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoGlacierLayer,
            type: 'fill',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 10.5,
            filter: ['==', ['get', 'kind'], 'glacier'],
            paint: {
              'fill-pattern': TOPO_PATTERN_IDS.glacier,
              'fill-opacity': 0.96,
            },
          },
          terrainBeforeId
        );
      }

      // 2. Cieniowanie terenu – NAD fakturami, POD wodą (lżejsze dla SRTM, żeby nie zamulało skał)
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
              'hillshade-illumination-direction': 315,
              'hillshade-exaggeration': status?.hasLocalDem ? 0.38 : 0.26,
              'hillshade-shadow-color': '#5a6778',
              'hillshade-highlight-color': '#fffef9',
              'hillshade-accent-color': '#8592a1',
            },
          },
          terrainBeforeId
        );
      }

      // 3. Delikatne, chłodnoszare warstwice wektorowe – POD wodą i drogami, rzadkie podpisy (720 px)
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
              'line-color': [
                'match',
                ['get', 'level'],
                1,
                'rgba(82, 74, 64, 0.44)',
                'rgba(98, 90, 80, 0.2)',
              ],
              'line-width': ['match', ['get', 'level'], 1, 0.9, 0.42],
            },
          },
          terrainBeforeId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.contourLabelLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.contourLabelLayer,
            type: 'symbol',
            source: OVERLAY_IDS.contourSource,
            'source-layer': 'contours',
            minzoom: 12.5,
            filter: ['>', ['get', 'level'], 0],
            layout: {
              visibility: currentLayers.contours ? 'visible' : 'none',
              'symbol-placement': 'line',
              'symbol-spacing': 720,
              'text-max-angle': 25,
              'text-size': 9,
              'text-field': ['number-format', ['get', 'ele'], {}],
              'text-font': ['Noto Sans Regular'],
              'text-padding': 16,
            },
            paint: {
              'text-color': 'rgba(78, 70, 60, 0.82)',
              'text-halo-color': 'rgba(255, 255, 255, 0.82)',
              'text-halo-width': 1.3,
            },
          },
          terrainBeforeId
        );
      }

      // 4. Urwiska i krawędzie skalne (mocniejszy kontrast i wyraźniejsze ząbki)
      if (!map.getLayer(OVERLAY_IDS.topoCliffLineLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoCliffLineLayer,
            type: 'line',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 11.5,
            filter: ['==', ['get', 'kind'], 'cliff'],
            paint: {
              'line-color': '#292524',
              'line-width': ['interpolate', ['linear'], ['zoom'], 11.5, 0.85, 15, 1.6],
              'line-opacity': 0.92,
            },
          },
          firstSymbolLayerId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.topoCliffTickLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoCliffTickLayer,
            type: 'symbol',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 12.2,
            filter: ['==', ['get', 'kind'], 'cliff'],
            layout: {
              'symbol-placement': 'line',
              'symbol-spacing': 11,
              'icon-image': TOPO_ICON_IDS.cliffTick,
              'icon-size': ['interpolate', ['linear'], ['zoom'], 12.2, 0.65, 15, 1.0],
              'icon-rotation-alignment': 'map',
              'icon-keep-upright': false,
              'icon-allow-overlap': true,
              'icon-ignore-placement': true,
            },
          },
          firstSymbolLayerId
        );
      }

      // 5. Szlaki turystyczne: w trybie Lokalny PC ostre wektorowe w prawdziwych kolorach
      const useVectorTrails = Boolean(
        status?.hasLocalVectorTrails && currentSourceMode === 'pc-local'
      );

      if (!map.getSource(OVERLAY_IDS.topoTrailsSource)) {
        map.addSource(OVERLAY_IDS.topoTrailsSource, {
          type: 'geojson',
          data: `${baseUrl}/api/topo-trails`,
        });
      }

      if (!map.getLayer(OVERLAY_IDS.topoTrailsCasingLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoTrailsCasingLayer,
            type: 'line',
            source: OVERLAY_IDS.topoTrailsSource,
            minzoom: 10,
            layout: {
              visibility: currentLayers.trails && useVectorTrails ? 'visible' : 'none',
              'line-join': 'round',
              'line-cap': 'round',
            },
            paint: {
              'line-color': [
                'case',
                ['==', ['get', 'colorKey'], 'yellow'],
                'rgba(255, 255, 255, 0.95)',
                'rgba(255, 255, 255, 0.88)',
              ],
              'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2.8, 15, 5.4],
              'line-offset': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                ['*', ['get', 'offset'], 2.2],
                15,
                ['*', ['get', 'offset'], 4.2],
              ],
            },
          },
          firstSymbolLayerId
        );
      }

      if (!map.getLayer(OVERLAY_IDS.topoTrailsLineLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoTrailsLineLayer,
            type: 'line',
            source: OVERLAY_IDS.topoTrailsSource,
            minzoom: 10,
            layout: {
              visibility: currentLayers.trails && useVectorTrails ? 'visible' : 'none',
              'line-join': 'round',
              'line-cap': 'round',
            },
            paint: {
              'line-color': [
                'match',
                ['get', 'colorKey'],
                'yellow',
                '#d99600',
                'red',
                '#d62424',
                'blue',
                '#1d4ed8',
                'green',
                '#15803d',
                'black',
                '#1c1917',
                ['coalesce', ['get', 'color'], '#d62424'],
              ],
              'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1.5, 15, 3.0],
              'line-dasharray': [2.8, 1.3],
              'line-offset': [
                'interpolate',
                ['linear'],
                ['zoom'],
                10,
                ['*', ['get', 'offset'], 2.2],
                15,
                ['*', ['get', 'offset'], 4.2],
              ],
            },
          },
          firstSymbolLayerId
        );
      }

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
              visibility: currentLayers.trails && !useVectorTrails ? 'visible' : 'none',
            },
            paint: {
              'raster-opacity': 0.95,
            },
          },
          firstSymbolLayerId
        );
      }

      // 6. Szczyty, przełęcze, schroniska i stawy (ostre ikony HiDPI)
      ensureTopoPoiLayers(map);

      // 7. Opcjonalna warstwa Góry HD (przykrywa wektor i ikony, pod trasą)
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

      // 8. Warstwa wyznaczonej trasy ZAWSZE na samym wierzchu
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

    // Synchronizacja Mapa -> Wykres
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

  // Przełączanie widoczności szlaków (wektorowe HD vs Waymarked), cieniowania i warstwic
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const useVectorTrails = Boolean(
      serverStatus?.hasLocalVectorTrails && sourceMode === 'pc-local'
    );

    if (map.getLayer(OVERLAY_IDS.topoTrailsCasingLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.topoTrailsCasingLayer,
        'visibility',
        layers.trails && useVectorTrails ? 'visible' : 'none'
      );
    }
    if (map.getLayer(OVERLAY_IDS.topoTrailsLineLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.topoTrailsLineLayer,
        'visibility',
        layers.trails && useVectorTrails ? 'visible' : 'none'
      );
    }
    if (map.getLayer(OVERLAY_IDS.trailsLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.trailsLayer,
        'visibility',
        layers.trails && !useVectorTrails ? 'visible' : 'none'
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
  }, [layers, sourceMode, serverStatus?.hasLocalVectorTrails]);

  // Odświeżenie danych Topo HD po kliknięciu "Odśwież status serwera"
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const baseUrl = getServerBaseUrl();
    if (serverStatus?.hasLocalTopoTerrain && map.getSource(OVERLAY_IDS.topoTerrainSource)) {
      const src = map.getSource(OVERLAY_IDS.topoTerrainSource) as maplibregl.GeoJSONSource;
      src.setData(`${baseUrl}/api/topo-terrain`);
    }
    if (serverStatus?.hasLocalVectorTrails && map.getSource(OVERLAY_IDS.topoTrailsSource)) {
      const src = map.getSource(OVERLAY_IDS.topoTrailsSource) as maplibregl.GeoJSONSource;
      src.setData(`${baseUrl}/api/topo-trails`);
    }
  }, [serverStatus?.hasLocalTopoTerrain, serverStatus?.hasLocalVectorTrails]);

  // Błyskawiczne przełączanie Wektor <-> Góry HD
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

  // Aktualizacja trasy i trybu kolorowania
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.isStyleLoaded()) {
      ensureRouteLayers(map);
    } else {
      map.once('load', () => ensureRouteLayers(map));
    }
  }, [route, analysis, routeColorMode, ensureRouteLayers]);

  // Synchronizacja Wykres -> Mapa: znacznik aktywnego punktu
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

  // Płynne wycentrowanie mapy po kliknięciu w wykres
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
