import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const VALHALLA_BASE_URL = (
  process.env.VALHALLA_URL ?? 'https://valhalla1.openstreetmap.de'
).replace(/\/+$/, '');

const ALLOWED_PROFILES = new Set(['hiking', 'car']);
const LONLATS_REGEX = /^-?\d+(\.\d+)?,-?\d+(\.\d+)?(\|-?\d+(\.\d+)?,-?\d+(\.\d+)?)+$/;

interface RouteQuery {
  lonlats?: string;
  profile?: string;
}

interface ValhallaLeg {
  shape: string;
  summary: {
    length: number; // km
    time: number; // sec
  };
}

interface ValhallaRouteResponse {
  trip?: {
    legs: ValhallaLeg[];
    summary: {
      length: number;
      time: number;
    };
  };
  error?: string;
  error_code?: number;
}

interface ValhallaHeightResponse {
  range_height?: Array<[number, number | null]>;
}

interface ValhallaTraceEdge {
  surface?: string;
  use?: string;
  road_class?: string;
  length?: number; // km
  sac_scale?: number | string;
}

interface ValhallaTraceResponse {
  edges?: ValhallaTraceEdge[];
}

function decodePolyline6(encoded: string): Array<[number, number]> {
  const coords: Array<[number, number]> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += (result & 1) !== 0 ? ~(result >> 1) : result >> 1;

    coords.push([lng / 1e6, lat / 1e6]);
  }

  return coords;
}

function mapValhallaSurface(surface?: string): string {
  switch (surface) {
    case 'paved_smooth':
      return 'asphalt';
    case 'paved':
      return 'paved';
    case 'paved_rough':
      return 'cobblestone';
    case 'compacted':
      return 'compacted';
    case 'dirt':
      return 'dirt';
    case 'gravel':
      return 'gravel';
    case 'path':
      return 'ground';
    case 'impassable':
      return 'rock';
    default:
      return 'unknown';
  }
}

function mapValhallaHighway(use?: string, roadClass?: string): string {
  if (use === 'footway') return 'footway';
  if (use === 'steps') return 'steps';
  if (use === 'track') return 'track';
  if (use === 'path' || use === 'mountain_bike') return 'path';
  if (use === 'cycleway') return 'cycleway';
  if (use === 'bridleway') return 'bridleway';
  if (use === 'pedestrian' || use === 'sidewalk' || use === 'living_street') return 'pedestrian';

  switch (roadClass) {
    case 'motorway':
    case 'trunk':
    case 'primary':
      return 'primary';
    case 'secondary':
      return 'secondary';
    case 'tertiary':
      return 'tertiary';
    case 'unclassified':
      return 'unclassified';
    case 'residential':
      return 'residential';
    case 'service_other':
      return 'service';
    default:
      return 'unknown';
  }
}

function mapSacScale(sac?: number | string): string | null {
  if (typeof sac === 'string' && sac.length > 0 && sac !== 'none') return sac;
  switch (sac) {
    case 1:
      return 'hiking';
    case 2:
      return 'mountain_hiking';
    case 3:
      return 'demanding_mountain_hiking';
    case 4:
      return 'alpine_hiking';
    case 5:
      return 'demanding_alpine_hiking';
    case 6:
      return 'difficult_alpine_hiking';
    default:
      return null;
  }
}

