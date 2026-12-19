import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');
const OUT_FILE = path.join(DATA_DIR, 'topo-pois.geojson');

// Obszar Tatr, Podhala i okolic (south,west,north,east)
const BBOX = '49.05,19.65,49.38,20.38';

// Wyłącznie publiczne serwery Overpass w UE (Niemcy, Austria, Francja)
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.openstreetmap.fr/api/interpreter',
];

const QUERY = `[out:json][timeout:60];
(
  node["natural"~"^(peak|saddle|glacier)$"]["name"](${BBOX});
  way["natural"="glacier"]["name"](${BBOX});
  relation["natural"="glacier"]["name"](${BBOX});
  node["tourism"~"^(alpine_hut|wilderness_hut|viewpoint)$"]["name"](${BBOX});
  way["tourism"~"^(alpine_hut|wilderness_hut)$"]["name"](${BBOX});
  way["natural"="water"]["name"](${BBOX});
  relation["natural"="water"]["name"](${BBOX});
);
out center tags;`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
  if (tags.natural === 'glacier') return 'glacier';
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
  if (kind === 'glacier') return 2200;
  if (kind === 'water') return 2600;
  return 3500;
}

async function fetchFromOverpass() {
  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 65_000);
      try {
        console.log(
          `Pobieranie szczytów, przełęczy, lodowców, schronisk i stawów z ${endpoint} (próba ${attempt}/2)...`
        );
        const res = await fetch(endpoint, {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            Accept: 'application/json',
            'User-Agent': 'EuroMap-Topo/0.5.5',
          },
          body: `data=${encodeURIComponent(QUERY)}`,
        });
        const text = await res.text();
        if (!res.ok) {
          const preview = text.replace(/\s+/g, ' ').slice(0, 140);
          throw new Error(`HTTP ${res.status}${preview ? ` (${preview})` : ''}`);
        }
        if (!text.trim().startsWith('{')) {
          const preview = text.replace(/\s+/g, ' ').slice(0, 140);
          throw new Error(`Serwer zwrócił odpowiedź inną niż JSON: ${preview}`);
        }
        return JSON.parse(text);
      } catch (err) {
        lastErr = err;
        const msg = err.name === 'AbortError' ? 'Przekroczono czas oczekiwania (65 s)' : err.message;
        console.warn(`  Niepowodzenie na ${endpoint}: ${msg}`);
        if (attempt === 1) await sleep(2500);
      } finally {
        clearTimeout(timeoutId);
      }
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

  const serialized = JSON.stringify(geojson);
  await fsp.writeFile(OUT_FILE, serialized, 'utf-8');
  const kb = (Buffer.byteLength(serialized) / 1024).toFixed(1);
  const glacierCount = features.filter((f) => f.properties.kind === 'glacier').length;
  console.log(
    `Zapisano ${features.length} obiektów górskich (w tym nazwanych lodowców: ${glacierCount}, ${kb} KB) -> ${OUT_FILE}`
  );
}

main().catch((err) => {
  console.error('[BŁĄD]', err.message);
  process.exit(1);
});
