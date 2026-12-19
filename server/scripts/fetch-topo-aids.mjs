import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DATA_DIR = path.resolve(__dirname, '../data');
const OUT_FILE = path.join(DATA_DIR, 'topo-aids.geojson');

// Obszary (south,west,north,east)
const REGION_BBOXES = {
  tatry: '49.05,19.65,49.38,20.38',
  // Opcjonalny mały wycinek do szybkiego podejrzenia via ferrat A–C i lodowca w trybie Online
  zugspitze: '47.39,10.94,47.46,11.06',
};

// Wyłącznie publiczne instancje Overpass w UE / Szwajcarii
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const EARTH_RADIUS_M = 6_371_000;

const OSM_NUM_TO_SCHALL = {
  '0': 'A',
  '1': 'B',
  '2': 'C',
  '3': 'D',
  '4': 'E',
  '5': 'F',
  '6': 'F+',
};

const HUESLER_TO_SCHALL = {
  K1: 'A',
  K2: 'B',
  K3: 'C',
  K4: 'D',
  K5: 'E',
  K6: 'F',
};

const SCHALL_TO_HUESLER = {
  A: 'K1',
  'A/B': 'K1–K2',
  B: 'K2',
  'B/C': 'K2–K3',
  C: 'K3',
  'C/D': 'K3–K4',
  D: 'K4',
  'D/E': 'K4–K5',
  E: 'K5',
  'E/F': 'K5–K6',
  F: 'K6',
  'F+': 'K6+',
};

const GRADE_TO_BADGE = {
  A: 'topo-vf-A',
  'A/B': 'topo-vf-AB',
  B: 'topo-vf-B',
  'B/C': 'topo-vf-BC',
  C: 'topo-vf-C',
  'C/D': 'topo-vf-CD',
  D: 'topo-vf-D',
  'D/E': 'topo-vf-DE',
  E: 'topo-vf-E',
  'E/F': 'topo-vf-EF',
  F: 'topo-vf-F',
  'F+': 'topo-vf-FP',
};

const VALID_SINGLE_GRADES = new Set(['A', 'B', 'C', 'D', 'E', 'F', 'F+']);
const VALID_COMPOUND_GRADES = new Set(Object.keys(GRADE_TO_BADGE));
const SKIPPED_REL_ROLES = new Set(['approach', 'return', 'exit', 'guidepost', 'stop', 'parking']);

function parseArgs() {
  const args = process.argv.slice(2);
  const regionArg = args.find((a) => a.startsWith('--region='))?.split('=')[1] ?? 'tatry';
  const bboxArg = args.find((a) => a.startsWith('--bbox='))?.split('=')[1] ?? null;

  if (bboxArg) {
    return { label: `własny (${bboxArg})`, bbox: bboxArg };
  }
  const bbox = REGION_BBOXES[regionArg];
  if (!bbox) {
    throw new Error(
      `Nieznany region: ${regionArg}. Dostępne: ${Object.keys(REGION_BBOXES).join(', ')} lub --bbox=S,W,N,E`
    );
  }
  return { label: regionArg, bbox };
}

