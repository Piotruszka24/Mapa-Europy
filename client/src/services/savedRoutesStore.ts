import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { RouteData, RoutingProfile, Waypoint } from '../types/route';

export interface SavedRoute {
  id: string;
  name: string;
  createdAt: string;
  profile: RoutingProfile;
  waypoints: Waypoint[];
  route: RouteData;
  summary: {
    distanceM: number;
    durationSec: number;
    ascendM: number;
    descendM: number;
  };
}

interface SavedRoutesDB extends DBSchema {
  routes: {
    key: string;
    value: SavedRoute;
  };
}

const DB_NAME = 'euromap-saved-routes';
const DB_VERSION = 1;

let dbPromise: Promise<IDBPDatabase<SavedRoutesDB>> | null = null;

function getDb(): Promise<IDBPDatabase<SavedRoutesDB>> {
  if (!dbPromise) {
    dbPromise = openDB<SavedRoutesDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('routes')) {
          db.createObjectStore('routes', { keyPath: 'id' });
        }
      },
    });
  }
  return dbPromise;
}

export async function listSavedRoutes(): Promise<SavedRoute[]> {
  const db = await getDb();
  const routes = await db.getAll('routes');
  routes.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return routes;
}

export async function saveRoute(input: Omit<SavedRoute, 'id' | 'createdAt'>): Promise<SavedRoute> {
  const db = await getDb();
  const record: SavedRoute = {
    ...input,
    id: `route-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
  };
  await db.put('routes', record);
  return record;
}

export async function deleteSavedRoute(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('routes', id);
}

export async function renameSavedRoute(id: string, name: string): Promise<SavedRoute | null> {
  const db = await getDb();
  const existing = await db.get('routes', id);
  if (!existing) return null;
  const updated: SavedRoute = { ...existing, name: name.trim() || existing.name };
  await db.put('routes', updated);
  return updated;
}
