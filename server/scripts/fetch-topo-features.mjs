import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');

const TERRAIN_OUT = path.join(DATA_DIR, 'topo-terrain.geojson');
const TRAILS_OUT = path.join(DATA_DIR, 'topo-trails.geojson');

// Obszar Tatr, Podhala i najbliższych okolic (south,west,north,east)
const BBOX = '49.05,19.65,49.38,20.38';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

const TERRAIN_QUERY = `[out:json][timeout:60];
(
  way["natural"~"^(bare_rock|scree|shingle|glacier|scrub|fell|cliff)$"](${BBOX});
  relation["type"="multipolygon"]["natural"~"^(bare_rock|scree|shingle|glacier|scrub|fell)$"](${BBOX});
);
out geom;`;

const TRAILS_QUERY = `[out:json][timeout:60];
(
  relation["type"="route"]["route"="hiking"](${BBOX});
);
out geom;`;

const COLOR_HEX_MAP = {
  red: '#dc2626',
  blue: '#2563eb',
  green: '#16a34a',
  yellow: '#eab308',
  black: '#1c1917',
  orange: '#ea580c',
  purple: '#9333ea',
};

const COLOR_SORT_ORDER = ['red', 'blue', 'green', 'yellow', 'black', 'orange', 'purple'];

function roundCoord(v) {
  return Math.round(v * 1e5) / 1e5;
}

function toCoords(geom) {
  if (!Array.isArray(geom)) return [];
  const out = [];
  for (const pt of geom) {
    if (typeof pt?.lon === 'number' && typeof pt?.lat === 'number') {
      out.push([roundCoord(pt.lon), roundCoord(pt.lat)]);
    }
  }
  return out;
}

function samePoint(a, b) {
  return Math.abs(a[0] - b[0]) < 1e-5 && Math.abs(a[1] - b[1]) < 1e-5;
}

function isClosedRing(coords) {
  return coords.length >= 4 && samePoint(coords[0], coords[coords.length - 1]);
}

/**
 * Łączy otwarte odcinki (ways) z multipoligonu OSM w domknięte pierścienie GeoJSON.
 */
function stitchWaysIntoRings(wayArrays) {
  const rings = [];
  const open = [];

  for (const coords of wayArrays) {
    if (coords.length < 2) continue;
    if (isClosedRing(coords)) {
      rings.push(coords);
    } else {
      open.push([...coords]);
    }
  }

  while (open.length > 0) {
    const current = open.shift();
    let extended = true;

    while (extended && !isClosedRing(current)) {
      extended = false;
      const tail = current[current.length - 1];
      const head = current[0];

      for (let i = 0; i < open.length; i++) {
        const candidate = open[i];
        const cHead = candidate[0];
        const cTail = candidate[candidate.length - 1];

        if (samePoint(tail, cHead)) {
          current.push(...candidate.slice(1));
          open.splice(i, 1);
          extended = true;
          break;
        }
        if (samePoint(tail, cTail)) {
          current.push(...candidate.slice(0, -1).reverse());
          open.splice(i, 1);
          extended = true;
          break;
        }
        if (samePoint(head, cTail)) {
          current.unshift(...candidate.slice(0, -1));
          open.splice(i, 1);
          extended = true;
          break;
        }
        if (samePoint(head, cHead)) {
          current.unshift(...candidate.slice(1).reverse());
          open.splice(i, 1);
          extended = true;
          break;
        }
      }
    }

    if (isClosedRing(current)) {
      rings.push(current);
    }
  }

  return rings;
}

function getRingBbox(ring) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return [minX, minY, maxX, maxY];
}

function pointInBbox(pt, bbox) {
  return pt[0] >= bbox[0] && pt[0] <= bbox[2] && pt[1] >= bbox[1] && pt[1] <= bbox[3];
}

function normalizeTerrainKind(naturalTag) {
  if (naturalTag === 'shingle') return 'scree';
  return naturalTag;
}

function extractTrailColorKey(tags) {
  const osmc = tags['osmc:symbol'];
  if (typeof osmc === 'string' && osmc.trim().length > 0) {
    const first = osmc.split(':')[0].trim().toLowerCase();
    if (COLOR_HEX_MAP[first]) return first;
  }

  const rawColour = (tags.colour || tags.color || '').trim().toLowerCase();
  if (COLOR_HEX_MAP[rawColour]) return rawColour;

  if (rawColour.includes('red') || rawColour.includes('czerw')) return 'red';
  if (rawColour.includes('blue') || rawColour.includes('nieb')) return 'blue';
  if (rawColour.includes('green') || rawColour.includes('ziel')) return 'green';
  if (rawColour.includes('yellow') || rawColour.includes('zolt') || rawColour.includes('żółt')) {
    return 'yellow';
  }
  if (rawColour.includes('black') || rawColour.includes('czarn')) return 'black';

  return 'orange';
}

async function queryOverpass(query, label) {
  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`[${label}] Pobieranie z ${endpoint}...`);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'EuroMap-Topo/0.5.5',
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return await res.json();
    } catch (err) {
      lastErr = err;
      console.warn(`  Niepowodzenie na ${endpoint}: ${err.message}`);
    }
  }
  throw lastErr ?? new Error(`Nie udało się pobrać danych (${label}) z Overpass API.`);
}

