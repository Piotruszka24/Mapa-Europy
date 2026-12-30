import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import { getServerBaseUrl } from '../services/serverApi';
import { getCombinedBbox, type OfflinePackMeta } from '../services/offlinePackStore';
import type { MapSourceMode, ServerStatus } from '../types/map';
import {
  getOfflineMergedVectorTileUrl,
  getOfflineResourceUrl,
  OFFLINE_MERGED_PACK_ID,
} from './offlineProtocol';

// Szybki podkład wektorowy całej Europy (OpenFreeMap)
export const ONLINE_BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

// Źródło kafelków wektorowych całej Europy (OpenFreeMap / schemat OpenMapTiles)
export const ONLINE_OPENFREEMAP_TILES_URL = 'https://tiles.openfreemap.org/planet';

// Oficjalna warstwa szlaków pieszych Europy (Waymarked Trails – używana online)
export const ONLINE_TRAILS_TILE_URL = 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png';

// Kafelki wysokościowe Terrarium DEM
export const ONLINE_DEM_TILE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

// Ostra warstwa topograficzna Góry HD (Freemap Outdoor) dostępna po przybliżeniu >= z11
export const ONLINE_OUTDOOR_HD_TILE_URL = 'https://outdoor.tiles.freemap.sk/{z}/{x}/{y}';

// Czcionki wektorowe (kompatybilne z Protomaps i maplibre-contour: Regular, Medium, Italic)
export const VECTOR_GLYPHS_URL =
  'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf';

// Próg przybliżenia dla przełącznika Wektor / Góry HD
export const DETAIL_ZOOM_THRESHOLD = 11;

export const OVERLAY_IDS = {
  // Teren alpejski (Etap 5.5A)
  topoTerrainSource: 'euromap-topo-terrain-source',
  topoFellLayer: 'euromap-topo-fell',
  topoScrubLayer: 'euromap-topo-scrub',
  topoRockLayer: 'euromap-topo-rock',
  topoScreeLayer: 'euromap-topo-scree',
  topoGlacierLayer: 'euromap-topo-glacier',
  topoGlacierOutlineLayer: 'euromap-topo-glacier-outline',
  topoCliffLineLayer: 'euromap-topo-cliff-line',
  topoCliffTickLayer: 'euromap-topo-cliff-ticks',
  // Szlaki wektorowe w prawdziwych kolorach (Etap 5.5A)
  topoTrailsSource: 'euromap-topo-trails-source',
  topoTrailsCasingLayer: 'euromap-topo-trails-casing',
  topoTrailsLineLayer: 'euromap-topo-trails-line',
  // Szlaki rastrowe (Waymarked Trails – fallback online)
  trailsSource: 'euromap-trails-source',
  trailsLayer: 'euromap-trails-layer',
  // Łańcuchy, drabinki, klamry i via ferraty (Etap 5.5A2)
  topoAidsSource: 'euromap-topo-aids-source',
  topoVfCasingLayer: 'euromap-topo-vf-casing',
  topoVfDarkLayer: 'euromap-topo-vf-dark',
  topoVfRedLayer: 'euromap-topo-vf-red',
  topoVfBadgeLayer: 'euromap-topo-vf-badges',
  topoVfPointLayer: 'euromap-topo-vf-points',
  topoAidLineLayer: 'euromap-topo-aid-lines',
  topoAidPointLayer: 'euromap-topo-aid-points',
  // Rzeźba terenu, lokalny hillshade RGBA i warstwice
  demSource: 'euromap-dem-source',
  hillshadeLayer: 'euromap-hillshade-layer',
  localHillshadeSource: 'euromap-local-hillshade-source',
  localHillshadeLayer: 'euromap-local-hillshade-layer',
  contourSource: 'euromap-contour-source',
  contourLineLayer: 'euromap-contour-lines',
  contourLabelLayer: 'euromap-contour-labels',
  // Szczyty, przełęcze, lodowce, schroniska i stawy
  topoPoisSource: 'euromap-topo-pois-source',
  topoWaterLabelLayer: 'euromap-topo-water-labels',
  topoGlacierLabelLayer: 'euromap-topo-glacier-labels',
  topoPassLayer: 'euromap-topo-passes',
  topoViewpointLayer: 'euromap-topo-viewpoints',
  topoPeakLayer: 'euromap-topo-peaks',
  topoHutLayer: 'euromap-topo-huts',
  // Opcjonalna nakładka Góry HD
  outdoorHdSource: 'euromap-outdoor-hd-source',
  outdoorHdLayer: 'euromap-outdoor-hd-layer',
} as const;

