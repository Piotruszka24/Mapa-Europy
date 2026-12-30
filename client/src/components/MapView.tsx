import { useCallback, useEffect, useRef, type MutableRefObject } from 'react';
import maplibregl from 'maplibre-gl';
import type {
  LayerVisibility,
  MapSourceMode,
  SelectedPlace,
  ServerStatus,
  ZoomDetailMode,
} from '../types/map';
import type { RouteData, Waypoint } from '../types/route';
import type { AnalyzedRoutePoint, RouteAnalysis, RouteColorMode } from '../types/analysis';
import { getCombinedBbox, type OfflinePackMeta } from '../services/offlinePackStore';
import {
  buildLocalPcStyle,
  buildOfflinePackStyle,
  buildOnlineAlpineStyle,
  DETAIL_ZOOM_THRESHOLD,
  getActiveDemConfig,
  ONLINE_OUTDOOR_HD_TILE_URL,
  ONLINE_TRAILS_TILE_URL,
  OVERLAY_IDS,
} from '../map/styles';
import { getContourProtocolUrl, initMapProtocols } from '../map/protocols';
import {
  ensureOfflineProtocol,
  getHybridTrailsTileUrl,
  getOfflineResourceUrl,
  OFFLINE_MERGED_PACK_ID,
  setActiveOfflinePacks,
} from '../map/offlineProtocol';
import { registerTopoIcons, TOPO_ICON_IDS, TOPO_PATTERN_IDS } from '../map/icons';
import { getServerBaseUrl } from '../services/serverApi';

interface MapViewProps {
  sourceMode: MapSourceMode;
  detailMode: ZoomDetailMode;
  serverStatus: ServerStatus | null;
  activeOfflinePacks: OfflinePackMeta[];
  offlineFocusRequest?: { packId: string; seq: number } | null;
  restrictOfflineBounds?: boolean;
  allowOnlineFallback?: boolean;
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
  isSelectingBbox: boolean;
  selectedBbox: [number, number, number, number] | null;
  onSelectBbox: (bbox: [number, number, number, number]) => void;
  gpsTriggerRef?: MutableRefObject<(() => boolean) | null>;
  onGpsActiveChange?: (active: boolean) => void;
  selectedPlace: SelectedPlace | null;
  onSelectPlace: (place: SelectedPlace) => void;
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

const AID_INTERACTIVE_LAYERS = [
  OVERLAY_IDS.topoVfBadgeLayer,
  OVERLAY_IDS.topoVfPointLayer,
  OVERLAY_IDS.topoVfRedLayer,
  OVERLAY_IDS.topoAidLineLayer,
  OVERLAY_IDS.topoAidPointLayer,
] as const;

const POI_INTERACTIVE_LAYERS = [
  OVERLAY_IDS.topoPeakLayer,
  OVERLAY_IDS.topoHutLayer,
  OVERLAY_IDS.topoPassLayer,
  OVERLAY_IDS.topoViewpointLayer,
  OVERLAY_IDS.topoWaterLabelLayer,
  OVERLAY_IDS.topoGlacierLabelLayer,
  'labels-places',
  'online-labels-peaks',
  'online-labels-water',
  'online-labels-places',
  'fallback-online-labels-peaks',
  'fallback-online-labels-water',
  'fallback-online-labels-places',
] as const;

function getExistingPoiLayers(map: maplibregl.Map): string[] {
  const styleLayers = map.getStyle()?.layers;
  if (!styleLayers) return [];
  const existing = new Set(styleLayers.map((l) => l.id));
  return POI_INTERACTIVE_LAYERS.filter((id) => existing.has(id));
}

function parseElevation(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(',', '.');
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return null;
}

function getPlaceKindLabel(kind: string, layerId: string): string {
  if (layerId === 'labels-places' || layerId === 'online-labels-places') return 'Miejscowość';
  switch (kind) {
    case 'peak':
    case 'volcano':
      return 'Szczyt';
    case 'hut':
    case 'alpine_hut':
    case 'wilderness_hut':
      return 'Schronisko';
    case 'pass':
    case 'saddle':
      return 'Przełęcz';
    case 'viewpoint':
      return 'Punkt widokowy';
    case 'water':
    case 'lake':
    case 'pond':
    case 'reservoir':
      return 'Jezioro/Staw';
    case 'glacier':
      return 'Lodowiec';
    case 'city':
    case 'town':
    case 'village':
    case 'hamlet':
    case 'suburb':
    case 'quarter':
    case 'neighbourhood':
    case 'isolated_dwelling':
    case 'locality':
    case 'place':
      return 'Miejscowość';
    default:
      return 'Punkt na mapie';
  }
}

function normalizePlaceKind(raw: string, layerId: string): string {
  const k = raw.toLowerCase();
  if (k === 'quarter' || k === 'neighbourhood' || k === 'isolated_dwelling') return 'place';
  if (k === 'reservoir') return 'water';
  if (k === 'wilderness_hut') return 'hut';
  if (k) return k;
  if (layerId === 'labels-places' || layerId === 'online-labels-places') return 'place';
  if (layerId === 'online-labels-peaks') return 'peak';
  if (layerId === 'online-labels-water') return 'water';
  return 'point';
}

function featureToSelectedPlace(
  feature: maplibregl.MapGeoJSONFeature,
  fallbackLngLat: maplibregl.LngLat
): SelectedPlace | null {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const namePl = typeof props['name:pl'] === 'string' ? props['name:pl'].trim() : '';
  const nameRaw = typeof props.name === 'string' ? props.name.trim() : '';
  const nameLatin = typeof props['name:latin'] === 'string' ? props['name:latin'].trim() : '';
  const name = namePl || nameRaw || nameLatin;
  if (!name) return null;

  const layerId = (feature.layer?.id ?? '').replace(/^fallback-/, '');
  const rawKind = typeof props.kind === 'string' ? props.kind.trim() : '';
  const rawSubclass = typeof props.subclass === 'string' ? props.subclass.trim() : '';
  const rawClass = typeof props.class === 'string' ? props.class.trim() : '';
  const kind = normalizePlaceKind(rawKind || rawSubclass || rawClass, layerId);
  const ele = parseElevation(props.ele);

  let lng = fallbackLngLat.lng;
  let lat = fallbackLngLat.lat;
  if (feature.geometry.type === 'Point') {
    const [gLng, gLat] = feature.geometry.coordinates;
    if (typeof gLng === 'number' && typeof gLat === 'number') {
      lng = gLng;
      lat = gLat;
    }
  }

  return {
    name,
    kind,
    kindLabel: getPlaceKindLabel(kind, layerId),
    ele,
    lng,
    lat,
  };
}

function createSelectedPlacePinElement(name: string): HTMLDivElement {
  const el = document.createElement('div');
  el.style.width = '30px';
  el.style.height = '40px';
  el.style.cursor = 'pointer';
  el.style.userSelect = 'none';
  el.style.filter = 'drop-shadow(0 3px 6px rgba(15, 23, 42, 0.45))';
  el.title = name;
  el.innerHTML =
    '<svg viewBox="0 0 30 40" width="30" height="40" xmlns="http://www.w3.org/2000/svg">' +
    '<path d="M15 1C7.27 1 1 7.27 1 15c0 9.95 12.66 22.86 13.2 23.4a1.12 1.12 0 0 0 1.6 0C16.34 37.86 29 24.95 29 15 29 7.27 22.73 1 15 1z" fill="#dc2626" stroke="#ffffff" stroke-width="2"/>' +
    '<circle cx="15" cy="14.5" r="5" fill="#ffffff"/>' +
    '</svg>';
  return el;
}

const EMPTY_FEATURE_COLLECTION: GeoJSON.FeatureCollection = {
  type: 'FeatureCollection',
  features: [],
};

const OFFLINE_MASK_IDS = {
  maskSource: 'euromap-offline-mask-source',
  maskFillLayer: 'euromap-offline-mask-fill',
  outlineSource: 'euromap-offline-outline-source',
  outlineLineLayer: 'euromap-offline-outline-line',
} as const;

const WORLD_W = -180;
const WORLD_E = 180;
const WORLD_S = -85.0511;
const WORLD_N = 85.0511;

function uniqueSorted(values: number[]): number[] {
  const sorted = [...values].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of sorted) {
    if (out.length === 0 || Math.abs(v - out[out.length - 1]) > 1e-7) {
      out.push(v);
    }
  }
  return out;
}

