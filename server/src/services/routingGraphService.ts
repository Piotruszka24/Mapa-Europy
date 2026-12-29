import fsp from 'node:fs/promises';
import path from 'node:path';
import type { LocalDemService } from './demService.js';

export type Bbox = [number, number, number, number]; // [west, south, east, north]

export const OFFLINE_ROUTING_GRAPH_PATH = 'routing/graph.json';

// Maska bitowa identyczna jak w client/src/services/offlineRouting.ts
const EDGE_FLAG_WALK = 1 << 0;
const EDGE_FLAG_CAR = 1 << 1;
const EDGE_FLAG_ONEWAY = 1 << 2;
const EDGE_FLAG_TRAIL = 1 << 3;
const EDGE_CLASS_SHIFT = 4;

// Limit powierzchni dla Overpass API (ok. 150 x 150 km w stopniach kwadratowych)
const MAX_OVERPASS_AREA_DEG2 = 2.5;
const OVERPASS_TIMEOUT_MS = 45_000;
const DEM_BATCH_SIZE = 2000;

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export interface OfflineRoutingGraph {
  version: 1;
  nodes: number[]; // [lng, lat, ele, ...]
  edges: number[]; // [fromIdx, toIdx, distM, flags, ...]
}

export interface BuildRoutingGraphResult {
  graphJson: string | null;
  nodeCount: number;
  edgeCount: number;
  source: 'overpass' | 'trails-fallback' | 'none';
  warning: string | null;
}

interface OverpassNode {
  type: 'node';
  id: number;
  lat: number;
  lon: number;
}

interface OverpassWay {
  type: 'way';
  id: number;
  nodes: number[];
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements?: Array<OverpassNode | OverpassWay>;
}

function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const R = 6_371_000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function classifyWayFlags(tags: Record<string, string>): number | null {
  const hw = tags.highway ?? '';
  if (!hw) return null;

  const access = tags.access ?? '';
  const foot = tags.foot ?? '';
  const motor = tags.motor_vehicle ?? tags.vehicle ?? tags.motorcar ?? '';
  const isPrivate = access === 'private' || access === 'no';

  let walk = true;
  let car = false;
  let hwClass = 0;

  switch (hw) {
    case 'motorway':
    case 'motorway_link':
      walk = false;
      car = true;
      hwClass = 4;
      break;
    case 'trunk':
    case 'trunk_link':
    case 'primary':
    case 'primary_link':
      walk = foot !== 'no';
      car = true;
      hwClass = 4;
      break;
    case 'secondary':
    case 'secondary_link':
    case 'tertiary':
    case 'tertiary_link':
      walk = true;
      car = true;
      hwClass = 3;
      break;
    case 'unclassified':
    case 'residential':
    case 'living_street':
    case 'service':
      walk = true;
      car = !isPrivate;
      hwClass = 2;
      break;
    case 'track':
      walk = true;
      car = motor === 'yes' || motor === 'permissive';
      hwClass = 1;
      break;
    case 'path':
    case 'footway':
    case 'pedestrian':
    case 'bridleway':
    case 'cycleway':
      walk = true;
      car = false;
      hwClass = 0;
      break;
    case 'steps':
    case 'via_ferrata':
      walk = true;
      car = false;
      hwClass = 5;
      break;
    default:
      return null;
  }

  if (foot === 'no' || foot === 'private' || (isPrivate && foot !== 'yes' && foot !== 'permissive')) {
    walk = false;
  }
  if (motor === 'no' || motor === 'private' || motor === 'forestry' || motor === 'agricultural') {
    car = false;
  }
  if (!walk && !car) return null;

  let flags = hwClass << EDGE_CLASS_SHIFT;
  if (walk) flags |= EDGE_FLAG_WALK;
  if (car) flags |= EDGE_FLAG_CAR;

  const oneway = tags.oneway ?? '';
  if (oneway === 'yes' || oneway === '1' || oneway === 'true' || hw === 'motorway') {
    flags |= EDGE_FLAG_ONEWAY;
  }

  if (
    tags.sac_scale ||
    tags.trail_visibility ||
    tags['osmc:symbol'] ||
    tags.hiking === 'yes'
  ) {
    flags |= EDGE_FLAG_TRAIL;
  }

  return flags;
}

