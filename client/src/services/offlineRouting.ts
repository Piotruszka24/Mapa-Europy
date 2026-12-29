import { getOfflinePackBlob, type OfflinePackMeta } from './offlinePackStore';
import type {
  RouteData,
  RoutePoint3D,
  RoutingProfile,
  Waypoint,
} from '../types/route';

export const OFFLINE_ROUTING_GRAPH_PATH = 'routing/graph.json';

// Maska bitowa pola flags w krawędziach grafu
export const EDGE_FLAG_WALK = 1 << 0;
export const EDGE_FLAG_CAR = 1 << 1;
export const EDGE_FLAG_ONEWAY = 1 << 2;
export const EDGE_FLAG_TRAIL = 1 << 3;
// Bity 4..7: klasa drogi (0=path, 1=track, 2=minor/residential, 3=secondary/tertiary, 4=primary/highway, 5=steps/ferrata)
export const EDGE_CLASS_SHIFT = 4;

export interface OfflineRoutingGraph {
  version: 1;
  nodes: number[]; // [lng, lat, ele, ...]
  edges: number[]; // [fromIdx, toIdx, distM, flags, ...]
}

interface MergedGraph {
  nodeCount: number;
  lng: Float64Array;
  lat: Float64Array;
  ele: Float32Array;
  adj: Array<Array<{ to: number; distM: number; flags: number; reverse: boolean }>>;
}

interface HeapItem {
  node: number;
  f: number;
}

class MinHeap {
  private readonly items: HeapItem[] = [];

  get size(): number {
    return this.items.length;
  }

  push(item: HeapItem): void {
    this.items.push(item);
    let idx = this.items.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      if (this.items[parent].f <= this.items[idx].f) break;
      const tmp = this.items[parent];
      this.items[parent] = this.items[idx];
      this.items[idx] = tmp;
      idx = parent;
    }
  }

  pop(): HeapItem | undefined {
    const n = this.items.length;
    if (n === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop()!;
    if (n > 1) {
      this.items[0] = last;
      let idx = 0;
      const len = n - 1;
      while (true) {
        const left = (idx << 1) + 1;
        const right = left + 1;
        let smallest = idx;
        if (left < len && this.items[left].f < this.items[smallest].f) smallest = left;
        if (right < len && this.items[right].f < this.items[smallest].f) smallest = right;
        if (smallest === idx) break;
        const tmp = this.items[smallest];
        this.items[smallest] = this.items[idx];
        this.items[idx] = tmp;
        idx = smallest;
      }
    }
    return top;
  }
}

const rawGraphCache = new Map<string, OfflineRoutingGraph | null>();
let mergedGraphCache: { key: string; graph: MergedGraph | null } | null = null;

const MAX_SNAP_DISTANCE_M = 2500;
const CAR_MAX_SPEED_MS = 27.8; // ~100 km/h (dla heurystyki A*)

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

function getHighwayClass(flags: number): number {
  return (flags >>> EDGE_CLASS_SHIFT) & 0x0f;
}

function getEdgeMeta(hwClass: number): { highway: string; highwayLabel: string; surfaceLabel: string } {
  switch (hwClass) {
    case 0:
      return { highway: 'path', highwayLabel: 'Ścieżka / szlak', surfaceLabel: 'Ścieżka leśna' };
    case 1:
      return { highway: 'track', highwayLabel: 'Droga leśna / polna', surfaceLabel: 'Gruntowa / szuter' };
    case 2:
      return { highway: 'unclassified', highwayLabel: 'Droga lokalna', surfaceLabel: 'Utwardzona' };
    case 3:
      return { highway: 'secondary', highwayLabel: 'Droga główna', surfaceLabel: 'Asfalt' };
    case 4:
      return { highway: 'primary', highwayLabel: 'Droga krajowa / autostrada', surfaceLabel: 'Asfalt' };
    case 5:
      return { highway: 'steps', highwayLabel: 'Schody / ubezpieczenia', surfaceLabel: 'Skała / schody' };
    default:
      return { highway: 'unknown', highwayLabel: 'Droga', surfaceLabel: 'Brak danych' };
  }
}

