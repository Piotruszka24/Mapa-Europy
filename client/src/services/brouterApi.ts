import { getServerBaseUrl } from './serverApi';
import type {
  BreakdownItem,
  RouteData,
  RoutePoint3D,
  RouteSegmentMeta,
  RoutingProfile,
  Waypoint,
} from '../types/route';

interface BRouterGeoJSON {
  type: 'FeatureCollection';
  features: Array<{
    type: 'Feature';
    properties: {
      'track-length'?: string;
      'filtered ascend'?: string;
      'plain-ascend'?: string;
      'total-time'?: string;
      messages?: string[][];
    };
    geometry: {
      type: 'LineString';
      coordinates: number[][];
    };
  }>;
}

const SURFACE_LABELS: Record<string, string> = {
  asphalt: 'Asfalt',
  paved: 'Utwardzona',
  concrete: 'Beton / płyty',
  paving_stones: 'Kostka brukowa',
  cobblestone: 'Bruk',
  compacted: 'Szuter ubity',
  fine_gravel: 'Drobny żwir',
  gravel: 'Żwir / tłuczeń',
  pebblestone: 'Kamienie',
  unpaved: 'Nieutwardzona',
  dirt: 'Ziemia / gruntowa',
  earth: 'Gruntowa',
  ground: 'Ścieżka leśna',
  grass: 'Trawa',
  mud: 'Błoto',
  sand: 'Piasek',
  rock: 'Skała',
  scree: 'Piarg / osypisko',
  wood: 'Kładka drewniana',
  unknown: 'Brak danych',
};

const HIGHWAY_LABELS: Record<string, string> = {
  path: 'Ścieżka / szlak',
  footway: 'Chodnik / ścieżka piesza',
  track: 'Droga leśna / polna',
  steps: 'Schody',
  bridleway: 'Droga konna',
  cycleway: 'Droga rowerowa',
  unclassified: 'Droga lokalna',
  residential: 'Droga osiedlowa',
  service: 'Droga dojazdowa',
  living_street: 'Strefa zamieszkania',
  tertiary: 'Droga powiatowa',
  secondary: 'Droga wojewódzka',
  primary: 'Droga krajowa',
  pedestrian: 'Deptak',
  via_ferrata: 'Via ferrata',
  unknown: 'Inna droga',
};