async function fetchOverpassWays(bbox: Bbox): Promise<OverpassResponse> {
  const [west, south, east, north] = bbox;
  const query = `[out:json][timeout:40];
(
  way["highway"~"^(motorway|motorway_link|trunk|trunk_link|primary|primary_link|secondary|secondary_link|tertiary|tertiary_link|unclassified|residential|living_street|service|pedestrian|track|path|footway|steps|cycleway|bridleway|via_ferrata)$"](${south},${west},${north},${east});
);
out body;
>;
out skel qt;`;

  let lastError: unknown = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), OVERPASS_TIMEOUT_MS);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          Accept: 'application/json',
          'User-Agent': 'EuroMap-Topo/0.3',
        },
        body: `data=${encodeURIComponent(query)}`,
      });

      if (!res.ok) {
        lastError = new Error(`Overpass (${endpoint}) zwrócił HTTP ${res.status}`);
        continue;
      }

      const data = (await res.json()) as OverpassResponse;
      if (Array.isArray(data.elements)) {
        return data;
      }
      lastError = new Error(`Overpass (${endpoint}) zwrócił pustą odpowiedź.`);
    } catch (err) {
      lastError = err;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  throw lastError ?? new Error('Wszystkie serwery Overpass API są niedostępne.');
}

async function populateElevations(
  nodesFlat: number[],
  demService: LocalDemService
): Promise<void> {
  if (!demService.hasDem()) return;
  const nodeCount = Math.floor(nodesFlat.length / 3);
  if (nodeCount === 0) return;

  for (let start = 0; start < nodeCount; start += DEM_BATCH_SIZE) {
    const end = Math.min(nodeCount, start + DEM_BATCH_SIZE);
    const coords: Array<[number, number]> = [];
    for (let i = start; i < end; i++) {
      coords.push([nodesFlat[i * 3], nodesFlat[i * 3 + 1]]);
    }

    try {
      const samples = await demService.sampleBatch(coords);
      for (let i = 0; i < coords.length; i++) {
        const ele = samples?.[i];
        if (typeof ele === 'number' && Number.isFinite(ele)) {
          nodesFlat[(start + i) * 3 + 2] = Math.round(ele);
        }
      }
    } catch {
      // Pomijamy błędy próbkowania DEM dla pojedynczej partii
    }
  }
}

function buildGraphFromOverpass(data: OverpassResponse): OfflineRoutingGraph {
  const osmNodes = new Map<number, { lon: number; lat: number }>();
  const ways: OverpassWay[] = [];

  for (const el of data.elements ?? []) {
    if (el.type === 'node') {
      osmNodes.set(el.id, { lon: el.lon, lat: el.lat });
    } else if (el.type === 'way' && Array.isArray(el.nodes) && el.nodes.length >= 2) {
      ways.push(el);
    }
  }

  const osmToLocal = new Map<number, number>();
  const nodes: number[] = [];
  const edges: number[] = [];

  const getOrCreateNode = (osmId: number): number | null => {
    const existing = osmToLocal.get(osmId);
    if (existing !== undefined) return existing;
    const raw = osmNodes.get(osmId);
    if (!raw) return null;
    const idx = Math.floor(nodes.length / 3);
    osmToLocal.set(osmId, idx);
    nodes.push(Number(raw.lon.toFixed(6)), Number(raw.lat.toFixed(6)), 0);
    return idx;
  };

  for (const way of ways) {
    const flags = classifyWayFlags(way.tags ?? {});
    if (flags === null) continue;

    const isReversedOneway = way.tags?.oneway === '-1';
    const effectiveFlags = isReversedOneway ? flags | EDGE_FLAG_ONEWAY : flags;

    for (let i = 0; i < way.nodes.length - 1; i++) {
      const aId = isReversedOneway ? way.nodes[i + 1] : way.nodes[i];
      const bId = isReversedOneway ? way.nodes[i] : way.nodes[i + 1];
      if (aId === bId) continue;

      const u = getOrCreateNode(aId);
      const v = getOrCreateNode(bId);
      if (u === null || v === null || u === v) continue;

      const distM = Math.max(
        1,
        Math.round(haversineMeters(nodes[u * 3], nodes[u * 3 + 1], nodes[v * 3], nodes[v * 3 + 1]))
      );
      edges.push(u, v, distM, effectiveFlags);
    }
  }

  return { version: 1, nodes, edges };
}

