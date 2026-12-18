import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(SERVER_ROOT, 'data');
const VALHALLA_DIR = path.join(SERVER_ROOT, 'valhalla-data');

const REGIONS = {
  tatry: {
    label: 'Tatry i Małopolska (testowy, ok. 35-60 MB)',
    bbox: '19.35,49.00,20.65,49.60',
    basemapFile: 'tatry-basemap.pmtiles',
    demFile: 'dem-tatry.pmtiles',
    pbfUrl: 'https://download.geofabrik.de/europe/poland/malopolskie-latest.osm.pbf',
    pbfFile: 'malopolskie-latest.osm.pbf',
    demMaxZoom: 13,
  },
  europe: {
    label: 'Cała Europa (docelowy, ok. 35-50 GB)',
    bbox: '-11.0,34.5,35.0,71.5',
    basemapFile: 'europe-basemap.pmtiles',
    demFile: 'dem-europe.pmtiles',
    pbfUrl: 'https://download.geofabrik.de/europe-latest.osm.pbf',
    pbfFile: 'europe-latest.osm.pbf',
    demMaxZoom: 12,
  },
};

function parseArgs() {
  const args = process.argv.slice(2);
  const regionArg = args.find((a) => a.startsWith('--region='))?.split('=')[1] ?? 'tatry';
  const buildArg = args.find((a) => a.startsWith('--build='))?.split('=')[1] ?? null;
  const skipPbf = args.includes('--skip-pbf');
  const skipBasemap = args.includes('--skip-basemap');
  return { regionKey: regionArg, buildDate: buildArg, skipPbf, skipBasemap };
}

function hasBinary(cmd) {
  try {
    execFileSync(cmd, ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

async function detectLatestProtomapsBuild() {
  // Próbujemy kolejne ostatnie dni wstecz, aby znaleźć aktualny plik Protomaps
  const now = new Date();
  for (let daysAgo = 1; daysAgo <= 14; daysAgo++) {
    const d = new Date(now.getTime() - daysAgo * 86400_000);
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    const candidate = `https://build.protomaps.com/${y}${m}${day}.pmtiles`;
    try {
      const res = await fetch(candidate, { method: 'HEAD' });
      if (res.ok) return candidate;
    } catch {
      // szukamy dalej
    }
  }
  throw new Error(
    'Nie udało się automatycznie wykryć najnowszego buildu Protomaps. Podaj ręcznie: --build=YYYYMMDD'
  );
}

async function downloadFile(url, destPath) {
  console.log(`\n[Pobieranie] ${url}`);
  const res = await fetch(url);
  if (!res.ok || !res.body) {
    throw new Error(`Błąd pobierania ${url} (HTTP ${res.status})`);
  }

  const total = Number(res.headers.get('content-length') ?? 0);
  const out = fs.createWriteStream(destPath);
  const reader = res.body.getReader();
  let downloaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    out.write(Buffer.from(value));
    downloaded += value.byteLength;
    if (total > 0) {
      const pct = ((downloaded / total) * 100).toFixed(1);
      process.stdout.write(`\r  Postęp: ${pct}% (${(downloaded / 1048576).toFixed(1)} MB)`);
    }
  }

  await new Promise((resolve, reject) => {
    out.on('finish', resolve);
    out.on('error', reject);
    out.end();
  });
  console.log(`\n  Zapisano: ${destPath}`);
}

async function main() {
  const { regionKey, buildDate, skipPbf, skipBasemap } = parseArgs();
  const region = REGIONS[regionKey];
  if (!region) {
    console.error(`Nieznany region: ${regionKey}. Dostępne: tatry, europe`);
    process.exit(1);
  }

  await fsp.mkdir(DATA_DIR, { recursive: true });
  await fsp.mkdir(VALHALLA_DIR, { recursive: true });

  console.log('=======================================================');
  console.log(`EuroMap PC Hub – przygotowanie danych: ${region.label}`);
  console.log('=======================================================');

  // 1. Wektorowa mapa bazowa PMTiles (Protomaps / OpenStreetMap)
  if (!skipBasemap) {
    const basemapOut = path.join(DATA_DIR, region.basemapFile);
    if (!hasBinary('pmtiles')) {
      console.log('\n[UWAGA] Brak narzędzia `pmtiles` CLI w PATH.');
      console.log('Pobierz pojedynczy plik pmtiles.exe z:');
      console.log('  https://github.com/protomaps/go-pmtiles/releases');
      console.log('Wrzuć go np. do C:\\Windows\\System32 lub dodaj do PATH i uruchom ten skrypt ponownie.');
    } else {
      const sourceUrl = buildDate
        ? `https://build.protomaps.com/${buildDate}.pmtiles`
        : await detectLatestProtomapsBuild();

      console.log(`\n[1/3] Wycinanie wektorowej mapy PMTiles (${region.bbox})...`);
      console.log(`  Źródło: ${sourceUrl}`);
      console.log(`  Cel:    ${basemapOut}`);

      execFileSync(
        'pmtiles',
        ['extract', sourceUrl, basemapOut, `--bbox=${region.bbox}`, '--maxzoom=15'],
        { stdio: 'inherit' }
      );
      console.log('  Gotowe!');
    }
  }

  // 2. Plik OSM PBF dla lokalnego silnika Valhalla w Dockerze
  if (!skipPbf) {
    const pbfOut = path.join(VALHALLA_DIR, region.pbfFile);
    if (fs.existsSync(pbfOut)) {
      console.log(`\n[2/3] Plik OSM PBF już istnieje: ${pbfOut}`);
    } else {
      console.log(`\n[2/3] Pobieranie OSM PBF dla lokalnej Valhalli...`);
      await downloadFile(region.pbfUrl, pbfOut);
    }
    console.log('  Aby uruchomić lokalną Valhallę w Dockerze, wykonaj w folderze server/:');
    console.log('    docker compose up -d');
  }

  // 3. Instrukcja wygenerowania precyzyjnego DEM (Sonny's LiDAR DTM -> Terrarium PMTiles)
  const demOut = path.join(DATA_DIR, region.demFile);
  console.log('\n[3/3] Precyzyjne dane wysokościowe DEM (Sonny\'s LiDAR DTM – dokładność 1-2 m):');
  console.log('  1. Pobierz darmowe pliki LiDAR DTM 1" (np. Polska/Słowacja lub Europa) ze strony:');
  console.log('     https://sonny.4lima.de/  (pliki .hgt lub GeoTIFF)');
  console.log('  2. Złącz pliki i przekonwertuj do Terrarium RGB MBTiles (wymaga Python + rio-rgbify + GDAL):');
  console.log('     pip install rio-rgbify');
  console.log('     gdalbuildvrt merged.vrt *.hgt');
  console.log('     gdalwarp -t_srs EPSG:3857 -r bilinear -dstnodata None merged.vrt merged_3857.tif');
  console.log(`     rio rgbify -b -32768 -i 0.00390625 --min-z 8 --max-z ${region.demMaxZoom} --format png merged_3857.tif dem.mbtiles`);
  console.log(`     pmtiles convert dem.mbtiles "${demOut}"`);
  console.log('\n  Po wrzuceniu pliku dem-*.pmtiles do server/data/ serwer automatycznie:');
  console.log('   - nadpisze zaniżone wysokości SRTM w /api/route (Rysy = ~2499 m),');
  console.log('   - uruchomi lokalny endpoint /api/elevation,');
  console.log('   - zasili ostre warstwice maplibre-contour i cieniowanie 3D z dysku PC.');
}

main().catch((err) => {
  console.error('\n[BŁĄD]', err.message);
  process.exit(1);
});
