import { getOfflinePackBlob, type OfflinePackMeta } from './offlinePackStore';

export interface SearchResult {
  id: string;
  name: string;
  subtitle: string;
  kind: string;
  kindLabel: string;
  ele: number | null;
  lng: number;
  lat: number;
  source: 'offline' | 'online';
}

interface IndexedOfflinePoi {
  id: string;
  name: string;
  nameNormalized: string;
  kind: string;
  kindLabel: string;
  ele: number | null;
  lng: number;
  lat: number;
  packName: string;
}

interface PhotonFeature {
  geometry?: {
    type?: string;
    coordinates?: [number, number];
  };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    city?: string;
    town?: string;
    village?: string;
    county?: string;
    state?: string;
    country?: string;
  };
}

let offlinePoiCache: { key: string; items: IndexedOfflinePoi[] } | null = null;

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function parseElevation(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === 'string') {
    const parsed = Number(raw.trim().replace(',', '.'));
    if (Number.isFinite(parsed)) return Math.round(parsed);
  }
  return null;
}

function getKindInfo(rawKind: string, osmKey?: string, osmValue?: string): { kind: string; label: string } {
  const k = (rawKind || osmValue || '').toLowerCase();
  if (k === 'peak' || k === 'volcano') return { kind: 'peak', label: 'Szczyt' };
  if (k === 'hut' || k === 'alpine_hut' || k === 'wilderness_hut') return { kind: 'hut', label: 'Schronisko' };
  if (k === 'pass' || k === 'saddle') return { kind: 'pass', label: 'Przełęcz' };
  if (k === 'viewpoint') return { kind: 'viewpoint', label: 'Punkt widokowy' };
  if (k === 'water' || k === 'lake' || k === 'pond' || k === 'reservoir') return { kind: 'water', label: 'Jezioro/Staw' };
  if (k === 'glacier') return { kind: 'glacier', label: 'Lodowiec' };
  if (osmKey === 'place' || ['city', 'town', 'village', 'hamlet', 'suburb', 'locality', 'place'].includes(k)) {
    return { kind: 'place', label: 'Miejscowość' };
  }
  if (osmKey === 'highway') return { kind: 'place', label: 'Ulica / droga' };
  return { kind: 'point', label: 'Miejsce' };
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

async function getOfflinePoiIndex(activePacks: OfflinePackMeta[]): Promise<IndexedOfflinePoi[]> {
  if (activePacks.length === 0) return [];
  const key = activePacks
    .map((p) => p.id)
    .sort()
    .join(',');

  if (offlinePoiCache?.key === key) {
    return offlinePoiCache.items;
  }

  const items: IndexedOfflinePoi[] = [];
  const seen = new Set<string>();

  for (const pack of activePacks) {
    const entry = pack.manifest.layers.geojson.find((path) => {
      const lower = path.replace(/\\/g, '/').toLowerCase();
      return lower.endsWith('topo-pois.geojson') || lower === 'pois.geojson' || lower.endsWith('/pois.geojson');
    });
    if (!entry) continue;

    try {
      const blob = await getOfflinePackBlob(pack.id, entry);
      if (!blob) continue;
      const parsed = JSON.parse(await blob.text()) as { features?: GeoJSON.Feature[] };
      if (!Array.isArray(parsed.features)) continue;

      for (let i = 0; i < parsed.features.length; i++) {
        const f = parsed.features[i];
        if (!f || f.geometry?.type !== 'Point') continue;
        const [lng, lat] = f.geometry.coordinates;
        if (typeof lng !== 'number' || typeof lat !== 'number') continue;

        const props = (f.properties ?? {}) as Record<string, unknown>;
        const namePl = typeof props['name:pl'] === 'string' ? props['name:pl'].trim() : '';
        const nameRaw = typeof props.name === 'string' ? props.name.trim() : '';
        const name = namePl || nameRaw;
        if (!name) continue;

        const nameNormalized = normalizeText(name);
        const dedupKey = `${nameNormalized}:${lng.toFixed(4)}:${lat.toFixed(4)}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const rawKind = typeof props.kind === 'string' ? props.kind : '';
        const { kind, label } = getKindInfo(rawKind);
        const ele = parseElevation(props.ele);

        items.push({
          id: `offline-${pack.id}-${i}`,
          name,
          nameNormalized,
          kind,
          kindLabel: label,
          ele,
          lng,
          lat,
          packName: pack.manifest.name,
        });
      }
    } catch {
      // Pomiń uszkodzony GeoJSON w pojedynczej paczce
    }
  }

  offlinePoiCache = { key, items };
  return items;
}

async function searchOnlinePhoton(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  try {
    const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8`;
    const res = await fetch(url, { signal });
    if (!res.ok) return [];

    const data = (await res.json()) as { features?: PhotonFeature[] };
    const features = Array.isArray(data.features) ? data.features : [];
    const results: SearchResult[] = [];

    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      const coords = f.geometry?.coordinates;
      const props = f.properties;
      if (!coords || coords.length < 2 || !props) continue;

      const [lng, lat] = coords;
      const primary =
        props.name ||
        (props.street ? `${props.street}${props.housenumber ? ` ${props.housenumber}` : ''}` : '') ||
        props.village ||
        props.town ||
        props.city ||
        '';
      if (!primary.trim()) continue;

      const { kind, label } = getKindInfo('', props.osm_key, props.osm_value);
      const parts = [
        props.city || props.town || props.village,
        props.county || props.state,
        props.country,
      ].filter((part): part is string => Boolean(part) && part !== primary);

      const subtitle = Array.from(new Set(parts)).slice(0, 2).join(', ') || label;

      results.push({
        id: `online-${props.osm_type ?? 'x'}-${props.osm_id ?? i}-${i}`,
        name: primary.trim(),
        subtitle,
        kind,
        kindLabel: label,
        ele: null,
        lng,
        lat,
        source: 'online',
      });
    }

    return results;
  } catch (err) {
    if ((err instanceof DOMException && err.name === 'AbortError') || (err instanceof Error && err.name === 'AbortError')) {
      throw err;
    }
    return [];
  }
}

export async function searchPlaces(
  query: string,
  activePacks: OfflinePackMeta[],
  isOnline: boolean,
  signal?: AbortSignal
): Promise<SearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const normQuery = normalizeText(trimmed);
  const offlineIndex = await getOfflinePoiIndex(activePacks);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');

  const offlineMatches = offlineIndex
    .filter((item) => item.nameNormalized.includes(normQuery))
    .sort((a, b) => {
      const aStarts = a.nameNormalized.startsWith(normQuery) ? 0 : 1;
      const bStarts = b.nameNormalized.startsWith(normQuery) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      return (b.ele ?? -1) - (a.ele ?? -1) || a.name.localeCompare(b.name, 'pl');
    })
    .slice(0, 8)
    .map<SearchResult>((item) => ({
      id: item.id,
      name: item.name,
      subtitle: `${item.kindLabel} • ${item.packName}`,
      kind: item.kind,
      kindLabel: item.kindLabel,
      ele: item.ele,
      lng: item.lng,
      lat: item.lat,
      source: 'offline',
    }));

  if (!isOnline) {
    return offlineMatches;
  }

  const onlineMatches = await searchOnlinePhoton(trimmed, signal);
  const combined: SearchResult[] = [...offlineMatches];

  for (const online of onlineMatches) {
    const normOnline = normalizeText(online.name);
    const isDuplicate = combined.some(
      (existing) =>
        normalizeText(existing.name) === normOnline &&
        haversineMeters(existing.lng, existing.lat, online.lng, online.lat) < 400
    );
    if (!isDuplicate) {
      combined.push(online);
    }
  }

  return combined.slice(0, 12);
}