async function buildFallbackGraphFromTrails(
  dataDir: string,
  bbox: Bbox
): Promise<OfflineRoutingGraph | null> {
  const trailsPath = path.join(dataDir, 'topo-trails.geojson');
  let raw: string;
  try {
    raw = await fsp.readFile(trailsPath, 'utf-8');
  } catch {
    return null;
  }

  const parsed = JSON.parse(raw) as {
    features?: Array<{
      geometry?: { type?: string; coordinates?: unknown } | null;
    }>;
  };
  if (!Array.isArray(parsed.features)) return null;

  const [west, south, east, north] = bbox;
  const pad = 0.01;
  const inBbox = (lon: number, lat: number) =>
    lon >= west - pad && lon <= east + pad && lat >= south - pad && lat <= north + pad;

  const coordToIdx = new Map<string, number>();
  const nodes: number[] = [];
  const edges: number[] = [];
  const trailFlags = EDGE_FLAG_WALK | EDGE_FLAG_TRAIL;

  const getOrCreate = (lon: number, lat: number): number => {
    const key = `${Math.round(lon * 1e5)},${Math.round(lat * 1e5)}`;
    const existing = coordToIdx.get(key);
    if (existing !== undefined) return existing;
    const idx = Math.floor(nodes.length / 3);
    coordToIdx.set(key, idx);
    nodes.push(Number(lon.toFixed(6)), Number(lat.toFixed(6)), 0);
    return idx;
  };

  const addLine = (line: unknown) => {
    if (!Array.isArray(line) || line.length < 2) return;
    for (let i = 0; i < line.length - 1; i++) {
      const a = line[i];
      const b = line[i + 1];
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      const [lon1, lat1] = a as [number, number];
      const [lon2, lat2] = b as [number, number];
      if (!inBbox(lon1, lat1) && !inBbox(lon2, lat2)) continue;

      const u = getOrCreate(lon1, lat1);
      const v = getOrCreate(lon2, lat2);
      if (u === v) continue;
      const distM = Math.max(1, Math.round(haversineMeters(lon1, lat1, lon2, lat2)));
      edges.push(u, v, distM, trailFlags);
    }
  };

  for (const feature of parsed.features) {
    const geom = feature?.geometry;
    if (!geom) continue;
    if (geom.type === 'LineString') {
      addLine(geom.coordinates);
    } else if (geom.type === 'MultiLineString' && Array.isArray(geom.coordinates)) {
      for (const line of geom.coordinates) {
        addLine(line);
      }
    }
  }

  if (edges.length === 0) return null;
  return { version: 1, nodes, edges };
}

/**
 * Buduje graf routingu offline (routing/graph.json) dla paczki .mapack.
 * Najpierw próbuje pobrać pełną sieć dróg i ścieżek z Overpass API, a w razie awarii
 * lub zbyt dużego obszaru buduje zapasowy graf z lokalnego topo-trails.geojson.
 */
export async function buildOfflineRoutingGraph(
  bbox: Bbox,
  dataDir: string,
  demService: LocalDemService
): Promise<BuildRoutingGraphResult> {
  const areaDeg2 = Math.abs(bbox[2] - bbox[0]) * Math.abs(bbox[3] - bbox[1]);
  let warning: string | null = null;
  let graph: OfflineRoutingGraph | null = null;
  let source: BuildRoutingGraphResult['source'] = 'none';

  if (areaDeg2 <= MAX_OVERPASS_AREA_DEG2) {
    try {
      const overpassData = await fetchOverpassWays(bbox);
      const candidate = buildGraphFromOverpass(overpassData);
      if (candidate.edges.length > 0) {
        graph = candidate;
        source = 'overpass';
      } else {
        warning = 'Overpass API nie zwrócił dróg w tym obszarze — próba użycia samych szlaków.';
      }
    } catch {
      warning =
        'Nie udało się pobrać sieci dróg z Overpass API — użyto zapasowego grafu z samych szlaków pieszych.';
    }
  } else {
    warning =
      'Obszar jest zbyt duży dla pełnego grafu dróg z Overpass API — użyto zapasowego grafu z samych szlaków pieszych (dla pełnego routingu wytnij mniejszy region).';
  }

  if (!graph) {
    const fallback = await buildFallbackGraphFromTrails(dataDir, bbox);
    if (fallback) {
      graph = fallback;
      source = 'trails-fallback';
    } else {
      return {
        graphJson: null,
        nodeCount: 0,
        edgeCount: 0,
        source: 'none',
        warning: warning ?? 'Brak danych do wygenerowania grafu routingu offline.',
      };
    }
  }

  await populateElevations(graph.nodes, demService);

  return {
    graphJson: JSON.stringify(graph),
    nodeCount: Math.floor(graph.nodes.length / 3),
    edgeCount: Math.floor(graph.edges.length / 4),
    source,
    warning,
  };
}
