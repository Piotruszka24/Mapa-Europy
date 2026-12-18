import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');
const OUT_FILE = path.join(DATA_DIR, 'topo-pois.geojson');

// Obszar Tatr, Podhala i okolic (south,west,north,east)
const BBOX = '49.05,19.65,49.38,20.38';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const QUERY = `[out:json][timeout:35];
(
  node["natural"~"^(peak|saddle)$"]["name"](${BBOX});
  node["tourism"~"^(alpine_hut|wilderness_hut|viewpoint)$"]["name"](${BBOX});
  way["tourism"~"^(alpine_hut|wilderness_hut)$"]["name"](${BBOX});
  way["natural"="water"]["name"](${BBOX});
  relation["natural"="water"]["name"](${BBOX});
);
out center tags;`;

function parseElevation(raw) {
  if (!raw) return null;
  const cleaned = String(raw).replace(',', '.').match(/-?\d+(\.\d+)?/);
  if (!cleaned) return null;
  const num = Number.parseFloat(cleaned[0]);
  return Number.isFinite(num) && num > 0 && num < 9000 ? Math.round(num) : null;
}

function classifyElement(tags) {
  if (tags.natural === 'peak') return 'peak';
  if (tags.natural === 'saddle') return 'pass';
  if (tags.tourism === 'alpine_hut' || tags.tourism === 'wilderness_hut') return 'hut';
  if (tags.tourism === 'viewpoint') return 'viewpoint';
  if (tags.natural === 'water') return 'water';
  return null;
}

function computeSortKey(kind, ele) {
  // W MapLibre niższy sortKey = wyższy priorytet wyświetlania przy oddaleniu
  if (kind === 'hut') return 100;
  if (kind === 'peak') return Math.max(200, 4000 - (ele ?? 1200));
  if (kind === 'pass') return Math.max(1500, 4200 - (ele ?? 1000));
  if (kind === 'water') return 2600;
  return 3500;
}

async function fetchFromOverpass() {
  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Pobieranie szczytów, przełęczy, schronisk i stawów z ${endpoint}...`);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': 'EuroMap-Topo/0.3',
        },
        body: `data=${encodeURIComponent(QUERY)}`,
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
  throw lastErr ?? new Error('Nie udało się pobrać danych z Overpass API.');
}

async function main() {
  await fsp.mkdir(DATA_DIR, { recursive: true });
  const raw = await fetchFromOverpass();
  const elements = Array.isArray(raw.elements) ? raw.elements : [];

  const features = [];
  const seen = new Set();

  for (const el of elements) {
    const tags = el.tags ?? {};
    const kind = classifyElement(tags);
    if (!kind) continue;

    const lat = typeof el.lat === 'number' ? el.lat : el.center?.lat;
    const lon = typeof el.lon === 'number' ? el.lon : el.center?.lon;
    if (typeof lat !== 'number' || typeof lon !== 'number') continue;

    const namePl = tags['name:pl'] || tags.name;
    if (!namePl) continue;

    // Unikanie duplikatów (np. schronisko zapisane jednocześnie jako node i way)
    const dedupeKey = `${kind}|${namePl.toLowerCase()}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const ele = parseElevation(tags.ele);

    features.push({
      type: 'Feature',
      properties: {
        kind,
        name: namePl,
        ele,
        sortKey: computeSortKey(kind, ele),
      },
      geometry: {
        type: 'Point',
        coordinates: [Number(lon.toFixed(6)), Number(lat.toFixed(6))],
      },
    });
  }

  const geojson = {
    type: 'FeatureCollection',
    features,
  };

  await fsp.writeFile(OUT_FILE, JSON.stringify(geojson), 'utf-8');
  const kb = (Buffer.byteLength(JSON.stringify(geojson)) / 1024).toFixed(1);
  console.log(`Zapisano ${features.length} obiektów górskich (${kb} KB) -> ${OUT_FILE}`);
}

main().catch((err) => {
  console.error('[BŁĄD]', err.message);
  process.exit(1);
});
