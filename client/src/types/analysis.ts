import type { RoutingProfile } from './route';

export type RouteColorMode = 'slope' | 'solid';

export type HikingPaceMode = 'standard' | 'custom';

export type SlopeDirection = 'uphill' | 'downhill';

export type SlopeBucketId = '0-5' | '5-10' | '10-15' | '15-20' | '20+';

export interface SlopeBucketDefinition {
  id: SlopeBucketId;
  label: string;
  minAbs: number;
  maxAbs: number;
  uphillColor: string;
  downhillColor: string;
}

export interface SlopeBucketStat {
  id: SlopeBucketId;
  label: string;
  direction: SlopeDirection;
  color: string;
  distanceM: number;
  percentOfTotal: number;
  percentOfDirection: number;
}

export interface AnalyzedRoutePoint {
  index: number;
  lng: number;
  lat: number;
  rawEle: number;
  smoothedEle: number;
  distanceM: number;
  segmentDistM: number;
  gradePercent: number;
  bucketId: SlopeBucketId;
  direction: SlopeDirection;
  color: string;
  surface: string;
  surfaceLabel: string;
  highway: string;
  highwayLabel: string;
  sacScale: string | null;
  cumulativeTimeSec: number;
  cumulativeAscendM: number;
  remainingAscendM: number;
  remainingDescendM: number;
}

export interface SteepestPointInfo {
  gradePercent: number;
  distanceM: number;
  ele: number;
  lng: number;
  lat: number;
}

export interface SurfaceStat {
  key: string;
  label: string;
  distanceM: number;
  percent: number;
}

export interface RouteAnalysis {
  profile: RoutingProfile;
  totalDistanceM: number;
  totalAscendM: number;
  totalDescendM: number;
  minEleM: number;
  maxEleM: number;
  durationSec: number;
  durationSource: 'din' | 'tobler' | 'valhalla';
  elevationSource: string | null;
  routingEngine: string | null;
  avgUphillGrade: number;
  avgDownhillGrade: number;
  steepestUphill: SteepestPointInfo | null;
  steepestDownhill: SteepestPointInfo | null;
  uphillDistanceM: number;
  downhillDistanceM: number;
  uphillBuckets: SlopeBucketStat[];
  downhillBuckets: SlopeBucketStat[];
  surfaceBreakdown: SurfaceStat[];
  points: AnalyzedRoutePoint[];
  coloredGeojson: GeoJSON.FeatureCollection;
}