export function getActiveDemConfig(
  serverStatus: ServerStatus | null,
  sourceMode: MapSourceMode = 'online',
  activeOfflinePacks: OfflinePackMeta[] = [],
  useHybridOfflineDem = false
): {
  tileUrl: string;
  minzoom?: number;
  maxzoom: number;
  bounds?: [number, number, number, number];
  isLocal: boolean;
} {
  if (sourceMode === 'offline' || useHybridOfflineDem) {
    const demPacks = activeOfflinePacks.filter((pack) => Boolean(pack.manifest.layers.demTiles));
    if (demPacks.length > 0) {
      const versionKey = demPacks
        .map((p) => p.id)
        .sort()
        .join(',');

      if (useHybridOfflineDem && sourceMode !== 'offline') {
        const localMaxZoom = Math.max(
          ...demPacks.map((p) => p.manifest.layers.demTiles!.maxZoom)
        );
        return {
          tileUrl: getOfflineResourceUrl(
            OFFLINE_MERGED_PACK_ID,
            'tiles/dem/{z}/{x}/{y}.png',
            versionKey,
            { allowOnlineFallback: true }
          ),
          maxzoom: Math.max(12, Math.min(localMaxZoom, 14)),
          isLocal: true,
        };
      }

      const minzoom = Math.min(...demPacks.map((p) => p.manifest.layers.demTiles!.minZoom));
      const maxzoom = Math.max(...demPacks.map((p) => p.manifest.layers.demTiles!.maxZoom));
      const bounds = getCombinedBbox(demPacks) ?? undefined;

      return {
        tileUrl: getOfflineResourceUrl(
          OFFLINE_MERGED_PACK_ID,
          'tiles/dem/{z}/{x}/{y}.png',
          versionKey
        ),
        minzoom,
        maxzoom,
        ...(bounds ? { bounds } : {}),
        isLocal: true,
      };
    }
  }

  if (sourceMode === 'pc-local') {
    const baseUrl = getServerBaseUrl();

    if (serverStatus?.detected.dem) {
      return {
        tileUrl: `${baseUrl}/tiles/dem/{z}/{x}/{y}.png`,
        minzoom: serverStatus.demInfo?.minZoom,
        maxzoom: Math.min(serverStatus.demInfo?.maxZoom ?? 13, 14),
        bounds: serverStatus.demInfo?.bounds ?? undefined,
        isLocal: true,
      };
    }

    if (serverStatus?.hasLocalHgt) {
      return {
        tileUrl: `${baseUrl}/tiles/hgt-dem/{z}/{x}/{y}.png`,
        minzoom: serverStatus.hgtInfo?.minZoom ?? 8,
        maxzoom: serverStatus.hgtInfo?.demMaxZoom ?? 13,
        bounds: serverStatus.hgtInfo?.bounds ?? undefined,
        isLocal: true,
      };
    }
  }

  return {
    tileUrl: ONLINE_DEM_TILE_URL,
    maxzoom: 12,
    isLocal: false,
  };
}


/**
 * Jasny styl alpejski dla mapy Online (OpenFreeMap / OpenMapTiles).
 * Odwzorowuje paletę z buildLocalPcStyle; warstwa water-fill zachowuje tę samą nazwę,
 * aby faktury terenu, hillshade i warstwice trafiały pod wodę.
 */