function getCarSpeedMs(hwClass: number): number {
  switch (hwClass) {
    case 4:
      return 25.0; // 90 km/h
    case 3:
      return 19.4; // 70 km/h
    case 2:
      return 11.1; // 40 km/h
    case 1:
      return 5.5; // 20 km/h
    default:
      return 4.0;
  }
}

function getEdgeCost(distM: number, flags: number, reverse: boolean, profile: RoutingProfile): number | null {
  const hwClass = getHighwayClass(flags);
  if (profile === 'car') {
    if ((flags & EDGE_FLAG_CAR) === 0) return null;
    if (reverse && (flags & EDGE_FLAG_ONEWAY) !== 0) return null;
    return distM / getCarSpeedMs(hwClass);
  }

  if ((flags & EDGE_FLAG_WALK) === 0) return null;
  let factor = 1.0;
  if ((flags & EDGE_FLAG_TRAIL) !== 0) factor = 0.85;
  else if (hwClass === 4) factor = 2.0;
  else if (hwClass === 5) factor = 1.25;
  return distM * factor;
}

export function clearOfflineRoutingCache(): void {
  rawGraphCache.clear();
  mergedGraphCache = null;
}

async function loadPackGraph(packId: string): Promise<OfflineRoutingGraph | null> {
  if (rawGraphCache.has(packId)) {
    return rawGraphCache.get(packId) ?? null;
  }

  try {
    const blob = await getOfflinePackBlob(packId, OFFLINE_ROUTING_GRAPH_PATH);
    if (!blob) {
      rawGraphCache.set(packId, null);
      return null;
    }
    const text = await blob.text();
    const parsed = JSON.parse(text) as Partial<OfflineRoutingGraph>;
    if (
      parsed?.version !== 1 ||
      !Array.isArray(parsed.nodes) ||
      !Array.isArray(parsed.edges) ||
      parsed.nodes.length < 3
    ) {
      rawGraphCache.set(packId, null);
      return null;
    }
    const graph = parsed as OfflineRoutingGraph;
    rawGraphCache.set(packId, graph);
    return graph;
  } catch {
    rawGraphCache.set(packId, null);
    return null;
  }
}

async function getMergedGraph(activePacks: OfflinePackMeta[]): Promise<MergedGraph | null> {
  if (activePacks.length === 0) return null;
  const key = activePacks
    .map((p) => p.id)
    .sort()
    .join(',');

  if (mergedGraphCache?.key === key) {
    return mergedGraphCache.graph;
  }

  const graphs = await Promise.all(activePacks.map((p) => loadPackGraph(p.id)));
  const validGraphs = graphs.filter((g): g is OfflineRoutingGraph => g !== null);

  if (validGraphs.length === 0) {
    mergedGraphCache = { key, graph: null };
    return null;
  }

  const coordToIdx = new Map<string, number>();
  const lngList: number[] = [];
  const latList: number[] = [];
  const eleList: number[] = [];
  const adj: MergedGraph['adj'] = [];

  for (const g of validGraphs) {
    const localCount = Math.floor(g.nodes.length / 3);
    const localToGlobal = new Int32Array(localCount);

    for (let i = 0; i < localCount; i++) {
      const lng = g.nodes[i * 3];
      const lat = g.nodes[i * 3 + 1];
      const ele = g.nodes[i * 3 + 2] ?? 0;
      const coordKey = `${Math.round(lng * 1e5)},${Math.round(lat * 1e5)}`;

      let globalIdx = coordToIdx.get(coordKey);
      if (globalIdx === undefined) {
        globalIdx = lngList.length;
        coordToIdx.set(coordKey, globalIdx);
        lngList.push(lng);
        latList.push(lat);
        eleList.push(ele);
        adj.push([]);
      } else if (eleList[globalIdx] === 0 && ele !== 0) {
        eleList[globalIdx] = ele;
      }
      localToGlobal[i] = globalIdx;
    }

    const edgeCount = Math.floor(g.edges.length / 4);
    for (let i = 0; i < edgeCount; i++) {
      const u = localToGlobal[g.edges[i * 4]];
      const v = localToGlobal[g.edges[i * 4 + 1]];
      const distM = g.edges[i * 4 + 2];
      const flags = g.edges[i * 4 + 3];
      if (u === v || u === undefined || v === undefined || distM <= 0) continue;

      adj[u].push({ to: v, distM, flags, reverse: false });
      adj[v].push({ to: u, distM, flags, reverse: true });
    }
  }

  const merged: MergedGraph = {
    nodeCount: lngList.length,
    lng: Float64Array.from(lngList),
    lat: Float64Array.from(latList),
    ele: Float32Array.from(eleList),
    adj,
  };

  mergedGraphCache = { key, graph: merged };
  return merged;
}

