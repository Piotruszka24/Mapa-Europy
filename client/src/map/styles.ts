import type { StyleSpecification } from 'maplibre-gl';
import { getServerBaseUrl } from '../services/serverApi';
import type { ServerStatus } from '../types/map';

// Szybki podkład wektorowy całej Europy (OpenFreeMap)
export const ONLINE_BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

// Oficjalna warstwa szlaków pieszych Europy (Waymarked Trails)
export const ONLINE_TRAILS_TILE_URL = 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png';

// Kafelki wysokościowe Terrarium DEM
export const ONLINE_DEM_TILE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

// Ostra warstwa topograficzna Góry HD (Freemap Outdoor) dostępna po przybliżeniu >= z11
export const ONLINE_OUTDOOR_HD_TILE_URL = 'https://outdoor.tiles.freemap.sk/{z}/{x}/{y}';

// Czcionki wektorowe (kompatybilne z Protomaps i maplibre-contour)
export const VECTOR_GLYPHS_URL =
  'https://protomaps.github.io/basemaps-assets/fonts/{fontstack}/{range}.pbf';

// Próg przybliżenia dla przełącznika Wektor / Góry HD
export const DETAIL_ZOOM_THRESHOLD = 11;

export const OVERLAY_IDS = {
  trailsSource: 'euromap-trails-source',
  trailsLayer: 'euromap-trails-layer',
  demSource: 'euromap-dem-source',
  hillshadeLayer: 'euromap-hillshade-layer',
  contourSource: 'euromap-contour-source',
  contourLineLayer: 'euromap-contour-lines',
  contourLabelLayer: 'euromap-contour-labels',
  topoPoisSource: 'euromap-topo-pois-source',
  topoWaterLabelLayer: 'euromap-topo-water-labels',
  topoPassLayer: 'euromap-topo-passes',
  topoViewpointLayer: 'euromap-topo-viewpoints',
  topoPeakLayer: 'euromap-topo-peaks',
  topoHutLayer: 'euromap-topo-huts',
  outdoorHdSource: 'euromap-outdoor-hd-source',
  outdoorHdLayer: 'euromap-outdoor-hd-layer',
} as const;

export function getActiveDemConfig(serverStatus: ServerStatus | null): {
  tileUrl: string;
  maxzoom: number;
} {
  if (serverStatus?.hasLocalDem) {
    const baseUrl = getServerBaseUrl();
    return {
      tileUrl: `${baseUrl}/tiles/dem/{z}/{x}/{y}.png`,
      maxzoom: Math.min(serverStatus.demInfo?.maxZoom ?? 13, 14),
    };
  }
  return {
    tileUrl: ONLINE_DEM_TILE_URL,
    maxzoom: 12,
  };
}

/**
 * Górski styl wektorowy dla lokalnych plików Protomaps PMTiles.
 */
export function buildLocalPcStyle(basemapFilename: string): StyleSpecification {
  const baseUrl = getServerBaseUrl();
  const pmtilesUrl = `pmtiles://${baseUrl}/maps/${encodeURIComponent(basemapFilename)}`;

  return {
    version: 8,
    name: 'EuroMap Alpine Topo (Local PC)',
    glyphs: VECTOR_GLYPHS_URL,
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
        paint: { 'background-color': '#f3f2ea' },
      },
      {
        id: 'earth',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'earth',
        paint: { 'fill-color': '#f4f3ec' },
      },
      {
        id: 'landcover-forest',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['forest', 'wood']]],
        paint: { 'fill-color': '#cde3b7', 'fill-opacity': 0.88 },
      },
      {
        id: 'landcover-scrub-grass',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['scrub', 'grassland', 'grass', 'meadow']]],
        paint: { 'fill-color': '#e1edd0', 'fill-opacity': 0.72 },
      },
      {
        id: 'landcover-rock',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['barren', 'rock', 'bare_rock', 'scree']]],
        paint: { 'fill-color': '#dad7cf', 'fill-opacity': 0.85 },
      },
      {
        id: 'landcover-glacier',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'kind'], ['literal', ['glacier', 'snow', 'ice']]],
        paint: { 'fill-color': '#dff2fb', 'fill-opacity': 0.92 },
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
        paint: { 'fill-color': '#c7dfb1', 'fill-opacity': 0.55 },
      },
      {
        id: 'landuse-urban',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landuse',
        filter: ['in', ['get', 'kind'], ['literal', ['residential', 'commercial', 'industrial']]],
        paint: { 'fill-color': '#e7e2d7', 'fill-opacity': 0.7 },
      },
      // Jeziora i stawy górskie (WYŁĄCZNIE poligony – nie zalewa potoków!)
      {
        id: 'water-fill',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'water',
        filter: ['==', ['geometry-type'], 'Polygon'],
        paint: { 'fill-color': '#9bd0f5' },
      },
      // Potoki, strumienie i rzeki (w Protomaps v4 linie cieków są w warstwie water)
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
          'line-color': '#5ca7db',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.7, 14, 1.8],
        },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'buildings',
        minzoom: 13,
        paint: { 'fill-color': '#c8c3b8', 'fill-outline-color': '#9c9689' },
      },
      // Ścieżki i szlaki piesze
      {
        id: 'roads-path-casing',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        minzoom: 11,
        filter: ['in', ['get', 'kind'], ['literal', ['path', 'footway', 'steps']]],
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.8, 15, 3.6],
          'line-opacity': 0.65,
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
          'line-color': '#44403c',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 1.0, 15, 2.2],
          'line-dasharray': [2.5, 2],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.9, 15, 2.6],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.4, 15, 5.5],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.8, 15, 4],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.5, 14, 6.5],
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
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.9, 14, 4.8],
        },
      },
      {
        id: 'boundary-country',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'boundaries',
        filter: ['<=', ['get', 'kind_detail'], 2],
        paint: {
          'line-color': '#6b21a8',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 1.0, 13, 2.2],
          'line-dasharray': [5, 3],
          'line-opacity': 0.75,
        },
      },
      // Miejscowości i miasta (szczyty, przełęcze, schroniska i stawy nakłada MapView z /api/pois)
      {
        id: 'labels-places',
        type: 'symbol',
        source: 'protomaps',
        'source-layer': 'places',
        layout: {
          'text-field': ['coalesce', ['get', 'name:pl'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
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
          'text-halo-color': 'rgba(255, 255, 255, 0.92)',
          'text-halo-width': 2,
        },
      },
    ],
  };
}
