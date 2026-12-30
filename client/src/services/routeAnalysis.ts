import type { RouteData } from '../types/route';
import type {
  AnalyzedRoutePoint,
  RouteAnalysis,
  SlopeBucketDefinition,
  SlopeBucketId,
  SlopeBucketStat,
  SlopeDirection,
  SteepestPointInfo,
  SurfaceStat,
} from '../types/analysis';

const EARTH_RADIUS_M = 6_371_000;
const ASCENT_HYSTERESIS_M = 2.0;
const MAX_CLAMPED_GRADE = 65;

export const SLOPE_BUCKET_DEFS: readonly SlopeBucketDefinition[] = [
  {
    id: '0-5',
    label: '0–5%',
    minAbs: 0,
    maxAbs: 5,
    uphillColor: '#22c55e',
    downhillColor: '#14b8a6',
  },
  {
    id: '5-10',
    label: '5–10%',
    minAbs: 5,
    maxAbs: 10,
    uphillColor: '#eab308',
    downhillColor: '#38bdf8',
  },
  {
    id: '10-15',
    label: '10–15%',
    minAbs: 10,
    maxAbs: 15,
    uphillColor: '#f97316',
    downhillColor: '#2563eb',
  },
  {
    id: '15-20',
    label: '15–20%',
    minAbs: 15,
    maxAbs: 20,
    uphillColor: '#ef4444',
    downhillColor: '#6366f1',
  },
  {
    id: '20+',
    label: '>20%',
    minAbs: 20,
    maxAbs: Number.POSITIVE_INFINITY,
    uphillColor: '#881337',
    downhillColor: '#6b21a8',
  },
] as const;