function findNearestNode(
  graph: MergedGraph,
  targetLng: number,
  targetLat: number,
  profile: RoutingProfile
): number | null {
  const cosLat = Math.cos((targetLat * Math.PI) / 180);
  let bestIdx = -1;
  let bestDistSq = Number.POSITIVE_INFINITY;

  for (let i = 0; i < graph.nodeCount; i++) {
    const edges = graph.adj[i];
    if (edges.length === 0) continue;

    let usable = false;
    for (let e = 0; e < edges.length; e++) {
      const edge = edges[e];
      if (profile === 'car') {
        if ((edge.flags & EDGE_FLAG_CAR) !== 0) {
          usable = true;
          break;
        }
      } else if ((edge.flags & EDGE_FLAG_WALK) !== 0) {
        usable = true;
        break;
      }
    }
    if (!usable) continue;

    const dx = (graph.lng[i] - targetLng) * cosLat;
    const dy = graph.lat[i] - targetLat;
    const dSq = dx * dx + dy * dy;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return null;
  const distM = haversineMeters(targetLng, targetLat, graph.lng[bestIdx], graph.lat[bestIdx]);
  return distM <= MAX_SNAP_DISTANCE_M ? bestIdx : null;
}

function runAStar(
  graph: MergedGraph,
  start: number,
  goal: number,
  profile: RoutingProfile
): Array<{ node: number; flags: number }> | null {
  if (start === goal) return [{ node: start, flags: 0 }];

  const gScore = new Float64Array(graph.nodeCount);
  gScore.fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(graph.nodeCount);
  cameFrom.fill(-1);
  const cameFlags = new Uint16Array(graph.nodeCount);
  const closed = new Uint8Array(graph.nodeCount);

  const goalLng = graph.lng[goal];
  const goalLat = graph.lat[goal];

  const heuristic = (idx: number): number => {
    const d = haversineMeters(graph.lng[idx], graph.lat[idx], goalLng, goalLat);
    return profile === 'car' ? d / CAR_MAX_SPEED_MS : d * 0.85;
  };

  gScore[start] = 0;
  const open = new MinHeap();
  open.push({ node: start, f: heuristic(start) });

  while (open.size > 0) {
    const current = open.pop()!;
    const u = current.node;
    if (closed[u]) continue;
    if (u === goal) {
      const path: Array<{ node: number; flags: number }> = [];
      let cur = goal;
      while (cur !== -1) {
        path.push({ node: cur, flags: cameFlags[cur] });
        cur = cameFrom[cur];
      }
      path.reverse();
      return path;
    }
    closed[u] = 1;

    const edges = graph.adj[u];
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      if (closed[edge.to]) continue;
      const cost = getEdgeCost(edge.distM, edge.flags, edge.reverse, profile);
      if (cost === null) continue;

      const tentativeG = gScore[u] + cost;
      if (tentativeG < gScore[edge.to]) {
        cameFrom[edge.to] = u;
        cameFlags[edge.to] = edge.flags;
        gScore[edge.to] = tentativeG;
        open.push({ node: edge.to, f: tentativeG + heuristic(edge.to) });
      }
    }
  }

  return null;
}