export function buildOnlineAlpineStyle(): StyleSpecification {
  const nameExpr: ExpressionSpecification = [
    'coalesce',
    ['get', 'name:pl'],
    ['get', 'name'],
    ['get', 'name:latin'],
    '',
  ];

  return {
    version: 8,
    name: 'EuroMap Alpine Topo (Online OpenFreeMap)',
    glyphs: VECTOR_GLYPHS_URL,
    sources: {
      openmaptiles: {
        type: 'vector',
        url: ONLINE_OPENFREEMAP_TILES_URL,
        attribution: '© OpenFreeMap © OpenMapTiles © OpenStreetMap contributors',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': '#f5f4ee' },
      },
      // Parki narodowe i rezerwaty (pod skałami i lodowcami, żeby nie barwić szczytów na zielono)
      {
        id: 'park-protected',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['national_park', 'nature_reserve', 'protected_area']],
        ],
        paint: { 'fill-color': '#b5d692', 'fill-opacity': 0.26 },
      },
      {
        id: 'landcover-grass',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'grass'],
        paint: { 'fill-color': '#e4efcf', 'fill-opacity': 0.85 },
      },
      {
        id: 'landcover-forest',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'wood'],
        paint: { 'fill-color': '#b9db96', 'fill-opacity': 0.94 },
      },
      // Kosodrzewina, zarośla i wrzosowiska (po lesie i trawie — niezależnie od wartości class w OMT)
      {
        id: 'landcover-scrub',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'subclass'], ['literal', ['scrub', 'heath']]],
        paint: { 'fill-color': '#d6e6bc', 'fill-opacity': 0.86 },
      },
      {
        id: 'landcover-rock',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'class'], ['literal', ['rock', 'sand']]],
        paint: { 'fill-color': '#c7c4bc', 'fill-opacity': 0.88 },
      },
      {
        id: 'landcover-glacier',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['==', ['get', 'class'], 'ice'],
        paint: { 'fill-color': '#deeffd', 'fill-opacity': 0.95 },
      },
      {
        id: 'landuse-park',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['park', 'village_green', 'recreation_ground']],
        ],
        paint: { 'fill-color': '#b5d692', 'fill-opacity': 0.36 },
      },
      {
        id: 'landuse-urban',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['residential', 'commercial', 'industrial', 'retail', 'suburb', 'neighbourhood']],
        ],
        paint: { 'fill-color': '#e9e3d6', 'fill-opacity': 0.78 },
      },
      // Jeziora, stawy i większe rzeki (NAD hillshade i warstwicami)
      {
        id: 'water-fill',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        paint: { 'fill-color': '#8cc6f2' },
      },
      {
        id: 'waterway-river',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        filter: ['in', ['get', 'class'], ['literal', ['river', 'canal']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#4997d6',
          'line-width': ['interpolate', ['linear'], ['zoom'], 7, 0.75, 14, 2.5],
        },
      },
      {
        id: 'waterway-stream',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        minzoom: 10,
        filter: ['in', ['get', 'class'], ['literal', ['stream', 'ditch', 'drain']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#4997d6',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.65, 14, 1.6],
        },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 13,
        paint: { 'fill-color': '#c4bfb4', 'fill-outline-color': '#928c7f' },
      },
      // Ścieżki i chodniki
      {
        id: 'roads-path-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['==', ['get', 'class'], 'path'],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 15, 2.8],
          'line-opacity': 0.55,
        },
      },
      {
        id: 'roads-path',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['==', ['get', 'class'], 'path'],
        paint: {
          'line-color': '#57534e',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.85, 15, 1.7],
          'line-dasharray': [2.2, 2.0],
        },
      },
      // Drogi leśne i polne
      {
        id: 'roads-track',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 10,
        filter: ['==', ['get', 'class'], 'track'],
        paint: {
          'line-color': '#78716c',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 15, 2.3],
          'line-dasharray': [4, 2],
        },
      },
      // Linie kolejowe
      {
        id: 'roads-rail',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 9,
        filter: ['==', ['get', 'class'], 'rail'],
        paint: {
          'line-color': '#52525b',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.9, 14, 2.2],
        },
      },
      {
        id: 'roads-rail-dash',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['==', ['get', 'class'], 'rail'],
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.7, 14, 1.3],
          'line-dasharray': [3, 3],
        },
      },
      // Kolejki linowe i wyciągi
      {
        id: 'roads-aerialway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['==', ['get', 'class'], 'aerialway'],
        paint: {
          'line-color': '#334155',
          'line-width': 1.4,
          'line-dasharray': [1, 3],
        },
      },
      // Drogi lokalne i średnie
      {
        id: 'roads-minor-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['service', 'minor', 'tertiary', 'secondary']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#94a3b8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.4, 15, 5.2],
        },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['service', 'minor', 'tertiary', 'secondary']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 15, 3.8],
        },
      },
      // Drogi główne i autostrady
      {
        id: 'roads-major-casing',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk', 'motorway']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#b45309',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 14, 6.2],
        },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['in', ['get', 'class'], ['literal', ['primary', 'trunk', 'motorway']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#fbbf24',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.9, 14, 4.5],
        },
      },
      // Granice administracyjne i państwowe
      {
        id: 'boundary-region',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        minzoom: 7,
        filter: ['all', ['==', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]],
        paint: {
          'line-color': '#7e22ce',
          'line-width': 0.9,
          'line-dasharray': [3, 3],
          'line-opacity': 0.24,
        },
      },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        filter: ['all', ['==', ['get', 'admin_level'], 2], ['!=', ['get', 'maritime'], 1]],
        paint: {
          'line-color': '#7e22ce',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.0, 13, 2.0],
          'line-dasharray': [5, 3],
          'line-opacity': 0.58,
        },
      },
      // Etykiety rzek i potoków (pierwsza warstwa symbol — szlaki i urwiska trafiają pod nią)
      {
        id: 'online-labels-waterways',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        minzoom: 11,
        filter: [
          'all',
          ['in', ['get', 'class'], ['literal', ['river', 'canal', 'stream']]],
          ['!=', nameExpr, ''],
        ],
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': 360,
          'text-field': nameExpr as never,
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 9.5, 15, 11.5],
          'text-max-angle': 30,
        },
        paint: {
          'text-color': '#0b4f7c',
          'text-halo-color': 'rgba(255, 255, 255, 0.92)',
          'text-halo-width': 1.6,
        },
      },
      // Etykiety jezior i stawów
      {
        id: 'online-labels-water',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'water_name',
        minzoom: 10,
        filter: [
          'all',
          ['in', ['get', 'class'], ['literal', ['lake', 'pond', 'reservoir']]],
          ['!=', nameExpr, ''],
        ],
        layout: {
          'text-field': nameExpr as never,
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 9.5, 15, 12.5],
          'text-max-width': 9,
          'text-padding': 4,
        },
        paint: {
          'text-color': '#0b4f7c',
          'text-halo-color': 'rgba(255, 255, 255, 0.94)',
          'text-halo-width': 2.0,
        },
      },
      // Etykiety szczytów i przełęczy (z wysokością ele)
      {
        id: 'online-labels-peaks',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'mountain_peak',
        minzoom: 10.5,
        filter: [
          'all',
          ['in', ['get', 'class'], ['literal', ['peak', 'volcano', 'saddle']]],
          ['!=', nameExpr, ''],
        ],
        layout: {
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 999],
          'text-field': [
            'case',
            [
              'all',
              ['has', 'ele'],
              ['!=', ['get', 'ele'], null],
              ['!=', ['to-string', ['get', 'ele']], ''],
            ],
            [
              'format',
              nameExpr,
              {},
              '\n',
              {},
              ['to-string', ['get', 'ele']],
              { 'font-scale': 0.88, 'text-color': '#44403c' },
            ],
            nameExpr,
          ] as never,
          'text-font': [
            'case',
            ['==', ['get', 'class'], 'saddle'],
            ['literal', ['Noto Sans Italic']],
            ['literal', ['Noto Sans Medium']],
          ],
          'text-size': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10.5,
            ['case', ['>=', ['coalesce', ['get', 'ele'], 0], 2200], 10.5, 9],
            14.5,
            ['case', ['>=', ['coalesce', ['get', 'ele'], 0], 2200], 13, 11],
          ],
          'text-line-height': 1.1,
          'text-max-width': 11,
          'text-padding': 4,
        },
        paint: {
          'text-color': [
            'case',
            ['==', ['get', 'class'], 'saddle'],
            '#3f3b37',
            '#18181b',
          ],
          'text-halo-color': 'rgba(255, 255, 255, 0.96)',
          'text-halo-width': 2.3,
        },
      },
      // Miejscowości i miasta
      {
        id: 'online-labels-places',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: [
          'all',
          [
            'in',
            ['get', 'class'],
            [
              'literal',
              [
                'city',
                'town',
                'village',
                'hamlet',
                'suburb',
                'quarter',
                'neighbourhood',
                'isolated_dwelling',
              ],
            ],
          ],
          ['!=', nameExpr, ''],
        ],
        layout: {
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 999],
          'text-field': nameExpr as never,
          'text-font': ['Noto Sans Medium'],
          'text-size': [
            'match',
            ['get', 'class'],
            'city',
            15,
            'town',
            13,
            'village',
            11.5,
            10.5,
          ],
          'text-padding': 4,
        },
        paint: {
          'text-color': '#0f172a',
          'text-halo-color': 'rgba(255, 255, 255, 0.94)',
          'text-halo-width': 2.1,
        },
      },
      // Nazwy państw (nieklikalne, widoczne przy dużym oddaleniu)
      {
        id: 'online-labels-countries',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        maxzoom: 8,
        filter: ['all', ['==', ['get', 'class'], 'country'], ['!=', nameExpr, '']],
        layout: {
          'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
          'text-field': nameExpr as never,
          'text-font': ['Noto Sans Medium'],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08,
          'text-size': ['interpolate', ['linear'], ['zoom'], 3, 10, 7, 13],
        },
        paint: {
          'text-color': '#334155',
          'text-halo-color': 'rgba(255, 255, 255, 0.9)',
          'text-halo-width': 1.8,
        },
      },
    ],
  };
}