function buildOfflineMaskGeometry(packs: OfflinePackMeta[]): {
  mask: GeoJSON.FeatureCollection;
  outline: GeoJSON.FeatureCollection;
} {
  if (packs.length === 0) {
    return { mask: EMPTY_FEATURE_COLLECTION, outline: EMPTY_FEATURE_COLLECTION };
  }

  const xVals = [WORLD_W, WORLD_E];
  const yVals = [WORLD_S, WORLD_N];
  const bboxes = packs.map((p) => {
    const [w, s, e, n] = p.manifest.bbox;
    const cw = Math.max(WORLD_W, Math.min(WORLD_E, w));
    const ce = Math.max(WORLD_W, Math.min(WORLD_E, e));
    const cs = Math.max(WORLD_S, Math.min(WORLD_N, s));
    const cn = Math.max(WORLD_S, Math.min(WORLD_N, n));
    xVals.push(cw, ce);
    yVals.push(cs, cn);
    return [cw, cs, ce, cn] as const;
  });

  const xs = uniqueSorted(xVals);
  const ys = uniqueSorted(yVals);
  const cols = xs.length - 1;
  const rows = ys.length - 1;

  const isCovered = (ix: number, iy: number): boolean => {
    if (ix < 0 || ix >= cols || iy < 0 || iy >= rows) return false;
    const mx = (xs[ix] + xs[ix + 1]) / 2;
    const my = (ys[iy] + ys[iy + 1]) / 2;
    for (let i = 0; i < bboxes.length; i++) {
      const [w, s, e, n] = bboxes[i];
      if (mx >= w && mx <= e && my >= s && my <= n) return true;
    }
    return false;
  };

  // Maska jako osobne poziome pasy (bez dziur — bezpieczne dla nakładających się paczek)
  const maskPolygons: GeoJSON.Position[][][] = [];
  for (let iy = 0; iy < rows; iy++) {
    const y0 = ys[iy];
    const y1 = ys[iy + 1];
    let ix = 0;
    while (ix < cols) {
      if (isCovered(ix, iy)) {
        ix++;
        continue;
      }
      const startX = xs[ix];
      while (ix < cols && !isCovered(ix, iy)) {
        ix++;
      }
      const endX = xs[ix];
      maskPolygons.push([
        [
          [startX, y0],
          [endX, y0],
          [endX, y1],
          [startX, y1],
          [startX, y0],
        ],
      ]);
    }
  }

  // Obramowanie wyłącznie po zewnętrznej krawędzi sumy paczek
  const outlineLines: GeoJSON.Position[][] = [];
  for (let iy = 0; iy < rows; iy++) {
    const y0 = ys[iy];
    const y1 = ys[iy + 1];
    for (let ix = 0; ix < cols; ix++) {
      if (!isCovered(ix, iy)) continue;
      const x0 = xs[ix];
      const x1 = xs[ix + 1];
      if (!isCovered(ix, iy - 1)) outlineLines.push([[x0, y0], [x1, y0]]);
      if (!isCovered(ix, iy + 1)) outlineLines.push([[x0, y1], [x1, y1]]);
      if (!isCovered(ix - 1, iy)) outlineLines.push([[x0, y0], [x0, y1]]);
      if (!isCovered(ix + 1, iy)) outlineLines.push([[x1, y0], [x1, y1]]);
    }
  }

  return {
    mask: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'MultiPolygon', coordinates: maskPolygons },
        },
      ],
    },
    outline: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: { type: 'MultiLineString', coordinates: outlineLines },
        },
      ],
    },
  };
}

function packsToInverseMask(packs: OfflinePackMeta[]): GeoJSON.FeatureCollection {
  return buildOfflineMaskGeometry(packs).mask;
}

function packsToOutlines(packs: OfflinePackMeta[]): GeoJSON.FeatureCollection {
  return buildOfflineMaskGeometry(packs).outline;
}

const BBOX_IDS = {
  source: 'euromap-bbox-source',
  fillLayer: 'euromap-bbox-fill',
  lineLayer: 'euromap-bbox-line',
} as const;

function hasOfflineGeojson(packs: OfflinePackMeta[], fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return packs.some((pack) =>
    pack.manifest.layers.geojson.some((entry) =>
      entry.replace(/\\/g, '/').toLowerCase().endsWith(lower)
    )
  );
}

function getOfflineMergedKey(packs: OfflinePackMeta[]): string {
  return packs
    .map((p) => p.id)
    .sort()
    .join(',');
}

function bboxToFeatureCollection(
  bbox: [number, number, number, number] | null
): GeoJSON.FeatureCollection {
  if (!bbox) return EMPTY_FEATURE_COLLECTION;
  const [w, s, e, n] = bbox;
  return {
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [w, s],
              [e, s],
              [e, n],
              [w, n],
              [w, s],
            ],
          ],
        },
      },
    ],
  };
}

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