/**
 * Wyznacza trasę offline w oparciu o grafy routing/graph.json z aktywnych paczek .mapack.
 * Zwraca null, jeśli żadna paczka nie ma grafu lub nie udało się połączyć punktów.
 */
export async function calculateOfflineGraphRoute(
  waypoints: Waypoint[],
  profile: RoutingProfile,
  activePacks: OfflinePackMeta[]
): Promise<RouteData | null> {
  if (waypoints.length < 2 || activePacks.length === 0) return null;

  const graph = await getMergedGraph(activePacks);
  if (!graph || graph.nodeCount < 2) return null;

  const snappedNodes: number[] = [];
  for (const wp of waypoints) {
    const node = findNearestNode(graph, wp.lng, wp.lat, profile);
    if (node === null) return null;
    snappedNodes.push(node);
  }

  const fullPath: Array<{ node: number; flags: number }> = [];
  for (let i = 0; i < snappedNodes.length - 1; i++) {
    const leg = runAStar(graph, snappedNodes[i], snappedNodes[i + 1], profile);
    if (!leg || leg.length === 0) return null;
    for (let j = 0; j < leg.length; j++) {
      if (fullPath.length > 0 && j === 0) continue;
      fullPath.push(leg[j]);
    }
  }

  if (fullPath.length < 2) return null;

  const points: RoutePoint3D[] = [];
  let totalDist = 0;
  let totalTimeSec = 0;
  let ascendM = 0;
  let descendM = 0;
  let minEleM = Number.POSITIVE_INFINITY;
  let maxEleM = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < fullPath.length; i++) {
    const { node, flags } = fullPath[i];
    const lng = graph.lng[node];
    const lat = graph.lat[node];
    const ele = graph.ele[node];

    if (ele < minEleM) minEleM = ele;
    if (ele > maxEleM) maxEleM = ele;

    const hwClass = getHighwayClass(flags);
    const meta = getEdgeMeta(hwClass);

    if (i > 0) {
      const prev = points[i - 1];
      const segDist = haversineMeters(prev.lng, prev.lat, lng, lat);
      totalDist += segDist;
      const diffEle = ele - prev.ele;
      if (diffEle > 0) ascendM += diffEle;
      else descendM += Math.abs(diffEle);

      if (profile === 'car') {
        totalTimeSec += segDist / getCarSpeedMs(hwClass);
      } else {
        totalTimeSec += segDist / 1.25; // ok. 4.5 km/h (routeAnalysis przeliczy Toblerem)
      }
    }

    points.push({
      lng,
      lat,
      ele,
      distanceM: totalDist,
      segmentIndex: -1,
      surface: 'unknown',
      surfaceLabel: meta.surfaceLabel,
      highway: meta.highway,
      highwayLabel: meta.highwayLabel,
      sacScale: null,
    });
  }

  return {
    profile,
    isFallback: false,
    routingEngine: 'offline-graph',
    points,
    segments: [],
    geojson: {
      type: 'Feature',
      properties: {
        profile,
        distanceM: Math.round(totalDist),
        'total-time': Math.round(totalTimeSec),
        'routing-engine': 'offline-graph',
      },
      geometry: {
        type: 'LineString',
        coordinates: points.map((p) => [p.lng, p.lat, p.ele]),
      },
    },
    summary: {
      distanceM: Math.round(totalDist),
      ascendM: Math.round(ascendM),
      descendM: Math.round(descendM),
      brouterTimeSec: Math.round(totalTimeSec),
      minEleM: Number.isFinite(minEleM) ? Math.round(minEleM) : 0,
      maxEleM: Number.isFinite(maxEleM) ? Math.round(maxEleM) : 0,
    },
    surfaceBreakdown: [],
    wayTypeBreakdown: [],
  };
}