function buildTerrainGeoJson(raw) {
  const elements = Array.isArray(raw.elements) ? raw.elements : [];
  const features = [];

  for (const el of elements) {
    const naturalTag = el.tags?.natural;
    if (!naturalTag) continue;
    const kind = normalizeTerrainKind(naturalTag);

    if (el.type === 'way') {
      const coords = toCoords(el.geometry);
      if (coords.length < 2) continue;

      if (kind === 'cliff') {
        features.push({
          type: 'Feature',
          properties: { kind: 'cliff' },
          geometry: { type: 'LineString', coordinates: coords },
        });
      } else if (isClosedRing(coords)) {
        features.push({
          type: 'Feature',
          properties: { kind },
          geometry: { type: 'Polygon', coordinates: [coords] },
        });
      }
    } else if (el.type === 'relation' && Array.isArray(el.members)) {
      const outerWays = [];
      const innerWays = [];

      for (const m of el.members) {
        if (m.type !== 'way' || !Array.isArray(m.geometry)) continue;
        const coords = toCoords(m.geometry);
        if (coords.length < 2) continue;
        if (m.role === 'inner') innerWays.push(coords);
        else outerWays.push(coords);
      }

      const outerRings = stitchWaysIntoRings(outerWays);
      const innerRings = stitchWaysIntoRings(innerWays);

      if (outerRings.length === 1) {
        features.push({
          type: 'Feature',
          properties: { kind },
          geometry: { type: 'Polygon', coordinates: [outerRings[0], ...innerRings] },
        });
      } else if (outerRings.length > 1) {
        const polygons = outerRings.map((ring) => ({
          ring,
          bbox: getRingBbox(ring),
          holes: [],
        }));

        for (const hole of innerRings) {
          const sample = hole[0];
          const host = polygons.find((p) => pointInBbox(sample, p.bbox));
          if (host) host.holes.push(hole);
        }

        features.push({
          type: 'Feature',
          properties: { kind },
          geometry: {
            type: 'MultiPolygon',
            coordinates: polygons.map((p) => [p.ring, ...p.holes]),
          },
        });
      }
    }
  }

  return { type: 'FeatureCollection', features };
}

function buildTrailsGeoJson(raw) {
  const elements = Array.isArray(raw.elements) ? raw.elements : [];

  // Grupujemy po OSM way ID, aby wykryć wspólne odcinki wielu szlaków i rozsunąć je równolegle
  const waysMap = new Map();

  for (const rel of elements) {
    if (rel.type !== 'relation' || !Array.isArray(rel.members)) continue;
    const tags = rel.tags ?? {};
    const colorKey = extractTrailColorKey(tags);
    const colorHex = COLOR_HEX_MAP[colorKey] ?? COLOR_HEX_MAP.orange;
    const trailName = tags['name:pl'] || tags.name || tags.ref || '';

    for (const member of rel.members) {
      if (member.type !== 'way' || !Array.isArray(member.geometry)) continue;
      if (member.role === 'guidepost' || member.role === 'stop') continue;

      const coords = toCoords(member.geometry);
      if (coords.length < 2) continue;

      let entry = waysMap.get(member.ref);
      if (!entry) {
        entry = { coords, colors: new Map() };
        waysMap.set(member.ref, entry);
      }
      if (!entry.colors.has(colorKey)) {
        entry.colors.set(colorKey, { colorKey, colorHex, name: trailName });
      }
    }
  }

  const features = [];

  for (const entry of waysMap.values()) {
    const colorList = Array.from(entry.colors.values()).sort(
      (a, b) => COLOR_SORT_ORDER.indexOf(a.colorKey) - COLOR_SORT_ORDER.indexOf(b.colorKey)
    );

    const count = colorList.length;
    for (let i = 0; i < count; i++) {
      const item = colorList[i];
      // 1 szlak -> offset 0; 2 szlaki -> -0.5 i +0.5; 3 szlaki -> -1, 0, +1
      const offset = count === 1 ? 0 : i - (count - 1) / 2;

      features.push({
        type: 'Feature',
        properties: {
          colorKey: item.colorKey,
          color: item.colorHex,
          offset,
          name: item.name,
        },
        geometry: {
          type: 'LineString',
          coordinates: entry.coords,
        },
      });
    }
  }

  return { type: 'FeatureCollection', features };
}

async function main() {
  await fsp.mkdir(DATA_DIR, { recursive: true });

  const terrainRaw = await queryOverpass(TERRAIN_QUERY, '1/2 Teren alpejski');
  const terrainGeo = buildTerrainGeoJson(terrainRaw);
  const terrainJson = JSON.stringify(terrainGeo);
  await fsp.writeFile(TERRAIN_OUT, terrainJson, 'utf-8');
  console.log(
    `  Zapisano ${terrainGeo.features.length} obiektów terenu (${(
      Buffer.byteLength(terrainJson) / 1024
    ).toFixed(1)} KB) -> ${TERRAIN_OUT}`
  );

  const trailsRaw = await queryOverpass(TRAILS_QUERY, '2/2 Szlaki wektorowe');
  const trailsGeo = buildTrailsGeoJson(trailsRaw);
  const trailsJson = JSON.stringify(trailsGeo);
  await fsp.writeFile(TRAILS_OUT, trailsJson, 'utf-8');
  console.log(
    `  Zapisano ${trailsGeo.features.length} odcinków szlaków (${(
      Buffer.byteLength(trailsJson) / 1024
    ).toFixed(1)} KB) -> ${TRAILS_OUT}`
  );
}

main().catch((err) => {
  console.error('[BŁĄD]', err.message);
  process.exit(1);
});