async function postJson<T>(url: string, body: unknown, timeoutMs: number): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'EuroMap-Topo/0.3',
      },
      body: JSON.stringify(body),
    });

    const data = (await res.json().catch(() => null)) as T & { error?: string } | null;
    if (!res.ok) {
      throw new Error(data?.error || `Valhalla zwróciła błąd HTTP ${res.status}`);
    }
    if (!data) {
      throw new Error('Pusta odpowiedź z serwera routingu.');
    }
    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function registerRoutingRoutes(app: FastifyInstance) {
  app.get(
    '/api/route',
    async (req: FastifyRequest<{ Querystring: RouteQuery }>, reply: FastifyReply) => {
      const { lonlats, profile = 'hiking' } = req.query;

      if (!lonlats || !LONLATS_REGEX.test(lonlats)) {
        return reply.code(400).send({
          error: 'Wymagane minimum 2 poprawne punkty w formacie lon,lat|lon,lat',
        });
      }

      if (!ALLOWED_PROFILES.has(profile)) {
        return reply.code(400).send({
          error: `Nieobsługiwany profil routingu: ${profile}`,
        });
      }

      const locations = lonlats.split('|').map((pair) => {
        const [lonStr, latStr] = pair.split(',');
        return {
          lon: Number.parseFloat(lonStr),
          lat: Number.parseFloat(latStr),
          type: 'break',
        };
      });

      const isCar = profile === 'car';
      const costing = isCar ? 'auto' : 'pedestrian';
      const costingOptions = isCar
        ? { auto: {} }
        : {
            pedestrian: {
              max_hiking_difficulty: 6,
              walking_speed: 4.5,
              use_tracks: 1.0,
              use_hills: 0.6,
              step_penalty: 0,
            },
          };

      try {
        // 1. Wyznaczenie trasy przez Valhallę (z natywną obsługą jednokierunkowych szlaków)
        const routeRes = await postJson<ValhallaRouteResponse>(
          `${VALHALLA_BASE_URL}/route`,
          {
            locations,
            costing,
            costing_options: costingOptions,
            units: 'kilometers',
            language: 'pl-PL',
          },
          20000
        );

        const trip = routeRes.trip;
        if (!trip || !trip.legs?.length) {
          return reply.code(422).send({
            error: routeRes.error || 'Nie udało się wyznaczyć trasy między wskazanymi punktami.',
          });
        }

        const totalDistanceM = Math.round((trip.summary.length ?? 0) * 1000);
        const totalTimeSec = Math.round(trip.summary.time ?? 0);

        // 2. Równoległe pobranie wysokości 3D (/height) oraz nawierzchni (/trace_attributes) dla odcinków
        const shouldFetchAttributes = totalDistanceM <= 180_000;

        const legResults = await Promise.all(
          trip.legs.map(async (leg) => {
            const coords2D = decodePolyline6(leg.shape);

            const heightPromise = postJson<ValhallaHeightResponse>(
              `${VALHALLA_BASE_URL}/height`,
              {
                encoded_polyline: leg.shape,
                shape_format: 'polyline6',
                range: true,
              },
              10000
            ).catch(() => null);

            const attrsPromise = shouldFetchAttributes
              ? postJson<ValhallaTraceResponse>(
                  `${VALHALLA_BASE_URL}/trace_attributes`,
                  {
                    encoded_polyline: leg.shape,
                    shape_format: 'polyline6',
                    costing,
                    costing_options: costingOptions,
                    shape_match: 'edge_walk',
                    filters: {
                      attributes: [
                        'edge.surface',
                        'edge.use',
                        'edge.road_class',
                        'edge.length',
                        'edge.sac_scale',
                      ],
                      action: 'include',
                    },
                  },
                  7000
                ).catch(() => null)
              : Promise.resolve(null);

            const [heightRes, attrsRes] = await Promise.all([heightPromise, attrsPromise]);
            return { leg, coords2D, heightRes, attrsRes };
          })
        );

        // 3. Złożenie pełnych współrzędnych 3D [lon, lat, ele] i tabeli metadanych odcinków
        const coords3D: Array<[number, number, number]> = [];
        const messages: string[][] = [['Distance', 'Elevation', 'WayTags']];

        let lastEle = 0;

        for (let legIdx = 0; legIdx < legResults.length; legIdx++) {
          const { leg, coords2D, heightRes, attrsRes } = legResults[legIdx];
          const heights = heightRes?.range_height ?? [];

          for (let i = 0; i < coords2D.length; i++) {
            // Pomijamy zduplikowany punkt stykowy między kolejnymi odcinkami
            if (legIdx > 0 && i === 0) continue;

            const rawEle = heights[i]?.[1];
            const ele = typeof rawEle === 'number' && !Number.isNaN(rawEle) ? rawEle : lastEle;
            lastEle = ele;

            coords3D.push([coords2D[i][0], coords2D[i][1], ele]);
          }

          if (attrsRes?.edges?.length) {
            for (const edge of attrsRes.edges) {
              const distM = Math.round((edge.length ?? 0) * 1000);
              if (distM <= 0) continue;

              const surface = mapValhallaSurface(edge.surface);
              const highway = mapValhallaHighway(edge.use, edge.road_class);
              const sac = mapSacScale(edge.sac_scale);

              const tagParts = [`highway=${highway}`, `surface=${surface}`];
              if (sac) tagParts.push(`sac_scale=${sac}`);

              messages.push([String(distM), String(Math.round(lastEle)), tagParts.join(' ')]);
            }
          } else {
            // Fallback metadanych dla bardzo długich tras samochodowych
            const legDistM = Math.round((leg.summary.length ?? 0) * 1000);
            const fallbackTags = isCar
              ? 'highway=primary surface=asphalt'
              : 'highway=path surface=ground';
            messages.push([String(legDistM), String(Math.round(lastEle)), fallbackTags]);
          }
        }

        // Obliczenie przefiltrowanego podejścia z 3D
        let ascendM = 0;
        for (let i = 1; i < coords3D.length; i++) {
          const diff = coords3D[i][2] - coords3D[i - 1][2];
          if (diff > 0) ascendM += diff;
        }

        const geojson = {
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: {
                'track-length': String(totalDistanceM),
                'filtered ascend': String(Math.round(ascendM)),
                'total-time': String(totalTimeSec),
                messages,
              },
              geometry: {
                type: 'LineString',
                coordinates: coords3D,
              },
            },
          ],
        };

        return reply
          .code(200)
          .header('Content-Type', 'application/geo+json; charset=utf-8')
          .send(geojson);
      } catch (err) {
        const isAbort = err instanceof Error && err.name === 'AbortError';
        const message = err instanceof Error ? err.message : 'Nieznany błąd routingu.';
        return reply.code(isAbort ? 504 : 422).send({
          error: isAbort
            ? 'Przekroczono czas oczekiwania na silnik routingu.'
            : message,
        });
      }
    }
  );
}
