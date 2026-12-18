export type MapSourceMode = 'online' | 'pc-local';

export type ZoomDetailMode = 'vector' | 'outdoor-hd';

export interface ServerMapFile {
  name: string;
  sizeBytes: number;
  sizeMB: number;
  updatedAt: string;
  role: 'basemap' | 'trails' | 'dem' | 'other';
  url: string;
}

export interface ServerStatus {
  status: 'ok';
  dataDir: string;
  hasLocalBasemap: boolean;
  hasLocalTrails: boolean;
  hasLocalDem: boolean;
  detected: {
    basemap: string | null;
    trails: string | null;
    dem: string | null;
  };
  files: ServerMapFile[];
}

export interface LayerVisibility {
  trails: boolean;
  hillshade: boolean;
}