/**
 * Kontrastowy styl alpejski dla lokalnych plików Protomaps PMTiles (zbliżony do Mapy.com).
 * Faktury piargów, skał, kosodrzewiny, hillshade i warstwice trafiają POD warstwę water-fill.
 */
export function buildLocalPcStyle(
  basemapFilename: string,
  allowOnlineFallback = false
): StyleSpecification {
  if (allowOnlineFallback) {
    return buildOnlineAlpineStyle();
  }
  const baseUrl = getServerBaseUrl();
  const pmtilesUrl = `pmtiles://${baseUrl}/maps/${encodeURIComponent(basemapFilename)}`;

  const style: StyleSpecification = {
    version: 8,
    name: 'EuroMap Alpine Topo (Local PC)',
    glyphs: `${baseUrl}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      protomaps: {
        type: 'vector',
        url: pmtilesUrl,
        attribution: '© OpenStreetMap contributors (PC Local PMTiles)',
      },
    },
    layers: [
      {
        id: 'background',
        type: 'background',
        paint: { 'background-color': '#f5f4ee' },
      },
      {
        id: 'earth',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'earth',
        paint: { 'fill-color': '#f6f5ef' },
      },
      {
        id: 'landcover-forest',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['forest', 'wood']]],
        paint: { 'fill-color': '#b9db96', 'fill-opacity': 0.94 },
      },
      {
        id: 'landcover-scrub-grass',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['scrub', 'grassland', 'grass', 'meadow']]],
        paint: { 'fill-color': '#e4efcf', 'fill-opacity': 0.85 },
      },
      {
        id: 'landcover-rock',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['barren', 'rock', 'bare_rock', 'scree']]],
        paint: { 'fill-color': '#c7c4bc', 'fill-opacity': 0.88 },
      },
      {
        id: 'landcover-glacier',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['glacier', 'snow', 'ice']]],
        paint: { 'fill-color': '#deeffd', 'fill-opacity': 0.95 },
      },
      {
        id: 'landuse-forest-park',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'kind'],
          ['literal', ['forest', 'wood', 'nature_reserve', 'national_park', 'park']],
        ],
        paint: { 'fill-color': '#b5d692', 'fill-opacity': 0.36 },
      },
      {
        id: 'landuse-urban',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landuse',
        filter: ['in', ['get', 'kind'], ['literal', ['residential', 'commercial', 'industrial']]],
        paint: { 'fill-color': '#e9e3d6', 'fill-opacity': 0.78 },
      },
      // Jeziora i stawy górskie (NAD fakturami, hillshade i warstwicami; bez outline, żeby nie rysować szwów kafelków)
      {
        id: 'water-fill',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'water',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#8cc6f2' },
      },
      // Potoki, strumienie i rzeki
      {
        id: 'waterway-stream',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'water',
        filter: ['==', ['geometry-type'], 'LineString'],
        layout: {
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': '#4997d6',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.7, 14, 1.9],
        },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'buildings',
        minzoom: 13,
        paint: { 'fill-color': '#c4bfb4', 'fill-outline-color': '#928c7f' },
      },
      // Ścieżki i nieznakowane szlaki piesze
      {
        id: 'roads-path-casing',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 11,
        filter: ['in', ['get', 'kind'], ['literal', ['path', 'footway', 'steps']]],
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.5, 15, 2.8],
          'line-opacity': 0.55,
        },
      },
      {
        id: 'roads-path',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 11,
        filter: ['in', ['get', 'kind'], ['literal', ['path', 'footway', 'steps']]],
        paint: {
          'line-color': '#57534e',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.85, 15, 1.7],
          'line-dasharray': [2.2, 2.0],
        },
      },
      {
        id: 'roads-track',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 10,
        filter: ['==', ['get', 'kind'], 'track'],
        paint: {
          'line-color': '#78716c',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 15, 2.3],
          'line-dasharray': [4, 2],
        },
      },
      {
        id: 'roads-aerialway',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 11,
        filter: ['==', ['get', 'kind'], 'aerialway'],
        paint: {
          'line-color': '#334155',
          'line-width': 1.4,
          'line-dasharray': [1, 3],
        },
      },
      {
        id: 'roads-minor-casing',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'kind'], ['literal', ['minor_road', 'medium_road']]],
        paint: {
          'line-color': '#94a3b8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.4, 15, 5.2],
        },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'kind'], ['literal', ['minor_road', 'medium_road']]],
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 15, 3.8],
        },
      },
      {
        id: 'roads-major-casing',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'kind'], ['literal', ['major_road', 'highway']]],
        paint: {
          'line-color': '#b45309',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 14, 6.2],
        },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'kind'], ['literal', ['major_road', 'highway']]],
        paint: {
          'line-color': '#fbbf24',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.9, 14, 4.5],
        },
      },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'boundaries',
        filter: ['<=', ['get', 'kind_detail'], 2],
        paint: {
          'line-color': '#7e22ce',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.0, 13, 2.0],
          'line-dasharray': [5, 3],
          'line-opacity': 0.58,
        },
      },
      // Miejscowości i miasta
      {
        id: 'labels-places',
        type: 'symbol',
        source: 'protomaps',
        'source-layer': 'places',
        layout: {
          'text-field': ['coalesce', ['get', 'name:pl'], ['get', 'name']],
          'text-font': ['Noto Sans Medium'],
          'text-size': [
            'match',
            ['get', 'kind'],
            'city',
            15,
            'town',
            13,
            'village',
            11.5,
            10.5,
          ],
        },
        paint: {
          'text-color': '#0f172a',
          'text-halo-color': 'rgba(255, 255, 255, 0.94)',
          'text-halo-width': 2.1,
        },
      },
    ],
  };

  return style;
}

/**
 * Styl alpejski dla zaimportowanej paczki .mapack (IndexedDB).
 * Korzysta z identycznego wyglądu jak buildLocalPcStyle oraz czcionek z cache PWA.
 */
const OFFLINE_FONT_STACKS = [
  'Noto Sans Regular',
  'Noto Sans Medium',
  'Noto Sans Italic',
] as const;
const OFFLINE_FONT_RANGES = ['0-255', '256-511'] as const;

function isLocalDevOrLanHost(): boolean {
  const host = window.location.hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

function getOfflineGlyphsUrl(): string {
  if (isLocalDevOrLanHost()) {
    const baseHref = new URL(import.meta.env.BASE_URL || '/', window.location.origin).href.replace(
      /\/+$/,
      ''
    );
    return `${baseHref}/fonts/{fontstack}/{range}.pbf`;
  }
  return VECTOR_GLYPHS_URL;
}

/**
 * Pobiera podstawowe zakresy czcionek (w tym polskie znaki), aby Service Worker PWA
 * zapisał je w cache zanim użytkownik straci zasięg.
 */
export async function precacheOfflineFonts(): Promise<void> {
  if (typeof window === 'undefined' || !navigator.onLine) return;
  const template = getOfflineGlyphsUrl();
  const urls: string[] = [];

  for (const stack of OFFLINE_FONT_STACKS) {
    for (const range of OFFLINE_FONT_RANGES) {
      urls.push(
        template.replace('{fontstack}', encodeURIComponent(stack)).replace('{range}', range)
      );
    }
  }

  await Promise.allSettled(urls.map((url) => fetch(url, { mode: 'cors' })));
}

export function buildOfflinePackStyle(
  activePacks: OfflinePackMeta[]
): StyleSpecification {
  const base = structuredClone(buildLocalPcStyle('__offline__.pmtiles'));

  base.name = 'EuroMap Alpine Topo (Offline)';
  base.glyphs = getOfflineGlyphsUrl();

  const basemapPacks = activePacks.filter((pack) => Boolean(pack.manifest.layers.basemap));

  if (basemapPacks.length > 0) {
    const bounds = getCombinedBbox(basemapPacks) ?? undefined;
    const minzoom = Math.max(0, Math.min(...basemapPacks.map((p) => p.manifest.minZoom)));
    const maxzoom = Math.max(...basemapPacks.map((p) => p.manifest.maxZoom));
    const versionKey = basemapPacks
      .map((p) => p.id)
      .sort()
      .join(',');

    base.sources = {
      protomaps: {
        type: 'vector',
        tiles: [getOfflineMergedVectorTileUrl(versionKey)],
        minzoom,
        maxzoom,
        ...(bounds ? { bounds } : {}),
        attribution:
          basemapPacks.length > 1
            ? `© OpenStreetMap contributors (${basemapPacks.length} paczki .mapack)`
            : '© OpenStreetMap contributors (Offline .mapack)',
      },
    };
  } else {
    base.sources = {};
    base.layers = base.layers.filter((layer) => layer.id === 'background');
  }

  return base;
}