/** Buduje bezpieczny dymek (wyłącznie textContent) ze szczegółami via ferraty lub ułatwień */
function createAidPopupContent(props: Record<string, unknown>): HTMLDivElement {
  const card = document.createElement('div');
  card.style.backgroundColor = 'rgba(15, 23, 42, 0.94)';
  card.style.color = '#f8fafc';
  card.style.border = '1px solid rgba(148, 163, 184, 0.4)';
  card.style.borderRadius = '10px';
  card.style.padding = '7px 10px';
  card.style.boxShadow = '0 8px 24px rgba(0, 0, 0, 0.45)';
  card.style.fontFamily = 'system-ui, -apple-system, sans-serif';
  card.style.fontSize = '11px';
  card.style.lineHeight = '1.35';
  card.style.maxWidth = '240px';

  const kind = String(props.kind ?? '');
  const isVf = kind === 'via_ferrata' || kind === 'vf_point';
  const name = typeof props.name === 'string' && props.name.trim() ? props.name.trim() : null;

  const header = document.createElement('div');
  header.style.display = 'flex';
  header.style.alignItems = 'center';
  header.style.gap = '6px';
  header.style.fontWeight = '700';

  if (isVf) {
    const grade = typeof props.grade === 'string' && props.grade ? props.grade : null;
    const pill = document.createElement('span');
    const isExtreme =
      grade !== null && ['C/D', 'D', 'D/E', 'E', 'E/F', 'F', 'F+'].includes(grade);
    pill.style.backgroundColor = grade ? (isExtreme ? '#7f1d1d' : '#c81e1e') : '#64748b';
    pill.style.color = '#ffffff';
    pill.style.padding = '1px 5px';
    pill.style.borderRadius = '4px';
    pill.style.fontSize = '10px';
    pill.style.fontWeight = '800';
    pill.textContent = grade ? `VF ${grade}` : 'VF';
    header.appendChild(pill);

    const title = document.createElement('span');
    title.textContent = name ?? 'Via ferrata';
    header.appendChild(title);
    card.appendChild(header);

    const details = document.createElement('div');
    details.style.marginTop = '4px';
    details.style.color = '#cbd5e1';
    details.style.fontSize = '10px';

    if (grade) {
      const huesler = typeof props.huesler === 'string' && props.huesler ? ` (${props.huesler})` : '';
      const rawScale =
        typeof props.rawScale === 'string' && props.rawScale ? ` • tag OSM: ${props.rawScale}` : '';
      const src =
        typeof props.gradeSource === 'string' && props.gradeSource ? ` [${props.gradeSource}]` : '';
      details.textContent = `Trudność: ${grade}${huesler}${rawScale}${src}`;
    } else if (typeof props.rawScale === 'string' && props.rawScale) {
      details.textContent = `Niestandardowy tag OSM: ${props.rawScale}`;
    } else {
      details.textContent = 'Brak oceny trudności w bazie OSM';
    }
    card.appendChild(details);

    if (typeof props.aidsLabel === 'string' && props.aidsLabel) {
      const extra = document.createElement('div');
      extra.style.marginTop = '2px';
      extra.style.color = '#94a3b8';
      extra.style.fontSize = '10px';
      extra.textContent = props.aidsLabel;
      card.appendChild(extra);
    }
  } else {
    const dot = document.createElement('span');
    dot.style.width = '8px';
    dot.style.height = '8px';
    dot.style.borderRadius = '2px';
    dot.style.backgroundColor = '#52525b';
    dot.style.border = '1px solid #ffffff';
    dot.style.flexShrink = '0';
    header.appendChild(dot);

    const title = document.createElement('span');
    title.textContent =
      typeof props.aidsLabel === 'string' && props.aidsLabel
        ? props.aidsLabel
        : 'Ułatwienia na szlaku';
    header.appendChild(title);
    card.appendChild(header);

    if (name) {
      const sub = document.createElement('div');
      sub.style.marginTop = '2px';
      sub.style.color = '#cbd5e1';
      sub.style.fontSize = '10px';
      sub.textContent = name;
      card.appendChild(sub);
    }
  }

  return card;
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
  activeOfflinePacks,
  offlineFocusRequest,
  restrictOfflineBounds = false,
  allowOnlineFallback = false,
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
  isSelectingBbox,
  selectedBbox,
  onSelectBbox,
  gpsTriggerRef,
  selectedPlace,
  onSelectPlace,
  onGpsActiveChange,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const geolocateControlRef = useRef<maplibregl.GeolocateControl | null>(null);
  const onGpsActiveChangeRef = useRef(onGpsActiveChange);
  onGpsActiveChangeRef.current = onGpsActiveChange;
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const aidPopupRef = useRef<maplibregl.Popup | null>(null);
  const hoverMarkerRef = useRef<{
    marker: maplibregl.Marker;
    badge: HTMLDivElement;
    dot: HTMLDivElement;
    isAttached: boolean;
  } | null>(null);
  const lastMapHoverIdxRef = useRef<number | null>(null);
  const isFirstStyleRun = useRef(true);
  const lastStyleKeyRef = useRef<string>('online');
  const lastDetailZoomState = useRef<boolean | null>(null);
  const lastHandledFocusSeqRef = useRef(0);
  const selectedPlaceMarkerRef = useRef<maplibregl.Marker | null>(null);
  const waypointsRef = useRef<Waypoint[]>(waypoints);
  const onSelectPlaceRef = useRef(onSelectPlace);
  const lastTouchAtRef = useRef(0);
  const longPressSuppressClickUntilRef = useRef(0);
  const pendingOfflineFitBoundsRef = useRef<{
    packId: string;
    bbox: [number, number, number, number];
    maxZoom: number;
  } | null>(null);
  waypointsRef.current = waypoints;
  onSelectPlaceRef.current = onSelectPlace;
  const sourceModeRef = useRef<MapSourceMode>(sourceMode);
  const restrictOfflineBoundsRef = useRef<boolean>(restrictOfflineBounds);
  const allowOnlineFallbackRef = useRef<boolean>(allowOnlineFallback);
  const layersRef = useRef<LayerVisibility>(layers);
  const detailModeRef = useRef<ZoomDetailMode>(detailMode);
  const serverStatusRef = useRef<ServerStatus | null>(serverStatus);
  const activeOfflinePacksRef = useRef<OfflinePackMeta[]>(activeOfflinePacks);
  const isPlanningModeRef = useRef(isPlanningMode);
  const isSelectingBboxRef = useRef(isSelectingBbox);
  const selectedBboxRef = useRef(selectedBbox);
  const onSelectBboxRef = useRef(onSelectBbox);
  const bboxStartRef = useRef<maplibregl.LngLat | null>(null);
  const bboxSuppressClickUntilRef = useRef(0);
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
  restrictOfflineBoundsRef.current = restrictOfflineBounds;
  allowOnlineFallbackRef.current = allowOnlineFallback;
  layersRef.current = layers;
  detailModeRef.current = detailMode;
  serverStatusRef.current = serverStatus;
  activeOfflinePacksRef.current = activeOfflinePacks;
  isPlanningModeRef.current = isPlanningMode;
  isSelectingBboxRef.current = isSelectingBbox;
  selectedBboxRef.current = selectedBbox;
  onSelectBboxRef.current = onSelectBbox;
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

    const routeData: GeoJSON.GeoJSON = hasColoredSegments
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

  const ensureTopoAidLayers = useCallback((map: maplibregl.Map, beforeId?: string) => {
    const useOfflineOverlays =
      activeOfflinePacksRef.current.length > 0 &&
      (sourceModeRef.current === 'offline' ||
        (sourceModeRef.current === 'online' && allowOnlineFallbackRef.current));
    const offlinePacks = useOfflineOverlays ? activeOfflinePacksRef.current : [];
    const isOffline = offlinePacks.length > 0;
    const versionKey = isOffline ? getOfflineMergedKey(offlinePacks) : undefined;
    const baseUrl = getServerBaseUrl();
    const aidsDataUrl = isOffline
      ? getOfflineResourceUrl(OFFLINE_MERGED_PACK_ID, 'geojson/topo-aids.geojson', versionKey)
      : `${baseUrl}/api/topo-aids`;

    if (!map.getSource(OVERLAY_IDS.topoAidsSource)) {
      map.addSource(OVERLAY_IDS.topoAidsSource, {
        type: 'geojson',
        data: aidsDataUrl,
      });
    }

    // 1. Via ferrata — biała obwódka + naprzemienna ciemno-czerwona linia przerywana
    if (!map.getLayer(OVERLAY_IDS.topoVfCasingLayer)) {
      map.addLayer(
        {
          id: OVERLAY_IDS.topoVfCasingLayer,
          type: 'line',
          source: OVERLAY_IDS.topoAidsSource,
          minzoom: 11.5,
          filter: ['==', ['get', 'kind'], 'via_ferrata'],
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': 'rgba(255, 255, 255, 0.94)',
            'line-width': ['interpolate', ['linear'], ['zoom'], 11.5, 3.2, 15, 5.6],
          },
        },
        beforeId
      );
    }

    if (!map.getLayer(OVERLAY_IDS.topoVfDarkLayer)) {
      map.addLayer(
        {
          id: OVERLAY_IDS.topoVfDarkLayer,
          type: 'line',
          source: OVERLAY_IDS.topoAidsSource,
          minzoom: 11.5,
          filter: ['==', ['get', 'kind'], 'via_ferrata'],
          layout: { 'line-join': 'round', 'line-cap': 'butt' },
          paint: {
            'line-color': '#27272a',
            'line-width': ['interpolate', ['linear'], ['zoom'], 11.5, 1.6, 15, 3.0],
          },
        },
        beforeId
      );
    }

    if (!map.getLayer(OVERLAY_IDS.topoVfRedLayer)) {
      map.addLayer(
        {
          id: OVERLAY_IDS.topoVfRedLayer,
          type: 'line',
          source: OVERLAY_IDS.topoAidsSource,
          minzoom: 11.5,
          filter: ['==', ['get', 'kind'], 'via_ferrata'],
          layout: { 'line-join': 'round', 'line-cap': 'butt' },
          paint: {
            'line-color': '#dc2626',
            'line-width': ['interpolate', ['linear'], ['zoom'], 11.5, 1.6, 15, 3.0],
            'line-dasharray': [1.8, 1.8],
          },
        },
        beforeId
      );
    }

    // 2. „Drabinki” na łańcuchach, drabinkach i klamrach (wzdłuż linii i punktowo)
    if (!map.getLayer(OVERLAY_IDS.topoAidLineLayer)) {
      map.addLayer(
        {
          id: OVERLAY_IDS.topoAidLineLayer,
          type: 'symbol',
          source: OVERLAY_IDS.topoAidsSource,
          minzoom: 13,
          filter: ['==', ['get', 'kind'], 'aid'],
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 115,
            'icon-image': TOPO_ICON_IDS.ladder,
            'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.72, 15.5, 1.0],
            'icon-rotation-alignment': 'viewport',
            'icon-keep-upright': true,
            'icon-padding': 18,
          },
        },
        beforeId
      );
    }

    if (!map.getLayer(OVERLAY_IDS.topoAidPointLayer)) {
      map.addLayer(
        {
          id: OVERLAY_IDS.topoAidPointLayer,
          type: 'symbol',
          source: OVERLAY_IDS.topoAidsSource,
          minzoom: 12.8,
          filter: ['==', ['get', 'kind'], 'aid_point'],
          layout: {
            'icon-image': TOPO_ICON_IDS.ladder,
            'icon-size': ['interpolate', ['linear'], ['zoom'], 12.8, 0.7, 15.5, 1.0],
            'icon-padding': 18,
          },
        },
        beforeId
      );
    }

    // 3. Plakietki trudności via ferrat (np. [drabinka] C)
    if (!map.getLayer(OVERLAY_IDS.topoVfBadgeLayer)) {
      map.addLayer(
        {
          id: OVERLAY_IDS.topoVfBadgeLayer,
          type: 'symbol',
          source: OVERLAY_IDS.topoAidsSource,
          minzoom: 12.2,
          filter: ['==', ['get', 'kind'], 'via_ferrata'],
          layout: {
            'symbol-placement': 'line',
            'symbol-spacing': 155,
            'icon-image': ['coalesce', ['get', 'badgeIcon'], 'topo-vf-VF'],
            'icon-size': ['interpolate', ['linear'], ['zoom'], 12.2, 0.78, 15, 1.0],
            'icon-rotation-alignment': 'viewport',
            'icon-keep-upright': true,
            'icon-padding': 20,
          },
        },
        beforeId
      );
    }

    if (!map.getLayer(OVERLAY_IDS.topoVfPointLayer)) {
      map.addLayer(
        {
          id: OVERLAY_IDS.topoVfPointLayer,
          type: 'symbol',
          source: OVERLAY_IDS.topoAidsSource,
          minzoom: 12,
          filter: ['==', ['get', 'kind'], 'vf_point'],
          layout: {
            'icon-image': ['coalesce', ['get', 'badgeIcon'], 'topo-vf-VF'],
            'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.76, 15, 1.0],
            'icon-padding': 20,
          },
        },
        beforeId
      );
    }
  }, []);

  const ensureOfflineMaskLayers = useCallback((map: maplibregl.Map) => {
    const isOffline =
      sourceModeRef.current === 'offline' &&
      restrictOfflineBoundsRef.current &&
      activeOfflinePacksRef.current.length > 0;
    const maskData = isOffline
      ? packsToInverseMask(activeOfflinePacksRef.current)
      : EMPTY_FEATURE_COLLECTION;
    const outlineData = isOffline
      ? packsToOutlines(activeOfflinePacksRef.current)
      : EMPTY_FEATURE_COLLECTION;

    if (!map.getSource(OFFLINE_MASK_IDS.maskSource)) {
      map.addSource(OFFLINE_MASK_IDS.maskSource, { type: 'geojson', data: maskData });
    } else {
      (map.getSource(OFFLINE_MASK_IDS.maskSource) as maplibregl.GeoJSONSource).setData(maskData);
    }

    if (!map.getLayer(OFFLINE_MASK_IDS.maskFillLayer)) {
      map.addLayer({
        id: OFFLINE_MASK_IDS.maskFillLayer,
        type: 'fill',
        source: OFFLINE_MASK_IDS.maskSource,
        paint: {
          'fill-color': '#f4f4f1',
          'fill-opacity': 1,
          'fill-antialias': false,
        },
      });
    }

    if (!map.getSource(OFFLINE_MASK_IDS.outlineSource)) {
      map.addSource(OFFLINE_MASK_IDS.outlineSource, { type: 'geojson', data: outlineData });
    } else {
      (map.getSource(OFFLINE_MASK_IDS.outlineSource) as maplibregl.GeoJSONSource).setData(
        outlineData
      );
    }

    if (!map.getLayer(OFFLINE_MASK_IDS.outlineLineLayer)) {
      map.addLayer({
        id: OFFLINE_MASK_IDS.outlineLineLayer,
        type: 'line',
        source: OFFLINE_MASK_IDS.outlineSource,
        paint: {
          'line-color': '#cbd5e1',
          'line-width': 1.5,
          'line-dasharray': [4, 2],
        },
      });
    }
  }, []);

  const ensureBboxLayers = useCallback((map: maplibregl.Map) => {
    const data = bboxToFeatureCollection(selectedBboxRef.current);

    if (!map.getSource(BBOX_IDS.source)) {
      map.addSource(BBOX_IDS.source, {
        type: 'geojson',
        data,
      });
    } else {
      const src = map.getSource(BBOX_IDS.source) as maplibregl.GeoJSONSource;
      src.setData(data);
    }

    if (!map.getLayer(BBOX_IDS.fillLayer)) {
      map.addLayer({
        id: BBOX_IDS.fillLayer,
        type: 'fill',
        source: BBOX_IDS.source,
        paint: {
          'fill-color': '#10b981',
          'fill-opacity': 0.2,
        },
      });
    }

    if (!map.getLayer(BBOX_IDS.lineLayer)) {
      map.addLayer({
        id: BBOX_IDS.lineLayer,
        type: 'line',
        source: BBOX_IDS.source,
        paint: {
          'line-color': '#059669',
          'line-width': 2.5,
          'line-dasharray': [3, 2],
        },
      });
    }
  }, []);

  const ensureTopoPoiLayers = useCallback((map: maplibregl.Map) => {
    const useOfflineOverlays =
      activeOfflinePacksRef.current.length > 0 &&
      (sourceModeRef.current === 'offline' ||
        (sourceModeRef.current === 'online' && allowOnlineFallbackRef.current));
    const offlinePacks = useOfflineOverlays ? activeOfflinePacksRef.current : [];
    const isOffline = offlinePacks.length > 0;
    const versionKey = isOffline ? getOfflineMergedKey(offlinePacks) : undefined;
    const baseUrl = getServerBaseUrl();

    // Wszystkie tryby (Online, Lokalny PC, Offline) używają zestawu Noto Sans Regular/Medium/Italic
    const fontStrong: string[] = ['Noto Sans Medium'];
    const fontItalic: string[] = ['Noto Sans Italic'];

    const poisDataUrl = isOffline
      ? getOfflineResourceUrl(OFFLINE_MERGED_PACK_ID, 'geojson/topo-pois.geojson', versionKey)
      : `${baseUrl}/api/pois`;

    if (!map.getSource(OVERLAY_IDS.topoPoisSource)) {
      map.addSource(OVERLAY_IDS.topoPoisSource, {
        type: 'geojson',
        data: poisDataUrl,
      });
    }

    // 1. Stawy i jeziora górskie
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

    // 1b. Lodowce i lodowczyki
    if (!map.getLayer(OVERLAY_IDS.topoGlacierLabelLayer)) {
      map.addLayer({
        id: OVERLAY_IDS.topoGlacierLabelLayer,
        type: 'symbol',
        source: OVERLAY_IDS.topoPoisSource,
        minzoom: 11.5,
        filter: ['==', ['get', 'kind'], 'glacier'],
        layout: {
          'symbol-sort-key': ['get', 'sortKey'],
          'text-field': ['get', 'name'],
          'text-font': fontItalic,
          'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10, 15, 12.5],
          'text-letter-spacing': 0.04,
          'text-max-width': 10,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#1e6091',
          'text-halo-color': 'rgba(255, 255, 255, 0.94)',
          'text-halo-width': 2.0,
        },
      });
    }

    // 2. Przełęcze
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
            ['!=', ['to-string', ['get', 'ele']], ''],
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

    // 4. Szczyty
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
            ['!=', ['to-string', ['get', 'ele']], ''],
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

    // 5. Schroniska górskie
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
      const isStrictOffline =
        currentSourceMode === 'offline' && activeOfflinePacksRef.current.length > 0;
      const isHybridOnline =
        currentSourceMode === 'online' &&
        allowOnlineFallbackRef.current &&
        activeOfflinePacksRef.current.length > 0;
      const useOfflineOverlays = isStrictOffline || isHybridOnline;
      const offlinePacks = useOfflineOverlays ? activeOfflinePacksRef.current : [];
      const offlineVersionKey = useOfflineOverlays ? getOfflineMergedKey(offlinePacks) : undefined;
      const baseUrl = getServerBaseUrl();
      const demConfig = getActiveDemConfig(
        status,
        currentSourceMode,
        offlinePacks,
        isHybridOnline
      );

      // Rejestracja ikon, plakietek VF i bezszwowych faktur HiDPI (256×256 @2x)
      registerTopoIcons(map);

      const styleLayers = map.getStyle()?.layers ?? [];
      const firstSymbolLayerId = styleLayers.find(
        (layer) => layer.type === 'symbol' && !layer.id.startsWith('fallback-')
      )?.id;
      const terrainBeforeId = map.getLayer('water-fill')
        ? 'water-fill'
        : map.getLayer('water')
          ? 'water'
          : firstSymbolLayerId;

      // 1. Pokrycie alpejskie (hale, kosodrzewina, gołe skały, piargi, lodowce) – POD wodą i hillshade
      const terrainDataUrl = useOfflineOverlays
        ? getOfflineResourceUrl(
            OFFLINE_MERGED_PACK_ID,
            'geojson/topo-terrain.geojson',
            offlineVersionKey
          )
        : `${baseUrl}/api/topo-terrain`;

      if (!map.getSource(OVERLAY_IDS.topoTerrainSource)) {
        map.addSource(OVERLAY_IDS.topoTerrainSource, {
          type: 'geojson',
          data: terrainDataUrl,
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
              'fill-color': '#eeefe8',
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
            minzoom: 9.5,
            filter: ['==', ['get', 'kind'], 'glacier'],
            paint: {
              'fill-pattern': TOPO_PATTERN_IDS.glacier,
              'fill-opacity': 0.98,
            },
          },
          terrainBeforeId
        );
      }

      // Czysty, przerywany błękitny obrys lodowców (z GeoJSON-a – zero szwów kafelków)
      if (!map.getLayer(OVERLAY_IDS.topoGlacierOutlineLayer)) {
        map.addLayer(
          {
            id: OVERLAY_IDS.topoGlacierOutlineLayer,
            type: 'line',
            source: OVERLAY_IDS.topoTerrainSource,
            minzoom: 10.5,
            filter: ['==', ['get', 'kind'], 'glacier'],
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': '#5fa8df',
              'line-width': ['interpolate', ['linear'], ['zoom'], 10.5, 0.8, 14.5, 1.5],
              'line-dasharray': [4, 1.8],
              'line-opacity': 0.82,
            },
          },
          terrainBeforeId
        );
      }

      // 2. Cieniowanie terenu – NAD fakturami, POD wodą
      const localHillshadeFile = status?.detected.hillshade ?? null;
      const offlineHillshadePacks = isStrictOffline
        ? offlinePacks.filter((p) => Boolean(p.manifest.layers.hillshadeTiles))
        : [];
      const useOfflineHillshade = offlineHillshadePacks.length > 0;
      const usePmtilesHillshade = Boolean(localHillshadeFile && currentSourceMode === 'pc-local');
      const useHgtHillshade = Boolean(
        !localHillshadeFile && status?.hasLocalHgt && currentSourceMode === 'pc-local'
      );
      const useLocalHillshade = useOfflineHillshade || usePmtilesHillshade || useHgtHillshade;
      const hasDemSource =
        !isStrictOffline || offlinePacks.some((p) => Boolean(p.manifest.layers.demTiles));

      if (hasDemSource) {
        if (!map.getSource(OVERLAY_IDS.demSource)) {
          map.addSource(OVERLAY_IDS.demSource, {
            type: 'raster-dem',
            tiles: [demConfig.tileUrl],
            encoding: 'terrarium',
            tileSize: 256,
            ...(demConfig.minzoom !== undefined ? { minzoom: demConfig.minzoom } : {}),
            maxzoom: demConfig.maxzoom,
            ...(demConfig.bounds ? { bounds: demConfig.bounds } : {}),
          });
        }

        if (!map.getLayer(OVERLAY_IDS.hillshadeLayer)) {
          map.addLayer(
            {
              id: OVERLAY_IDS.hillshadeLayer,
              type: 'hillshade',
              source: OVERLAY_IDS.demSource,
              layout: {
                visibility: currentLayers.hillshade && !useLocalHillshade ? 'visible' : 'none',
              },
              paint: {
                'hillshade-illumination-direction': 315,
                'hillshade-exaggeration': demConfig.isLocal ? 0.38 : 0.36,
                'hillshade-shadow-color': '#5a6778',
                'hillshade-highlight-color': '#fffef9',
                'hillshade-accent-color': '#8592a1',
              },
            },
            terrainBeforeId
          );
        }
      }

      if (useLocalHillshade) {
        if (!map.getSource(OVERLAY_IDS.localHillshadeSource)) {
          if (useOfflineHillshade) {
            const hsMinZoom = Math.min(
              ...offlineHillshadePacks.map((p) => p.manifest.layers.hillshadeTiles!.minZoom)
            );
            const hsMaxZoom = Math.max(
              ...offlineHillshadePacks.map((p) => p.manifest.layers.hillshadeTiles!.maxZoom)
            );
            const hsBounds = getCombinedBbox(offlineHillshadePacks) ?? undefined;
            const hsVersionKey = getOfflineMergedKey(offlineHillshadePacks);

            map.addSource(OVERLAY_IDS.localHillshadeSource, {
              type: 'raster',
              tiles: [
                getOfflineResourceUrl(
                  OFFLINE_MERGED_PACK_ID,
                  'tiles/hillshade/{z}/{x}/{y}.png',
                  hsVersionKey
                ),
              ],
              tileSize: 256,
              minzoom: hsMinZoom,
              maxzoom: hsMaxZoom,
              ...(hsBounds ? { bounds: hsBounds } : {}),
            });
          } else if (usePmtilesHillshade && localHillshadeFile) {
            map.addSource(OVERLAY_IDS.localHillshadeSource, {
              type: 'raster',
              url: `pmtiles://${baseUrl}/maps/${encodeURIComponent(localHillshadeFile)}`,
              tileSize: 256,
            });
          } else {
            map.addSource(OVERLAY_IDS.localHillshadeSource, {
              type: 'raster',
              tiles: [`${baseUrl}/tiles/hgt-hillshade/{z}/{x}/{y}.png?v=2`],
              tileSize: 256,
              minzoom: status?.hgtInfo?.minZoom ?? 8,
              maxzoom: status?.hgtInfo?.hillshadeMaxZoom ?? 14,
              ...(status?.hgtInfo?.bounds ? { bounds: status.hgtInfo.bounds } : {}),
            });
          }
        }
        if (!map.getLayer(OVERLAY_IDS.localHillshadeLayer)) {
          map.addLayer(
            {
              id: OVERLAY_IDS.localHillshadeLayer,
              type: 'raster',
              source: OVERLAY_IDS.localHillshadeSource,
              layout: {
                visibility: currentLayers.hillshade ? 'visible' : 'none',
              },
              paint: {
                'raster-opacity': ['interpolate', ['linear'], ['zoom'], 8, 0.85, 14, 0.9, 16, 0.65],
                'raster-resampling': 'linear',
              },
            },
            terrainBeforeId
          );
        }
      }

      // 3. Delikatne warstwice wektorowe
      if (hasDemSource) {
        if (!map.getSource(OVERLAY_IDS.contourSource)) {
          const contourUrl = getContourProtocolUrl(demConfig.tileUrl, demConfig.maxzoom);
          map.addSource(OVERLAY_IDS.contourSource, {
            type: 'vector',
            tiles: [contourUrl],
            maxzoom: 16,
            ...(demConfig.bounds ? { bounds: demConfig.bounds } : {}),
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
      }

      // 4. Urwiska i krawędzie skalne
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

      // 5. Szlaki turystyczne
      const useVectorTrails = Boolean(
        (status?.hasLocalVectorTrails && currentSourceMode === 'pc-local') ||
          (useOfflineOverlays && hasOfflineGeojson(offlinePacks, 'topo-trails.geojson'))
      );
      const showRasterTrails = !useVectorTrails || isHybridOnline;

      const trailsDataUrl = useOfflineOverlays
        ? getOfflineResourceUrl(
            OFFLINE_MERGED_PACK_ID,
            'geojson/topo-trails.geojson',
            offlineVersionKey
          )
        : `${baseUrl}/api/topo-trails`;

      if (!map.getSource(OVERLAY_IDS.topoTrailsSource)) {
        map.addSource(OVERLAY_IDS.topoTrailsSource, {
          type: 'geojson',
          data: trailsDataUrl,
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

      if (!isStrictOffline) {
        if (!map.getSource(OVERLAY_IDS.trailsSource)) {
          const localTrailsFile = status?.detected.trails;
          const trailsSourceConfig: maplibregl.RasterSourceSpecification =
            isHybridOnline && useVectorTrails
              ? {
                  type: 'raster',
                  tiles: [getHybridTrailsTileUrl(offlineVersionKey)],
                  tileSize: 256,
                  maxzoom: 17,
                  attribution: '© Waymarked Trails',
                }
              : localTrailsFile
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
                visibility: currentLayers.trails && showRasterTrails ? 'visible' : 'none',
              },
              paint: {
                'raster-opacity': 0.95,
              },
            },
            firstSymbolLayerId
          );
        }
      }

      // 6. Via ferraty, łańcuchy, drabinki i klamry (nad szlakami, pod etykietami szczytów)
      ensureTopoAidLayers(map, firstSymbolLayerId);

      // 7. Szczyty, przełęcze, lodowce, schroniska i stawy
      ensureTopoPoiLayers(map);

      // 8. Opcjonalna warstwa Góry HD (tylko poza trybem offline)
      if (!isStrictOffline) {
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
      }

      // 9. Warstwa wyznaczonej trasy i zaznaczenia bbox ZAWSZE na samym wierzchu
      ensureOfflineMaskLayers(map);
      ensureRouteLayers(map);
      ensureBboxLayers(map);
    },
    [
      ensureOfflineMaskLayers,
      ensureRouteLayers,
      ensureBboxLayers,
      ensureTopoAidLayers,
      ensureTopoPoiLayers,
    ]
  );

  const flushPendingOfflineFitBounds = useCallback((map: maplibregl.Map) => {
    const pending = pendingOfflineFitBoundsRef.current;
    if (!pending) return;

    const canFocusOfflinePack =
      activeOfflinePacksRef.current.length > 0 &&
      (sourceModeRef.current === 'offline' ||
        (sourceModeRef.current === 'online' && allowOnlineFallbackRef.current));
    if (!canFocusOfflinePack) {
      pendingOfflineFitBoundsRef.current = null;
      return;
    }

    pendingOfflineFitBoundsRef.current = null;

    const [w, s, e, n] = pending.bbox;
    map.fitBounds(
      [
        [w, s],
        [e, n],
      ],
      {
        padding: 48,
        duration: 700,
        maxZoom: Math.max(pending.maxZoom, 13),
      }
    );
  }, []);

  // Inicjalizacja instancji MapLibre
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    initMapProtocols();
    ensureOfflineProtocol();

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: buildOnlineAlpineStyle(),
      center: INITIAL_CENTER,
      zoom: INITIAL_ZOOM,
      maxPitch: 60,
      attributionControl: { compact: true },
    });

    const geolocateControl = new maplibregl.GeolocateControl({
      positionOptions: {
        enableHighAccuracy: true,
        timeout: 15_000,
        maximumAge: 5_000,
      },
      trackUserLocation: true,
      showAccuracyCircle: true,
    });
    geolocateControl.on('trackuserlocationstart', () => onGpsActiveChangeRef.current?.(true));
    geolocateControl.on('trackuserlocationend', () => onGpsActiveChangeRef.current?.(false));
    geolocateControl.on('error', () => onGpsActiveChangeRef.current?.(false));
    geolocateControlRef.current = geolocateControl;
    map.addControl(geolocateControl, 'bottom-right');

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-left');

    const handleStyleReady = () => {
      applyOverlays(map);
      flushPendingOfflineFitBounds(map);
    };

    map.on('load', handleStyleReady);
    map.on('style.load', handleStyleReady);

    // Gest przytrzymania (long-press 500 ms) na urządzeniach dotykowych
    const canvas = map.getCanvas();
    let longPressTimer: number | null = null;
    let longPressTriggered = false;
    let touchStartX = 0;
    let touchStartY = 0;

    const cancelLongPress = () => {
      if (longPressTimer !== null) {
        window.clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    };

    const handleTouchStart = (ev: TouchEvent) => {
      lastTouchAtRef.current = Date.now();
      cancelLongPress();
      longPressTriggered = false;

      if (ev.touches.length !== 1 || isSelectingBboxRef.current) return;
      touchStartX = ev.touches[0].clientX;
      touchStartY = ev.touches[0].clientY;

      longPressTimer = window.setTimeout(() => {
        longPressTimer = null;
        longPressTriggered = true;
        longPressSuppressClickUntilRef.current = Date.now() + 800;
        navigator.vibrate?.(20);

        const rect = canvas.getBoundingClientRect();
        const lngLat = map.unproject(
          new maplibregl.Point(touchStartX - rect.left, touchStartY - rect.top)
        );

        if (waypointsRef.current.length > 0 && isPlanningModeRef.current) {
          onAddWaypointRef.current({ lng: lngLat.lng, lat: lngLat.lat });
        } else {
          onSelectPlaceRef.current({
            name: 'Punkt na mapie',
            kind: 'point',
            kindLabel: 'Punkt na mapie',
            ele: null,
            lng: lngLat.lng,
            lat: lngLat.lat,
          });
        }
      }, 500);
    };

    const handleTouchMove = (ev: TouchEvent) => {
      if (longPressTimer === null) return;
      if (ev.touches.length !== 1) {
        cancelLongPress();
        return;
      }
      const dx = ev.touches[0].clientX - touchStartX;
      const dy = ev.touches[0].clientY - touchStartY;
      if (dx * dx + dy * dy > 100) {
        cancelLongPress();
      }
    };

    const handleTouchEnd = () => {
      lastTouchAtRef.current = Date.now();
      cancelLongPress();
      if (longPressTriggered) {
        longPressSuppressClickUntilRef.current = Date.now() + 500;
        longPressTriggered = false;
      }
    };

    const mapContainer = map.getContainer();
    let isTouchActive = false;

    const handleContainerTouchStart = () => {
      isTouchActive = true;
      lastTouchAtRef.current = Date.now();
    };

    const handleContainerTouchEnd = (ev: TouchEvent) => {
      lastTouchAtRef.current = Date.now();
      if (ev.touches.length === 0) {
        isTouchActive = false;
      }
    };

    const handleContainerContextMenu = (ev: MouseEvent) => {
      const pointerType = (ev as MouseEvent & { pointerType?: string }).pointerType;
      if (pointerType === 'mouse') return;

      const now = Date.now();
      if (
        pointerType === 'touch' ||
        isTouchActive ||
        longPressTriggered ||
        longPressTimer !== null ||
        now - lastTouchAtRef.current < 1500 ||
        now < longPressSuppressClickUntilRef.current
      ) {
        ev.preventDefault();
        ev.stopPropagation();
      }
    };

    canvas.addEventListener('touchstart', handleTouchStart, { passive: true });
    canvas.addEventListener('touchmove', handleTouchMove, { passive: true });
    canvas.addEventListener('touchend', handleTouchEnd, { passive: true });
    canvas.addEventListener('touchcancel', handleTouchEnd, { passive: true });
    mapContainer.addEventListener('touchstart', handleContainerTouchStart, {
      capture: true,
      passive: true,
    });
    mapContainer.addEventListener('touchend', handleContainerTouchEnd, {
      capture: true,
      passive: true,
    });
    mapContainer.addEventListener('touchcancel', handleContainerTouchEnd, {
      capture: true,
      passive: true,
    });
    mapContainer.addEventListener('contextmenu', handleContainerContextMenu, { capture: true });

    const cleanupTouchLongPress = () => {
      cancelLongPress();
      isTouchActive = false;
      canvas.removeEventListener('touchstart', handleTouchStart);
      canvas.removeEventListener('touchmove', handleTouchMove);
      canvas.removeEventListener('touchend', handleTouchEnd);
      canvas.removeEventListener('touchcancel', handleTouchEnd);
      mapContainer.removeEventListener('touchstart', handleContainerTouchStart, { capture: true });
      mapContainer.removeEventListener('touchend', handleContainerTouchEnd, { capture: true });
      mapContainer.removeEventListener('touchcancel', handleContainerTouchEnd, { capture: true });
      mapContainer.removeEventListener('contextmenu', handleContainerContextMenu, {
        capture: true,
      });
    };

    map.on('click', (e) => {
      const now = Date.now();
      if (
        isSelectingBboxRef.current ||
        now < bboxSuppressClickUntilRef.current ||
        now < longPressSuppressClickUntilRef.current
      ) {
        return;
      }

      const orig = e.originalEvent as MouseEvent & { pointerType?: string };
      const isTouch = orig.pointerType === 'touch' || now - lastTouchAtRef.current < 700;

      // 1. Klikalne POI (szczyty, schroniska, przełęcze, stawy, miejscowości)
      const isOutdoorHdCovering =
        sourceModeRef.current !== 'offline' &&
        detailModeRef.current === 'outdoor-hd' &&
        map.getZoom() >= DETAIL_ZOOM_THRESHOLD;

      if (!isOutdoorHdCovering) {
        const poiLayers = getExistingPoiLayers(map);
        if (poiLayers.length > 0) {
          const pad = isTouch ? 12 : 6;
          const bbox: [maplibregl.PointLike, maplibregl.PointLike] = [
            [e.point.x - pad, e.point.y - pad],
            [e.point.x + pad, e.point.y + pad],
          ];
          const hits = map.queryRenderedFeatures(bbox, { layers: poiLayers });
          for (const hit of hits) {
            const place = featureToSelectedPlace(hit, e.lngLat);
            if (place) {
              onSelectPlaceRef.current(place);
              return;
            }
          }
        }
      }

      // 2. Na dotyku zwykłe tapnięcie w pustą mapę nie dodaje punktu
      if (isTouch) return;

      // 3. Na komputerze (mysz) dodaj punkt w trybie planowania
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

    // Nieblokujący dymek hover dla via ferrat, łańcuchów i drabinek
    const aidPopup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
      maxWidth: '260px',
    });
    aidPopupRef.current = aidPopup;

    for (const layerId of AID_INTERACTIVE_LAYERS) {
      map.on('mousemove', layerId, (e) => {
        if (
          sourceModeRef.current !== 'offline' &&
          detailModeRef.current === 'outdoor-hd' &&
          map.getZoom() >= DETAIL_ZOOM_THRESHOLD
        ) {
          aidPopup.remove();
          return;
        }
        const feature = e.features?.[0];
        if (!feature?.properties) return;

        if (!isPlanningModeRef.current) {
          map.getCanvas().style.cursor = 'pointer';
        }

        aidPopup
          .setLngLat(e.lngLat)
          .setDOMContent(createAidPopupContent(feature.properties as Record<string, unknown>))
          .addTo(map);

        const popupEl = aidPopup.getElement();
        if (popupEl) {
          popupEl.style.pointerEvents = 'none';
          const content = popupEl.querySelector('.maplibregl-popup-content') as HTMLElement | null;
          if (content) {
            content.style.padding = '0';
            content.style.background = 'transparent';
            content.style.boxShadow = 'none';
          }
          const tip = popupEl.querySelector('.maplibregl-popup-tip') as HTMLElement | null;
          if (tip) {
            tip.style.display = 'none';
          }
        }
      });

      map.on('mouseleave', layerId, () => {
        aidPopup.remove();
        map.getCanvas().style.cursor = isPlanningModeRef.current ? 'crosshair' : '';
      });
    }

    // Kursor pointer po najechaniu na klikalne szczyty, schroniska, przełęcze i miejscowości
    for (const layerId of POI_INTERACTIVE_LAYERS) {
      map.on('mouseenter', layerId, () => {
        if (isSelectingBboxRef.current) return;
        if (
          sourceModeRef.current !== 'offline' &&
          detailModeRef.current === 'outdoor-hd' &&
          map.getZoom() >= DETAIL_ZOOM_THRESHOLD
        ) {
          return;
        }
        map.getCanvas().style.cursor = 'pointer';
      });

      map.on('mouseleave', layerId, () => {
        map.getCanvas().style.cursor =
          isPlanningModeRef.current || isSelectingBboxRef.current ? 'crosshair' : '';
      });
    }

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
      aidPopupRef.current?.remove();
      aidPopupRef.current = null;
      map.remove();
      mapRef.current = null;
      geolocateControlRef.current = null;
      onGpsActiveChangeRef.current?.(false);
      isFirstStyleRun.current = true;
      lastStyleKeyRef.current = 'online';
      lastDetailZoomState.current = null;
      lastMapHoverIdxRef.current = null;
      lastHandledFocusSeqRef.current = 0;
      pendingOfflineFitBoundsRef.current = null;
      selectedPlaceMarkerRef.current?.remove();
      selectedPlaceMarkerRef.current = null;
      cleanupTouchLongPress();
    };
  }, [applyOverlays, flushPendingOfflineFitBounds]);

  // Udostępnienie wyzwalacza GPS dla mobilnego przycisku w MobileChrome
  useEffect(() => {
    if (!gpsTriggerRef) return;
    gpsTriggerRef.current = () => geolocateControlRef.current?.trigger() ?? false;
    return () => {
      gpsTriggerRef.current = null;
    };
  }, [gpsTriggerRef]);

  // Kursor w trybie planowania lub zaznaczania bbox
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor = isPlanningMode || isSelectingBbox ? 'crosshair' : '';
  }, [isPlanningMode, isSelectingBbox]);

  // Tryb zaznaczania prostokąta (bbox) przeciągnięciem myszy
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isSelectingBbox) return;

    map.dragPan.disable();
    map.getCanvas().style.cursor = 'crosshair';

    const updatePreview = (bbox: [number, number, number, number] | null) => {
      if (!map.getSource(BBOX_IDS.source) && map.isStyleLoaded()) {
        ensureBboxLayers(map);
      }
      const src = map.getSource(BBOX_IDS.source) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(bboxToFeatureCollection(bbox));
    };

    const handleMouseDown = (e: maplibregl.MapMouseEvent) => {
      if (e.originalEvent.button !== 0) return;
      e.preventDefault();
      bboxStartRef.current = e.lngLat;
      updatePreview([e.lngLat.lng, e.lngLat.lat, e.lngLat.lng, e.lngLat.lat]);
    };

    const handleMouseMove = (e: maplibregl.MapMouseEvent) => {
      const start = bboxStartRef.current;
      if (!start) return;
      updatePreview([
        Math.min(start.lng, e.lngLat.lng),
        Math.min(start.lat, e.lngLat.lat),
        Math.max(start.lng, e.lngLat.lng),
        Math.max(start.lat, e.lngLat.lat),
      ]);
    };

    const handleMouseUp = (e: maplibregl.MapMouseEvent) => {
      const start = bboxStartRef.current;
      if (!start) return;
      bboxStartRef.current = null;

      const w = Math.min(start.lng, e.lngLat.lng);
      const s = Math.min(start.lat, e.lngLat.lat);
      const east = Math.max(start.lng, e.lngLat.lng);
      const n = Math.max(start.lat, e.lngLat.lat);

      if (east - w < 0.002 || n - s < 0.002) {
        updatePreview(null);
        return;
      }

      const bbox: [number, number, number, number] = [
        Number(w.toFixed(5)),
        Number(s.toFixed(5)),
        Number(east.toFixed(5)),
        Number(n.toFixed(5)),
      ];
      bboxSuppressClickUntilRef.current = Date.now() + 250;
      updatePreview(bbox);
      onSelectBboxRef.current(bbox);
    };

    const handleWindowMouseUp = () => {
      if (!bboxStartRef.current) return;
      bboxStartRef.current = null;
      updatePreview(selectedBboxRef.current);
    };

    map.on('mousedown', handleMouseDown);
    map.on('mousemove', handleMouseMove);
    map.on('mouseup', handleMouseUp);
    window.addEventListener('mouseup', handleWindowMouseUp);

    return () => {
      map.off('mousedown', handleMouseDown);
      map.off('mousemove', handleMouseMove);
      map.off('mouseup', handleMouseUp);
      window.removeEventListener('mouseup', handleWindowMouseUp);
      map.dragPan.enable();
      bboxStartRef.current = null;
      map.getCanvas().style.cursor = isPlanningModeRef.current ? 'crosshair' : '';
    };
  }, [isSelectingBbox, ensureBboxLayers]);

  // Synchronizacja zaznaczonego bbox (np. czyszczenie po zamknięciu modala)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.isStyleLoaded()) {
      ensureBboxLayers(map);
    } else {
      map.once('load', () => ensureBboxLayers(map));
    }
  }, [selectedBbox, ensureBboxLayers]);

  // Zmiana źródła podkładu Online <-> Lokalny PC <-> Offline (.mapack)
  useEffect(() => {
    if (isFirstStyleRun.current) {
      isFirstStyleRun.current = false;
      return;
    }

    const map = mapRef.current;
    if (!map) return;

    const useOffline = sourceMode === 'offline' && activeOfflinePacks.length > 0;
    const useLocal =
      !useOffline && sourceMode === 'pc-local' && Boolean(serverStatus?.detected.basemap);
    const useHybridOnline =
      !useOffline &&
      !useLocal &&
      sourceMode === 'online' &&
      allowOnlineFallback &&
      activeOfflinePacks.length > 0;

    const nextKey = useOffline
      ? `offline:${getOfflineMergedKey(activeOfflinePacks)}`
      : useLocal
        ? `local:${allowOnlineFallback ? 'hybrid' : 'pure'}:${serverStatus!.detected.basemap}:${serverStatus!.detected.dem ?? ''}:${serverStatus!.detected.hillshade ?? ''}:${serverStatus!.hgtInfo?.signature ?? ''}`
        : useHybridOnline
          ? `online-hybrid:${getOfflineMergedKey(activeOfflinePacks)}`
          : 'online';

    if (nextKey === lastStyleKeyRef.current) return;
    lastStyleKeyRef.current = nextKey;

    if (useOffline) {
      ensureOfflineProtocol();
      setActiveOfflinePacks(activeOfflinePacks);
      map.setStyle(buildOfflinePackStyle(activeOfflinePacks), {
        diff: false,
      });
    } else if (useLocal && serverStatus?.detected.basemap) {
      map.setStyle(buildLocalPcStyle(serverStatus.detected.basemap, allowOnlineFallback), {
        diff: false,
      });
    } else {
      if (useHybridOnline) {
        ensureOfflineProtocol();
        setActiveOfflinePacks(activeOfflinePacks);
      }
      map.setStyle(buildOnlineAlpineStyle(), { diff: false });
    }
  }, [
    sourceMode,
    allowOnlineFallback,
    activeOfflinePacks,
    serverStatus?.detected.basemap,
    serverStatus?.detected.dem,
    serverStatus?.detected.hillshade,
    serverStatus?.hgtInfo?.signature,
  ]);

  // Centrowanie mapy na wybraną paczkę offline (wyłącznie na jawne żądanie użytkownika / wejście w tryb offline)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !offlineFocusRequest) return;
    if (offlineFocusRequest.seq === lastHandledFocusSeqRef.current) return;

    const targetPack = activeOfflinePacks.find((p) => p.id === offlineFocusRequest.packId);
    if (!targetPack) return;

    lastHandledFocusSeqRef.current = offlineFocusRequest.seq;
    pendingOfflineFitBoundsRef.current = {
      packId: targetPack.id,
      bbox: targetPack.manifest.bbox,
      maxZoom: targetPack.manifest.maxZoom,
    };

    const isStrictOffline = sourceMode === 'offline' && activeOfflinePacks.length > 0;
    const isHybridOnline =
      sourceMode === 'online' && allowOnlineFallback && activeOfflinePacks.length > 0;
    const expectedStyleKey = isStrictOffline
      ? `offline:${getOfflineMergedKey(activeOfflinePacks)}`
      : isHybridOnline
        ? `online-hybrid:${getOfflineMergedKey(activeOfflinePacks)}`
        : null;
    if (expectedStyleKey && lastStyleKeyRef.current === expectedStyleKey && map.isStyleLoaded()) {
      flushPendingOfflineFitBounds(map);
    }
  }, [
    offlineFocusRequest,
    sourceMode,
    allowOnlineFallback,
    activeOfflinePacks,
    flushPendingOfflineFitBounds,
  ]);

  // Przełączanie widoczności szlaków, cieniowania i warstwic
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.isStyleLoaded()) return;

    const isStrictOffline = sourceMode === 'offline' && activeOfflinePacks.length > 0;
    const isHybridOnline =
      sourceMode === 'online' && allowOnlineFallback && activeOfflinePacks.length > 0;
    const useOfflineOverlays = isStrictOffline || isHybridOnline;
    const useVectorTrails = Boolean(
      (serverStatus?.hasLocalVectorTrails && sourceMode === 'pc-local') ||
        (useOfflineOverlays && hasOfflineGeojson(activeOfflinePacks, 'topo-trails.geojson'))
    );
    const showRasterTrails = !useVectorTrails || isHybridOnline;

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
        layers.trails && showRasterTrails ? 'visible' : 'none'
      );
    }

    const useLocalHillshade = Boolean(
      ((serverStatus?.detected.hillshade || serverStatus?.hasLocalHgt) &&
        sourceMode === 'pc-local') ||
        (isStrictOffline && activeOfflinePacks.some((p) => Boolean(p.manifest.layers.hillshadeTiles)))
    );
    if (map.getLayer(OVERLAY_IDS.hillshadeLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.hillshadeLayer,
        'visibility',
        layers.hillshade && !useLocalHillshade ? 'visible' : 'none'
      );
    }
    if (map.getLayer(OVERLAY_IDS.localHillshadeLayer)) {
      map.setLayoutProperty(
        OVERLAY_IDS.localHillshadeLayer,
        'visibility',
        layers.hillshade && useLocalHillshade ? 'visible' : 'none'
      );
    }

    const contourVis = layers.contours ? 'visible' : 'none';
    if (map.getLayer(OVERLAY_IDS.contourLineLayer)) {
      map.setLayoutProperty(OVERLAY_IDS.contourLineLayer, 'visibility', contourVis);
    }
    if (map.getLayer(OVERLAY_IDS.contourLabelLayer)) {
      map.setLayoutProperty(OVERLAY_IDS.contourLabelLayer, 'visibility', contourVis);
    }
  }, [
    layers,
    sourceMode,
    allowOnlineFallback,
    activeOfflinePacks,
    serverStatus?.hasLocalVectorTrails,
    serverStatus?.detected.hillshade,
    serverStatus?.hasLocalHgt,
  ]);

  // Odświeżenie danych Topo HD po kliknięciu "Odśwież status serwera"
  useEffect(() => {
    const map = mapRef.current;
    const useOfflineOverlays =
      activeOfflinePacksRef.current.length > 0 &&
      (sourceModeRef.current === 'offline' ||
        (sourceModeRef.current === 'online' && allowOnlineFallbackRef.current));
    if (!map || !map.isStyleLoaded() || useOfflineOverlays) return;

    const baseUrl = getServerBaseUrl();
    if (serverStatus?.hasLocalTopoTerrain && map.getSource(OVERLAY_IDS.topoTerrainSource)) {
      const src = map.getSource(OVERLAY_IDS.topoTerrainSource) as maplibregl.GeoJSONSource;
      src.setData(`${baseUrl}/api/topo-terrain`);
    }
    if (serverStatus?.hasLocalVectorTrails && map.getSource(OVERLAY_IDS.topoTrailsSource)) {
      const src = map.getSource(OVERLAY_IDS.topoTrailsSource) as maplibregl.GeoJSONSource;
      src.setData(`${baseUrl}/api/topo-trails`);
    }
    if (serverStatus?.hasLocalTopoAids && map.getSource(OVERLAY_IDS.topoAidsSource)) {
      const src = map.getSource(OVERLAY_IDS.topoAidsSource) as maplibregl.GeoJSONSource;
      src.setData(`${baseUrl}/api/topo-aids`);
    }
  }, [
    serverStatus?.hasLocalTopoTerrain,
    serverStatus?.hasLocalVectorTrails,
    serverStatus?.hasLocalTopoAids,
  ]);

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
    if (detailMode === 'outdoor-hd') {
      aidPopupRef.current?.remove();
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

  // Czerwona pinezka wybranego miejsca (POI lub punkt z przytrzymania na telefonie)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (selectedPlaceMarkerRef.current) {
      selectedPlaceMarkerRef.current.remove();
      selectedPlaceMarkerRef.current = null;
    }

    if (!selectedPlace) return;

    const el = createSelectedPlacePinElement(selectedPlace.name);
    el.addEventListener('click', (ev) => {
      ev.stopPropagation();
    });

    selectedPlaceMarkerRef.current = new maplibregl.Marker({
      element: el,
      anchor: 'bottom',
    })
      .setLngLat([selectedPlace.lng, selectedPlace.lat])
      .addTo(map);
  }, [selectedPlace]);

  // Blokada przesuwania mapy daleko poza aktywne paczki (tylko bez sieci lub w ręcznym trybie Offline)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (sourceMode === 'offline' && activeOfflinePacks.length > 0 && restrictOfflineBounds) {
      const combined = getCombinedBbox(activeOfflinePacks);
      if (combined) {
        const [w, s, e, n] = combined;
        const padLng = Math.max(0.03, (e - w) * 0.15);
        const padLat = Math.max(0.02, (n - s) * 0.15);
        map.setMaxBounds([
          [Math.max(-180, w - padLng), Math.max(-85, s - padLat)],
          [Math.min(180, e + padLng), Math.min(85, n + padLat)],
        ]);
        return;
      }
    }

    map.setMaxBounds(null);
  }, [sourceMode, activeOfflinePacks, restrictOfflineBounds]);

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
