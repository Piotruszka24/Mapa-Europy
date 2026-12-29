export type RoutingProfile = 'hiking' | 'car';

export interface Waypoint {
  id: string;
  lng: number;
  lat: number;
  name?: string;
  subtitle?: string;
}

export interface RouteSegmentMeta {
  index: number;
  startDistanceM: number;
  endDistanceM: number;
  distanceM: number;
  elevationM: number;
  highway: string;
  highwayLabel: string;
  surface: string;
  surfaceLabel: string;
  tracktype: string | null;
  sacScale: string | null;
  trailType: string | null;
  rawTags: Record<string, string>;
}

export interface RoutePoint3D {
  lng: number;
  lat: number;
  ele: number;
  distanceM: number;
  segmentIndex: number;
  surface: string;
  surfaceLabel: string;
  highway: string;
  highwayLabel: string;
  sacScale: string | null;
}

export interface BreakdownItem {
  key: string;
  label: string;
  distanceM: number;
  percent: number;
}

export interface RouteData {
  profile: RoutingProfile;
  points: RoutePoint3D[];
  segments: RouteSegmentMeta[];
  geojson: GeoJSON.Feature<GeoJSON.LineString>;
  summary: {
    distanceM: number;
    ascendM: number;
    descendM: number;
    brouterTimeSec: number;
    minEleM: number;
    maxEleM: number;
  };
  surfaceBreakdown: BreakdownItem[];
  wayTypeBreakdown: BreakdownItem[];
  isFallback?: boolean;
  routingEngine?: string;

}
