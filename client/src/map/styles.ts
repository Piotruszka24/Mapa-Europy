import type { StyleSpecification } from 'maplibre-gl';
import { getServerBaseUrl } from '../services/serverApi';

// Szybki podkład wektorowy całej Europy (OpenFreeMap)
export const ONLINE_BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

// Oficjalna warstwa szlaków pieszych Europy (Waymarked Trails)
export const ONLINE_TRAILS_TILE_URL = 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png';

// Kafelki wysokościowe Terrarium DEM do cieniowania terenu (Hillshade)
export const ONLINE_DEM_TILE_URL =
  'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

// Ostra warstwa topograficzna Góry HD (Freemap Outdoor) dostępna po przybliżeniu >= z11
export const ONLINE_OUTDOOR_HD_TILE_URL = 'https://outdoor.tiles.freemap.sk/{z}/{x}/{y}';

// Próg przybliżenia odpowiadający widokowi z Mapy.com (Zakopane – Tatry Wysokie)
export const DETAIL_ZOOM_THRESHOLD = 11;

export const OVERLAY_IDS = {
  trailsSource: 'euromap-trails-source',
  trailsLayer: 'euromap-trails-layer',
  demSource: 'euromap-dem-source',
  hillshadeLayer: 'euromap-hillshade-layer',
  outdoorHdSource: 'euromap-outdoor-hd-source',
  outdoorHdLayer: 'euromap-outdoor-hd-layer',
} as const;

/**
 * Styl dla lokalnego pliku PMTiles z serwera PC (tryb offline PC).
 */
export function buildLocalPcStyle(basemapFilename: string): StyleSpecification {
  const baseUrl = getServerBaseUrl();
  const pmtilesUrl = `pmtiles://${baseUrl}/maps/${encodeURIComponent(basemapFilename)}`;

  return {
    version: 8,
    name: 'EuroMap Local PC Topo',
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
        paint: { 'background-color': '#eef2e6' },
      },
      {
        id: 'earth',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'earth',
        paint: { 'fill-color': '#f1f4ea' },
      },
      {
        id: 'landuse-forest',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'landuse',
        filter: [
          'in',
          ['get', 'pmap:kind'],
          ['literal', ['forest', 'wood', 'nature_reserve', 'park']],
        ],
        paint: { 'fill-color': '#cde2bd', 'fill-opacity': 0.75 },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'water',
        paint: { 'fill-color': '#93c5fd' },
      },
      {
        id: 'buildings',
        type: 'fill',
        source: 'protomaps',
        'source-layer': 'buildings',
        minzoom: 13,
        paint: { 'fill-color': '#d6d3d1', 'fill-opacity': 0.8 },
      },
      {
        id: 'roads-path',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['path', 'track', 'footway']]],
        paint: {
          'line-color': '#78716c',
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 14, 1.5],
          'line-dasharray': [2, 2],
        },
      },
      {
        id: 'roads-minor',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['minor_road', 'medium_road']]],
        paint: {
          'line-color': '#ffffff',
          'line-width': ['interpolate', ['linear'], ['zoom'], 9, 0.7, 14, 3],
        },
      },
      {
        id: 'roads-major',
        type: 'line',
        source: 'protomaps',
        'source-layer': 'roads',
        filter: ['in', ['get', 'pmap:kind'], ['literal', ['major_road', 'highway']]],
        paint: {
          'line-color': '#f59e0b',
          'line-width': ['interpolate', ['linear'], ['zoom'], 6, 0.8, 14, 4],
        },
      },
    ],
  };
}