function roundCoord(v) {
  return Math.round(v * 1e6) / 1e6;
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

function haversineM(a, b) {
  const toRad = Math.PI / 180;
  const dLat = (b[1] - a[1]) * toRad;
  const dLon = (b[0] - a[0]) * toRad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a[1] * toRad) * Math.cos(b[1] * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function polylineLengthM(coords) {
  let sum = 0;
  for (let i = 1; i < coords.length; i++) {
    sum += haversineM(coords[i - 1], coords[i]);
  }
  return sum;
}

function polylineMidpoint(coords) {
  if (coords.length === 0) return null;
  if (coords.length === 1) return coords[0];
  const half = polylineLengthM(coords) / 2;
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    const seg = haversineM(coords[i - 1], coords[i]);
    if (acc + seg >= half && seg > 0) {
      const t = (half - acc) / seg;
      return [
        roundCoord(coords[i - 1][0] + (coords[i][0] - coords[i - 1][0]) * t),
        roundCoord(coords[i - 1][1] + (coords[i][1] - coords[i - 1][1]) * t),
      ];
    }
    acc += seg;
  }
  return coords[Math.floor(coords.length / 2)];
}

function mapSingleTokenToSchall(rawToken) {
  const token = rawToken.trim().toUpperCase();
  if (!token) return null;
  if (OSM_NUM_TO_SCHALL[token]) return OSM_NUM_TO_SCHALL[token];
  if (HUESLER_TO_SCHALL[token]) return HUESLER_TO_SCHALL[token];
  if (token === 'G' || token === 'F+') return 'F+';
  if (token === 'K6+') return 'F+';
  if (VALID_SINGLE_GRADES.has(token)) return token;

  // Obsługa zapisów typu "B+", "C+" -> "B/C", "C/D"
  if (/^[A-E]\+$/.test(token)) {
    const nextChar = String.fromCharCode(token.charCodeAt(0) + 1);
    return `${token[0]}/${nextChar}`;
  }
  return null;
}

/**
 * Normalizuje ocenę via ferraty z tagów OSM do skali Schalla (A–F+).
 * Jeśli ocena jest niejednoznaczna lub jej brak, zwraca grade: null (bez zgadywania).
 */
function parseViaFerrataGrade(tags) {
  if (!tags) return { grade: null, huesler: null, rawScale: null };

  const candidates = [
    tags['via_ferrata_scale:schall'],
    tags.via_ferrata_scale,
    tags['via_ferrata_scale:huesler'],
  ];

  const raw = candidates.find((v) => typeof v === 'string' && v.trim().length > 0)?.trim() ?? null;
  if (!raw) return { grade: null, huesler: null, rawScale: null };

  const upper = raw.toUpperCase().replace(/\s+/g, '');

  // Bezpośredni zapis pojedynczy lub złożony (np. "C", "B/C", "2", "K3")
  const direct = mapSingleTokenToSchall(upper);
  if (direct && VALID_COMPOUND_GRADES.has(direct)) {
    return { grade: direct, huesler: SCHALL_TO_HUESLER[direct] ?? null, rawScale: raw };
  }

  // Zapis złożony z separatorem: "B/C", "B-C", "1-2", "1/2", "1;2", "K2/K3"
  const parts = upper.split(/[-/;]/).filter(Boolean);
  if (parts.length === 2) {
    const left = mapSingleTokenToSchall(parts[0]);
    const right = mapSingleTokenToSchall(parts[1]);
    if (left && right) {
      if (left === right) {
        return { grade: left, huesler: SCHALL_TO_HUESLER[left] ?? null, rawScale: raw };
      }
      const pair = `${left}/${right}`;
      if (VALID_COMPOUND_GRADES.has(pair)) {
        return { grade: pair, huesler: SCHALL_TO_HUESLER[pair] ?? null, rawScale: raw };
      }
    }
  }

  // Połówki dziesiętne w skali OSM (np. "1.5" -> "B/C")
  if (/^[0-5]\.5$/.test(upper)) {
    const base = Number.parseInt(upper[0], 10);
    const left = OSM_NUM_TO_SCHALL[String(base)];
    const right = OSM_NUM_TO_SCHALL[String(base + 1)];
    const pair = `${left}/${right}`;
    if (VALID_COMPOUND_GRADES.has(pair)) {
      return { grade: pair, huesler: SCHALL_TO_HUESLER[pair] ?? null, rawScale: raw };
    }
  }

  return { grade: null, huesler: null, rawScale: raw };
}

function isAidElement(tags) {
  if (!tags) return false;
  if (tags.highway === 'ladder' || tags.ladder === 'yes') return true;
  if (tags.safety_rope === 'yes' || tags.chain === 'yes' || tags.rungs === 'yes') return true;
  if (tags.assisted_trail && tags.assisted_trail !== 'no') return true;
  return false;
}

function describeAids(tags) {
  const parts = [];
  if (tags.highway === 'ladder' || tags.ladder === 'yes') parts.push('drabinka');
  if (tags.safety_rope === 'yes') parts.push('łańcuchy / lina asekuracyjna');
  if (tags.chain === 'yes' && tags.safety_rope !== 'yes') parts.push('łańcuchy');
  if (tags.rungs === 'yes') parts.push('klamry');
  if (parts.length === 0 && tags.assisted_trail && tags.assisted_trail !== 'no') {
    parts.push('sztuczne ułatwienia');
  }
  if (parts.length === 0) return 'Ułatwienia na szlaku';
  const joined = parts.join(', ');
  return joined.charAt(0).toUpperCase() + joined.slice(1);
}

function buildQuery(bbox) {
  return `[out:json][timeout:45];
(
  node["ladder"="yes"](${bbox});
  node["highway"="ladder"](${bbox});
  node["safety_rope"="yes"](${bbox});
  node["rungs"="yes"](${bbox});
  node["chain"="yes"](${bbox});
  node["assisted_trail"]["assisted_trail"!="no"](${bbox});
  way["ladder"="yes"](${bbox});
  way["highway"="ladder"](${bbox});
  way["safety_rope"="yes"](${bbox});
  way["rungs"="yes"](${bbox});
  way["chain"="yes"](${bbox});
  way["assisted_trail"]["assisted_trail"!="no"](${bbox});
  way["highway"="via_ferrata"](${bbox});
  way["via_ferrata_scale"](${bbox});
  relation["type"="route"]["route"="via_ferrata"](${bbox});
);
out geom;`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function queryOverpass(query) {
  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        console.log(`Pobieranie ułatwień i via ferrat z ${endpoint} (próba ${attempt}/2)...`);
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
        if (attempt === 1) await sleep(2000);
      }
    }
  }
  throw lastErr ?? new Error('Nie udało się pobrać danych z Overpass API.');
}

