export type MapSourceMode = 'online' | 'pc-local' | 'offline';

export type ZoomDetailMode = 'vector' | 'outdoor-hd';

export interface ServerMapFile {
  name: string;
  sizeBytes: number;
  sizeMB: number;
  updatedAt: string;
  role: 'basemap' | 'trails' | 'dem' | 'hillshade' | 'other';
  url: string;
}

export interface ServerDemInfo {
  available: boolean;
  filename: string | null;
  minZoom: number;
  maxZoom: number;
  bounds: [number, number, number, number] | null;
}

export interface ServerHgtInfo {
  available: boolean;
  filename: string | null;
  fileCount: number;
  minZoom: number;
  maxZoom: number;
  demMaxZoom: number;
  hillshadeMaxZoom: number;
  bounds: [number, number, number, number] | null;
  signature: string;
}

export interface ServerStatus {
  status: 'ok';
  dataDir: string;
  hasLocalBasemap: boolean;
  hasLocalTrails: boolean;
  hasLocalDem: boolean;
  hasLocalHillshade?: boolean;
  hasLocalHgt?: boolean;
  hasLocalTopoTerrain?: boolean;
  hasLocalVectorTrails?: boolean;
  hasLocalTopoAids?: boolean;
  demInfo?: ServerDemInfo;
  hgtInfo?: ServerHgtInfo;
  valhalla?: {
    mode: 'local' | 'online';
    url: string;
  };
  detected: {
    basemap: string | null;
    trails: string | null;
    dem: string | null;
    hillshade?: string | null;
  };
  files: ServerMapFile[];
}

export interface LayerVisibility {
  trails: boolean;
  hillshade: boolean;
  contours: boolean;
}

export interface SelectedPlace {
  name: string;
  kind: string;
  kindLabel: string;
  ele?: number | null;
  lng: number;
  lat: number;
  subtitle?: string;
}