function haversineMeters(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseWayTags(raw: string): Record<string, string> {
  const tags: Record<string, string> = {};
  if (!raw) return tags;

  for (const token of raw.trim().split(/\s+/)) {
    const eqIdx = token.indexOf('=');
    if (eqIdx > 0) {
      const key = token.slice(0, eqIdx);
      const val = token.slice(eqIdx + 1);
      tags[key] = val;
    }
  }
  return tags;
}

function inferSurface(tags: Record<string, string>): string {
  if (tags.surface) return tags.surface;
  if (tags.tracktype === 'grade1') return 'paved';
  if (tags.tracktype === 'grade2') return 'gravel';
  if (tags.tracktype === 'grade3' || tags.tracktype === 'grade4' || tags.tracktype === 'grade5') {
    return 'ground';
  }
  if (tags.highway === 'path') return 'ground';
  if (
    tags.highway === 'primary' ||
    tags.highway === 'secondary' ||
    tags.highway === 'tertiary' ||
    tags.highway === 'residential'
  ) {
    return 'asphalt';
  }
  return 'unknown';
}

function detectTrailTag(tags: Record<string, string>): string | null {
  for (const [k, v] of Object.entries(tags)) {
    if (k.startsWith('route_hiking') || k === 'hiking_route' || k === 'osmc:symbol') {
      return `${k}=${v}`;
    }
  }
  return null;
}

function buildBreakdown(
  segments: RouteSegmentMeta[],
  getKey: (seg: RouteSegmentMeta) => string,
  getLabel: (seg: RouteSegmentMeta) => string
): BreakdownItem[] {
  const totals = new Map<string, { label: string; distanceM: number }>();
  let sumM = 0;

  for (const seg of segments) {
    if (seg.distanceM <= 0) continue;
    const key = getKey(seg);
    const label = getLabel(seg);
    const current = totals.get(key);
    if (current) {
      current.distanceM += seg.distanceM;
    } else {
      totals.set(key, { label, distanceM: seg.distanceM });
    }
    sumM += seg.distanceM;
  }

  if (sumM === 0) return [];

  return Array.from(totals.entries())
    .map(([key, item]) => ({
      key,
      label: item.label,
      distanceM: Math.round(item.distanceM),
      percent: Number(((item.distanceM / sumM) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.distanceM - a.distanceM);
}

function parseBRouterResponse(data: BRouterGeoJSON, profile: RoutingProfile): RouteData {
  const feature = data.features?.[0];
  if (!feature || !feature.geometry?.coordinates?.length) {
    throw new Error('Silnik routingu zwrócił pustą geometrię trasy.');
  }

  const coords = feature.geometry.coordinates;
  const props = feature.properties ?? {};
  const messages = props.messages ?? [];

  const segments: RouteSegmentMeta[] = [];
  if (messages.length > 1) {
    const header = messages[0];
    const distIdx = header.indexOf('Distance');
    const eleIdx = header.indexOf('Elevation');
    const wayTagsIdx = header.indexOf('WayTags');

    let cumulativeSegDist = 0;

    for (let i = 1; i < messages.length; i++) {
      const row = messages[i];
      const distM = distIdx >= 0 ? Number.parseFloat(row[distIdx] ?? '0') || 0 : 0;
      const eleM = eleIdx >= 0 ? Number.parseFloat(row[eleIdx] ?? '0') || 0 : 0;
      const rawWayTags = wayTagsIdx >= 0 ? row[wayTagsIdx] ?? '' : '';

      const rawTags = parseWayTags(rawWayTags);
      const highway = rawTags.highway ?? 'unknown';
      const surface = inferSurface(rawTags);

      segments.push({
        index: segments.length,
        startDistanceM: cumulativeSegDist,
        endDistanceM: cumulativeSegDist + distM,
        distanceM: distM,
        elevationM: eleM,
        highway,
        highwayLabel: HIGHWAY_LABELS[highway] ?? highway,
        surface,
        surfaceLabel: SURFACE_LABELS[surface] ?? surface,
        tracktype: rawTags.tracktype ?? null,
        sacScale: rawTags.sac_scale ?? null,
        trailType: detectTrailTag(rawTags),
        rawTags,
      });

      cumulativeSegDist += distM;
    }
  }

  const rawDistances: number[] = [0];
  let totalGeoDist = 0;

  for (let i = 1; i < coords.length; i++) {
    const [prevLng, prevLat] = coords[i - 1];
    const [lng, lat] = coords[i];
    totalGeoDist += haversineMeters(prevLng, prevLat, lng, lat);
    rawDistances.push(totalGeoDist);
  }

  const totalSegDist = segments.length > 0 ? segments[segments.length - 1].endDistanceM : 0;
  const distScale = totalGeoDist > 0 && totalSegDist > 0 ? totalSegDist / totalGeoDist : 1;

  const points: RoutePoint3D[] = [];
  let segCursor = 0;
  let lastValidEle = coords.find((c) => typeof c[2] === 'number')?.[2] ?? 0;
  let minEleM = Number.POSITIVE_INFINITY;
  let maxEleM = Number.NEGATIVE_INFINITY;
  let plainDescend = 0;
  let plainAscend = 0;

  for (let i = 0; i < coords.length; i++) {
    const [lng, lat, rawEle] = coords[i];
    const ele = typeof rawEle === 'number' && !Number.isNaN(rawEle) ? rawEle : lastValidEle;
    lastValidEle = ele;

    if (ele < minEleM) minEleM = ele;
    if (ele > maxEleM) maxEleM = ele;

    if (i > 0) {
      const diff = ele - points[i - 1].ele;
      if (diff > 0) plainAscend += diff;
      else plainDescend += Math.abs(diff);
    }

    const scaledDist = rawDistances[i] * distScale;
    while (segCursor < segments.length - 1 && scaledDist > segments[segCursor].endDistanceM) {
      segCursor++;
    }

    const seg = segments[segCursor];

    points.push({
      lng,
      lat,
      ele,
      distanceM: rawDistances[i],
      segmentIndex: seg ? seg.index : -1,
      surface: seg?.surface ?? 'unknown',
      surfaceLabel: seg?.surfaceLabel ?? SURFACE_LABELS.unknown,
      highway: seg?.highway ?? 'unknown',
      highwayLabel: seg?.highwayLabel ?? HIGHWAY_LABELS.unknown,
      sacScale: seg?.sacScale ?? null,
    });
  }

  const distanceM = Number.parseFloat(props['track-length'] ?? '') || Math.round(totalGeoDist);
  const ascendM = Number.parseFloat(props['filtered ascend'] ?? '') || Math.round(plainAscend);
  const netElevationChange =
    points.length > 1 ? points[points.length - 1].ele - points[0].ele : 0;
  const descendM =
    Math.max(0, Math.round(ascendM - netElevationChange)) || Math.round(plainDescend);
  const brouterTimeSec = Number.parseFloat(props['total-time'] ?? '') || 0;

  return {
    profile,
    points,
    segments,
    geojson: {
      type: 'Feature',
      properties: {
        profile,
        distanceM,
      },
      geometry: {
        type: 'LineString',
        coordinates: points.map((p) => [p.lng, p.lat, p.ele]),
      },
    },
    summary: {
      distanceM: Math.round(distanceM),
      ascendM: Math.round(ascendM),
      descendM,
      brouterTimeSec: Math.round(brouterTimeSec),
      minEleM: Number.isFinite(minEleM) ? Math.round(minEleM) : 0,
      maxEleM: Number.isFinite(maxEleM) ? Math.round(maxEleM) : 0,
    },
    surfaceBreakdown: buildBreakdown(
      segments,
      (s) => s.surface,
      (s) => s.surfaceLabel
    ),
    wayTypeBreakdown: buildBreakdown(
      segments,
      (s) => s.highway,
      (s) => s.highwayLabel
    ),
  };
}

export async function calculateRoute(
  waypoints: Waypoint[],
  profile: RoutingProfile,
  signal?: AbortSignal
): Promise<RouteData> {
  if (waypoints.length < 2) {
    throw new Error('Dodaj co najmniej 2 punkty, aby wyznaczyć trasę.');
  }

  const lonlats = waypoints
    .map((wp) => `${wp.lng.toFixed(6)},${wp.lat.toFixed(6)}`)
    .join('|');

  const params = new URLSearchParams({
    lonlats,
    profile,
  });

  const serverBase = getServerBaseUrl();
  const res = await fetch(`${serverBase}/api/route?${params.toString()}`, { signal });

  if (!res.ok) {
    const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(
      errBody?.error ?? `Nie udało się wyznaczyć trasy (błąd serwera HTTP ${res.status}).`
    );
  }

  const json = (await res.json()) as BRouterGeoJSON;
  return parseBRouterResponse(json, profile);
}