async function main() {
  const { label, bbox } = parseArgs();
  await fsp.mkdir(DATA_DIR, { recursive: true });

  console.log(`Region: ${label} [${bbox}]`);
  const raw = await queryOverpass(buildQuery(bbox));
  const elements = Array.isArray(raw.elements) ? raw.elements : [];

  // 1. Zebranie metadanych z relacji route=via_ferrata (nazwa i ocena na wypadek braku na samym way)
  const relMetaByWayId = new Map();
  const relations = elements.filter((el) => el.type === 'relation' && Array.isArray(el.members));

  for (const rel of relations) {
    const tags = rel.tags ?? {};
    const name = tags['name:pl'] || tags.name || null;
    const parsed = parseViaFerrataGrade(tags);

    for (const m of rel.members) {
      if (m.type !== 'way') continue;
      if (m.role && SKIPPED_REL_ROLES.has(m.role)) continue;
      const existing = relMetaByWayId.get(m.ref);
      if (!existing || (!existing.grade && parsed.grade)) {
        relMetaByWayId.set(m.ref, {
          name: name ?? existing?.name ?? null,
          grade: parsed.grade ?? existing?.grade ?? null,
          huesler: parsed.huesler ?? existing?.huesler ?? null,
          rawScale: parsed.rawScale ?? existing?.rawScale ?? null,
        });
      }
    }
  }

  const features = [];
  const handledVfWayIds = new Set();
  const seenPointKeys = new Set();

  let vfCount = 0;
  let aidWayCount = 0;
  let aidNodeCount = 0;

  const pushPointIfUnique = (coords, properties) => {
    const key = `${properties.kind}|${coords[0].toFixed(4)}|${coords[1].toFixed(4)}`;
    if (seenPointKeys.has(key)) return;
    seenPointKeys.add(key);
    features.push({
      type: 'Feature',
      properties,
      geometry: { type: 'Point', coordinates: coords },
    });
  };

  // 2. Odcinki (ways)
  for (const el of elements) {
    if (el.type !== 'way') continue;
    const tags = el.tags ?? {};
    const coords = toCoords(el.geometry);
    if (coords.length < 2) continue;

    const relMeta = relMetaByWayId.get(el.id) ?? null;
    const isViaFerrata =
      tags.highway === 'via_ferrata' || Boolean(tags.via_ferrata_scale) || Boolean(relMeta);

    if (isViaFerrata) {
      handledVfWayIds.add(el.id);
      const own = parseViaFerrataGrade(tags);
      const grade = own.grade ?? relMeta?.grade ?? null;
      const huesler = own.huesler ?? relMeta?.huesler ?? null;
      const rawScale = own.rawScale ?? relMeta?.rawScale ?? null;
      const gradeSource = own.grade ? 'odcinek OSM' : relMeta?.grade ? 'relacja OSM' : null;
      const name = tags['name:pl'] || tags.name || relMeta?.name || null;
      const badgeIcon = grade ? GRADE_TO_BADGE[grade] : 'topo-vf-VF';
      const aidsLabel = isAidElement(tags) ? describeAids(tags) : null;

      const props = {
        kind: 'via_ferrata',
        name,
        grade,
        huesler,
        rawScale,
        gradeSource,
        badgeIcon,
        aidsLabel,
      };

      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'LineString', coordinates: coords },
      });

      // Dla krótkich odcinków dodajemy punkt środkowy, żeby plakietka nie zniknęła przy symbol-placement: line
      if (polylineLengthM(coords) < 140) {
        const mid = polylineMidpoint(coords);
        if (mid) pushPointIfUnique(mid, { ...props, kind: 'vf_point' });
      }
      vfCount++;
    } else if (isAidElement(tags)) {
      const name = tags['name:pl'] || tags.name || null;
      const aidsLabel = describeAids(tags);
      const props = {
        kind: 'aid',
        name,
        aidsLabel,
      };

      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'LineString', coordinates: coords },
      });

      if (polylineLengthM(coords) < 120) {
        const mid = polylineMidpoint(coords);
        if (mid) pushPointIfUnique(mid, { ...props, kind: 'aid_point' });
      }
      aidWayCount++;
    }
  }

  // 3. Brakujące odcinki z relacji route=via_ferrata (np. bez własnego tagu highway=via_ferrata)
  for (const rel of relations) {
    const tags = rel.tags ?? {};
    const relName = tags['name:pl'] || tags.name || null;
    const parsed = parseViaFerrataGrade(tags);

    for (const m of rel.members) {
      if (m.type !== 'way' || handledVfWayIds.has(m.ref)) continue;
      if (m.role && SKIPPED_REL_ROLES.has(m.role)) continue;
      const coords = toCoords(m.geometry);
      if (coords.length < 2) continue;

      handledVfWayIds.add(m.ref);
      const badgeIcon = parsed.grade ? GRADE_TO_BADGE[parsed.grade] : 'topo-vf-VF';
      const props = {
        kind: 'via_ferrata',
        name: relName,
        grade: parsed.grade,
        huesler: parsed.huesler,
        rawScale: parsed.rawScale,
        gradeSource: parsed.grade ? 'relacja OSM' : null,
        badgeIcon,
        aidsLabel: null,
      };

      features.push({
        type: 'Feature',
        properties: props,
        geometry: { type: 'LineString', coordinates: coords },
      });

      if (polylineLengthM(coords) < 140) {
        const mid = polylineMidpoint(coords);
        if (mid) pushPointIfUnique(mid, { ...props, kind: 'vf_point' });
      }
      vfCount++;
    }
  }

  // 4. Pojedyncze punkty (nodes: drabinki, klamry, łańcuchy)
  for (const el of elements) {
    if (el.type !== 'node') continue;
    if (typeof el.lon !== 'number' || typeof el.lat !== 'number') continue;
    const tags = el.tags ?? {};
    if (!isAidElement(tags)) continue;

    pushPointIfUnique([roundCoord(el.lon), roundCoord(el.lat)], {
      kind: 'aid_point',
      name: tags['name:pl'] || tags.name || null,
      aidsLabel: describeAids(tags),
    });
    aidNodeCount++;
  }

  const geojson = { type: 'FeatureCollection', features };
  const serialized = JSON.stringify(geojson);
  await fsp.writeFile(OUT_FILE, serialized, 'utf-8');

  const kb = (Buffer.byteLength(serialized) / 1024).toFixed(1);
  console.log(
    `Zapisano ${features.length} obiektów (${kb} KB) -> ${OUT_FILE}` +
      `\n  • odcinki via ferrat: ${vfCount}` +
      `\n  • odcinki z łańcuchami/drabinkami: ${aidWayCount}` +
      `\n  • punkty (drabinki/klamry): ${aidNodeCount}`
  );
}

main().catch((err) => {
  console.error('[BŁĄD]', err.message);
  process.exit(1);
});