function haversineDistanceM(lng1: number, lat1: number, lng2: number, lat2: number): number {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLng = (lng2 - lng1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getSlopeBucketId(absGradePercent: number): SlopeBucketId {
  if (absGradePercent < 5) return '0-5';
  if (absGradePercent < 10) return '5-10';
  if (absGradePercent < 15) return '10-15';
  if (absGradePercent < 20) return '15-20';
  return '20+';
}

export function getSlopeColor(gradePercent: number): {
  bucketId: SlopeBucketId;
  direction: SlopeDirection;
  color: string;
} {
  const direction: SlopeDirection = gradePercent >= 0 ? 'uphill' : 'downhill';
  const bucketId = getSlopeBucketId(Math.abs(gradePercent));
  const def = SLOPE_BUCKET_DEFS.find((b) => b.id === bucketId) ?? SLOPE_BUCKET_DEFS[0];
  return {
    bucketId,
    direction,
    color: direction === 'uphill' ? def.uphillColor : def.downhillColor,
  };
}

/**
 * Wygładzanie wysokości ruchomym oknem Gaussa opartym na dystansie (O(N)).
 * Eliminuje szumy DEM bez spłaszczania realnych szczytów i przełęczy oraz zachowuje wysokości startu i mety.
 */
function smoothElevationsByDistance(
  cumDist: number[],
  rawEle: number[],
  sigmaM: number,
  radiusM: number
): number[] {
  const n = rawEle.length;
  if (n <= 2) return [...rawEle];

  const smoothed = new Array<number>(n);
  const twoSigmaSq = 2 * sigmaM * sigmaM;
  let left = 0;
  let right = 0;

  for (let i = 0; i < n; i++) {
    if (i === 0 || i === n - 1) {
      smoothed[i] = rawEle[i];
      continue;
    }

    const dCenter = cumDist[i];
    while (left < i && dCenter - cumDist[left] > radiusM) {
      left++;
    }
    while (right + 1 < n && cumDist[right + 1] - dCenter <= radiusM) {
      right++;
    }

    let weightedSum = 0;
    let weightTotal = 0;

    for (let j = left; j <= right; j++) {
      const distDiff = cumDist[j] - dCenter;
      const w = Math.exp(-(distDiff * distDiff) / twoSigmaSq);
      weightedSum += rawEle[j] * w;
      weightTotal += w;
    }

    smoothed[i] = weightTotal > 0 ? weightedSum / weightTotal : rawEle[i];
  }

  return smoothed;
}

/**
 * Interpolacja liniowa wygładzonej wysokości w dowolnym punkcie dystansu wzdłuż trasy.
 */
function sampleElevationAtDistance(cumDist: number[], ele: number[], targetDist: number): number {
  const n = cumDist.length;
  if (targetDist <= cumDist[0]) return ele[0];
  if (targetDist >= cumDist[n - 1]) return ele[n - 1];

  let lo = 0;
  let hi = n - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (cumDist[mid] <= targetDist) lo = mid;
    else hi = mid;
  }

  const d0 = cumDist[lo];
  const d1 = cumDist[hi];
  const span = d1 - d0;
  if (span <= 1e-6) return ele[lo];
  const t = (targetDist - d0) / span;
  return ele[lo] + (ele[hi] - ele[lo]) * t;
}

/**
 * Norma alpejska DIN 33466 (w sekundach):
 * 4 km/h w poziomie, 300 m/h w górę, 500 m/h w dół; większy czas + połowa mniejszego.
 */
function computeDin33466Sec(distM: number, ascendM: number, descendM: number): number {
  const horizHours = Math.max(0, distM) / 4000;
  const vertHours = Math.max(0, ascendM) / 300 + Math.max(0, descendM) / 500;
  const major = Math.max(horizHours, vertHours);
  const minor = Math.min(horizHours, vertHours);
  return (major + 0.5 * minor) * 3600;
}

/**
 * Mnożnik czasu marszu dla trudniejszych szlaków w skali SAC.
 */
/**function getSacTimeFactor(sacScale: string | null): number {
  switch (sacScale) {
    case 'mountain_hiking':
      return 1.06;
    case 'demanding_mountain_hiking':
      return 1.18;
    case 'alpine_hiking':
    case 'demanding_alpine_hiking':
    case 'difficult_alpine_hiking':
      return 1.35;
    default:
      return 1.0;
  }
}*/

function getSacTimeFactor(_sacScale: string | null): number {
  return 1.0;
}

function extractRouteMetadata(route: RouteData): {
  valhallaTimeSec: number | null;
  elevationSource: string | null;
  routingEngine: string | null;
} {
  const rawGeo = route.geojson as
    | GeoJSON.Feature<GeoJSON.LineString>
    | GeoJSON.FeatureCollection
    | undefined;
  const props = (
    rawGeo?.type === 'FeatureCollection' ? rawGeo.features?.[0]?.properties : rawGeo?.properties
  ) as Record<string, unknown> | undefined;
  const rawTime = props?.['total-time'];
  const parsedTime =
    typeof rawTime === 'string' || typeof rawTime === 'number' ? Number(rawTime) : NaN;

  return {
    valhallaTimeSec: Number.isFinite(parsedTime) && parsedTime > 0 ? parsedTime : null,
    elevationSource:
      typeof props?.['elevation-source'] === 'string' ? props['elevation-source'] : null,
    routingEngine: typeof props?.['routing-engine'] === 'string' ? props['routing-engine'] : null,
  };
}

function buildEmptyBuckets(direction: SlopeDirection): SlopeBucketStat[] {
  return SLOPE_BUCKET_DEFS.map((def) => ({
    id: def.id,
    label: def.label,
    direction,
    color: direction === 'uphill' ? def.uphillColor : def.downhillColor,
    distanceM: 0,
    percentOfTotal: 0,
    percentOfDirection: 0,
  }));
}

/**
 * Główny silnik analizy trasy – działa w 100% lokalnie w przeglądarce.
 */
export function analyzeRoute(route: RouteData, paceMultiplier = 1.0): RouteAnalysis {
  const meta = extractRouteMetadata(route);
  const srcPoints = route.points ?? [];

  if (srcPoints.length < 2) {
    return {
      profile: route.profile,
      totalDistanceM: 0,
      totalAscendM: 0,
      totalDescendM: 0,
      minEleM: srcPoints[0]?.ele ?? 0,
      maxEleM: srcPoints[0]?.ele ?? 0,
      durationSec: meta.valhallaTimeSec ?? 0,
      durationSource: route.profile === 'car' ? 'valhalla' : 'din',
      elevationSource: meta.elevationSource,
      routingEngine: meta.routingEngine,
      avgUphillGrade: 0,
      avgDownhillGrade: 0,
      steepestUphill: null,
      steepestDownhill: null,
      uphillDistanceM: 0,
      downhillDistanceM: 0,
      uphillBuckets: buildEmptyBuckets('uphill'),
      downhillBuckets: buildEmptyBuckets('downhill'),
      surfaceBreakdown: [],
      points: [],
      coloredGeojson: { type: 'FeatureCollection', features: [] },
    };
  }

  const n = srcPoints.length;
  const segDist = new Array<number>(n).fill(0);
  const cumDist = new Array<number>(n).fill(0);
  const rawEle = new Array<number>(n).fill(0);

  let lastValidEle = Number.isFinite(srcPoints[0].ele) ? srcPoints[0].ele : 0;
  rawEle[0] = lastValidEle;

  for (let i = 1; i < n; i++) {
    const prev = srcPoints[i - 1];
    const curr = srcPoints[i];
    const d = haversineDistanceM(prev.lng, prev.lat, curr.lng, curr.lat);
    segDist[i] = d;
    cumDist[i] = cumDist[i - 1] + d;

    if (Number.isFinite(curr.ele)) {
      lastValidEle = curr.ele;
    }
    rawEle[i] = lastValidEle;
  }

  const totalDistanceM = cumDist[n - 1];

  const isCar = route.profile === 'car';
  const smoothSigmaM = isCar ? 28 : 16;
  const smoothRadiusM = isCar ? 60 : 36;
  const gradeHalfSpanM = isCar ? 35 : 20;

  const smoothedEle = smoothElevationsByDistance(cumDist, rawEle, smoothSigmaM, smoothRadiusM);

  // Min / max oraz skumulowane podejścia i zejścia z histerezą 2 m (dla tooltipu "pozostałe podejście")
  const cumAscend = new Array<number>(n).fill(0);
  const cumDescend = new Array<number>(n).fill(0);

  let minEleM = smoothedEle[0];
  let maxEleM = smoothedEle[0];
  let totalAscendM = 0;
  let totalDescendM = 0;
  let refEle = smoothedEle[0];

  for (let i = 1; i < n; i++) {
    const e = smoothedEle[i];
    if (e < minEleM) minEleM = e;
    if (e > maxEleM) maxEleM = e;

    const diff = e - refEle;
    if (diff >= ASCENT_HYSTERESIS_M) {
      totalAscendM += diff;
      refEle = e;
    } else if (diff <= -ASCENT_HYSTERESIS_M) {
      totalDescendM += -diff;
      refEle = e;
    }
    cumAscend[i] = totalAscendM;
    cumDescend[i] = totalDescendM;
  }
  const tailDiff = smoothedEle[n - 1] - refEle;
  if (tailDiff > 0) {
    totalAscendM += tailDiff;
    cumAscend[n - 1] = totalAscendM;
  } else if (tailDiff < 0) {
    totalDescendM += -tailDiff;
    cumDescend[n - 1] = totalDescendM;
  }

  const uphillMap = new Map<SlopeBucketId, number>(SLOPE_BUCKET_DEFS.map((b) => [b.id, 0]));
  const downhillMap = new Map<SlopeBucketId, number>(SLOPE_BUCKET_DEFS.map((b) => [b.id, 0]));
  const surfaceMap = new Map<string, { label: string; distanceM: number }>();

  let uphillDistanceM = 0;
  let downhillDistanceM = 0;
  let weightedUphillGradeSum = 0;
  let weightedDownhillGradeSum = 0;
  let steepestUphill: SteepestPointInfo | null = null;
  let steepestDownhill: SteepestPointInfo | null = null;

  let rawDinBaseSum = 0;
  let rawDinWeightedSum = 0;
  const cumDinWeight = new Array<number>(n).fill(0);

  const analyzedPoints: AnalyzedRoutePoint[] = new Array(n);
  const segGrades = new Array<number>(n).fill(0);

  for (let i = 1; i < n; i++) {
    const d = segDist[i];
    const midDist = (cumDist[i - 1] + cumDist[i]) / 2;
    const halfSpan = Math.max(gradeHalfSpanM, d / 2);
    const dBack = Math.max(0, midDist - halfSpan);
    const dFwd = Math.min(totalDistanceM, midDist + halfSpan);
    const span = dFwd - dBack;

    let grade = 0;
    if (span > 0.5) {
      const eleBack = sampleElevationAtDistance(cumDist, smoothedEle, dBack);
      const eleFwd = sampleElevationAtDistance(cumDist, smoothedEle, dFwd);
      grade = ((eleFwd - eleBack) / span) * 100;
      grade = Math.max(-MAX_CLAMPED_GRADE, Math.min(MAX_CLAMPED_GRADE, grade));
    }

    segGrades[i] = Number(grade.toFixed(1));
  }
  segGrades[0] = segGrades[1] ?? 0;

  // Punkt startowy
  const startSlope = getSlopeColor(segGrades[0]);
  analyzedPoints[0] = {
    index: 0,
    lng: srcPoints[0].lng,
    lat: srcPoints[0].lat,
    rawEle: rawEle[0],
    smoothedEle: Number(smoothedEle[0].toFixed(1)),
    distanceM: 0,
    segmentDistM: 0,
    gradePercent: segGrades[0],
    bucketId: startSlope.bucketId,
    direction: startSlope.direction,
    color: startSlope.color,
    surface: srcPoints[0].surface ?? 'unknown',
    surfaceLabel: srcPoints[0].surfaceLabel ?? 'Nieznana',
    highway: srcPoints[0].highway ?? 'unknown',
    highwayLabel: srcPoints[0].highwayLabel ?? 'Ścieżka',
    sacScale: srcPoints[0].sacScale ?? null,
    cumulativeTimeSec: 0,
    cumulativeAscendM: 0,
    remainingAscendM: Math.round(totalAscendM),
    remainingDescendM: Math.round(totalDescendM),
  };

  // Punkty 1..n-1 oraz zmergowane segmenty GeoJSON dla MapLibre
  const features: GeoJSON.Feature<GeoJSON.LineString>[] = [];
  let activeCoords: Array<[number, number]> | null = null;
  let activeColor = '';
  let activeBucketId: SlopeBucketId = '0-5';
  let activeDirection: SlopeDirection = 'uphill';
  let activeGradeSum = 0;
  let activeDistSum = 0;
  let activeStartDist = 0;

  const flushSegmentFeature = (endDist: number) => {
    if (!activeCoords || activeCoords.length < 2) return;
    const avgGrade = activeDistSum > 0 ? Number((activeGradeSum / activeDistSum).toFixed(1)) : 0;
    features.push({
      type: 'Feature',
      properties: {
        color: activeColor,
        bucketId: activeBucketId,
        direction: activeDirection,
        gradePercent: avgGrade,
        startDistM: Math.round(activeStartDist),
        endDistM: Math.round(endDist),
      },
      geometry: {
        type: 'LineString',
        coordinates: activeCoords,
      },
    });
  };

  for (let i = 1; i < n; i++) {
    const pt = srcPoints[i];
    const prevPt = srcPoints[i - 1];
    const d = segDist[i];
    const grade = segGrades[i];
    const { bucketId, direction, color } = getSlopeColor(grade);

    if (d > 0) {
      const segEleDiff = smoothedEle[i] - smoothedEle[i - 1];
      const segAsc = segEleDiff > 0 ? segEleDiff : 0;
      const segDesc = segEleDiff < 0 ? -segEleDiff : 0;
      const segDinBase = computeDin33466Sec(d, segAsc, segDesc);
      const sacFactor = getSacTimeFactor(pt.sacScale ?? null);
      rawDinBaseSum += segDinBase;
      rawDinWeightedSum += segDinBase * sacFactor;
    }
    cumDinWeight[i] = rawDinWeightedSum;

    if (d > 0) {
      if (direction === 'uphill') {
        uphillDistanceM += d;
        weightedUphillGradeSum += grade * d;
        uphillMap.set(bucketId, (uphillMap.get(bucketId) ?? 0) + d);

        if (!steepestUphill || grade > steepestUphill.gradePercent) {
          steepestUphill = {
            gradePercent: grade,
            distanceM: cumDist[i],
            ele: Math.round(smoothedEle[i]),
            lng: pt.lng,
            lat: pt.lat,
          };
        }
      } else {
        downhillDistanceM += d;
        weightedDownhillGradeSum += grade * d;
        downhillMap.set(bucketId, (downhillMap.get(bucketId) ?? 0) + d);

        if (!steepestDownhill || grade < steepestDownhill.gradePercent) {
          steepestDownhill = {
            gradePercent: grade,
            distanceM: cumDist[i],
            ele: Math.round(smoothedEle[i]),
            lng: pt.lng,
            lat: pt.lat,
          };
        }
      }

      const surfKey = pt.surface || 'unknown';
      const surfLabel = pt.surfaceLabel || 'Nieznana';
      const prevSurf = surfaceMap.get(surfKey);
      if (prevSurf) {
        prevSurf.distanceM += d;
      } else {
        surfaceMap.set(surfKey, { label: surfLabel, distanceM: d });
      }
    }

    analyzedPoints[i] = {
      index: i,
      lng: pt.lng,
      lat: pt.lat,
      rawEle: rawEle[i],
      smoothedEle: Number(smoothedEle[i].toFixed(1)),
      distanceM: cumDist[i],
      segmentDistM: d,
      gradePercent: grade,
      bucketId,
      direction,
      color,
      surface: pt.surface ?? 'unknown',
      surfaceLabel: pt.surfaceLabel ?? 'Nieznana',
      highway: pt.highway ?? 'unknown',
      highwayLabel: pt.highwayLabel ?? 'Ścieżka',
      sacScale: pt.sacScale ?? null,
      cumulativeTimeSec: 0,
      cumulativeAscendM: Math.round(cumAscend[i]),
      remainingAscendM: Math.max(0, Math.round(totalAscendM - cumAscend[i])),
      remainingDescendM: Math.max(0, Math.round(totalDescendM - cumDescend[i])),
    };

    if (activeCoords && color === activeColor) {
      activeCoords.push([pt.lng, pt.lat]);
      activeGradeSum += grade * d;
      activeDistSum += d;
    } else {
      flushSegmentFeature(cumDist[i - 1]);
      activeCoords = [
        [prevPt.lng, prevPt.lat],
        [pt.lng, pt.lat],
      ];
      activeColor = color;
      activeBucketId = bucketId;
      activeDirection = direction;
      activeGradeSum = grade * d;
      activeDistSum = d;
      activeStartDist = cumDist[i - 1];
    }
  }
  flushSegmentFeature(totalDistanceM);

  // Końcowy czas trasy i rozkład na punkty wykresu
  const avgSacFactor = rawDinBaseSum > 0 ? rawDinWeightedSum / rawDinBaseSum : 1.0;
  const dinTotalSec =
    computeDin33466Sec(totalDistanceM, totalAscendM, totalDescendM) *
    avgSacFactor *
    paceMultiplier;

  const carDurationSec = meta.valhallaTimeSec ?? Math.round((totalDistanceM / 1000 / 60) * 3600);
  const finalDurationSec = isCar ? carDurationSec : dinTotalSec;

  if (totalDistanceM > 0) {
    for (let i = 0; i < n; i++) {
      if (isCar || rawDinWeightedSum <= 0) {
        analyzedPoints[i].cumulativeTimeSec = (cumDist[i] / totalDistanceM) * finalDurationSec;
      } else {
        analyzedPoints[i].cumulativeTimeSec =
          (cumDinWeight[i] / rawDinWeightedSum) * finalDurationSec;
      }
    }
  }

  const uphillBuckets: SlopeBucketStat[] = SLOPE_BUCKET_DEFS.map((def) => {
    const dist = uphillMap.get(def.id) ?? 0;
    return {
      id: def.id,
      label: def.label,
      direction: 'uphill',
      color: def.uphillColor,
      distanceM: Math.round(dist),
      percentOfTotal: totalDistanceM > 0 ? Number(((dist / totalDistanceM) * 100).toFixed(1)) : 0,
      percentOfDirection:
        uphillDistanceM > 0 ? Number(((dist / uphillDistanceM) * 100).toFixed(1)) : 0,
    };
  });

  const downhillBuckets: SlopeBucketStat[] = SLOPE_BUCKET_DEFS.map((def) => {
    const dist = downhillMap.get(def.id) ?? 0;
    return {
      id: def.id,
      label: def.label,
      direction: 'downhill',
      color: def.downhillColor,
      distanceM: Math.round(dist),
      percentOfTotal: totalDistanceM > 0 ? Number(((dist / totalDistanceM) * 100).toFixed(1)) : 0,
      percentOfDirection:
        downhillDistanceM > 0 ? Number(((dist / downhillDistanceM) * 100).toFixed(1)) : 0,
    };
  });

  const surfaceBreakdown: SurfaceStat[] = Array.from(surfaceMap.entries())
    .map(([key, item]) => ({
      key,
      label: item.label,
      distanceM: Math.round(item.distanceM),
      percent: totalDistanceM > 0 ? Number(((item.distanceM / totalDistanceM) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.distanceM - a.distanceM);

  return {
    profile: route.profile,
    totalDistanceM: Math.round(totalDistanceM),
    totalAscendM: Math.round(totalAscendM),
    totalDescendM: Math.round(totalDescendM),
    minEleM: Math.round(minEleM),
    maxEleM: Math.round(maxEleM),
    durationSec: Math.round(finalDurationSec),
    durationSource: isCar ? 'valhalla' : 'din',
    elevationSource: meta.elevationSource,
    routingEngine: meta.routingEngine,
    avgUphillGrade:
      uphillDistanceM > 0 ? Number((weightedUphillGradeSum / uphillDistanceM).toFixed(1)) : 0,
    avgDownhillGrade:
      downhillDistanceM > 0 ? Number((weightedDownhillGradeSum / downhillDistanceM).toFixed(1)) : 0,
    steepestUphill,
    steepestDownhill,
    uphillDistanceM: Math.round(uphillDistanceM),
    downhillDistanceM: Math.round(downhillDistanceM),
    uphillBuckets,
    downhillBuckets,
    surfaceBreakdown,
    points: analyzedPoints,
    coloredGeojson: {
      type: 'FeatureCollection',
      features,
    },
  };
}
