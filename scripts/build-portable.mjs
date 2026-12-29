import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'EuroMap_Portable');

const skipData = process.argv.includes('--skip-data');
const skipBuild = process.argv.includes('--skip-build');

function run(cmd, cwd = ROOT_DIR, extraEnv = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, {
    cwd,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
  });
}

async function copyIfExists(src, dest, label) {
  if (!fs.existsSync(src)) {
    console.log(`- Pominięto (brak): ${label}`);
    return;
  }
  console.log(`- Kopiowanie: ${label}...`);
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.cp(src, dest, {
    recursive: true,
    filter: (sourcePath) => !sourcePath.endsWith('.tmp'),
  });
}

async function main() {
  console.log('=== Budowanie paczki EuroMap Portable ===');

  if (!skipBuild) {
    run('npm run build -w server');
    // Wymuszamy base="/", aby nie przejąć ścieżki z GitHub Pages
    run('npm run build -w client', ROOT_DIR, { VITE_BASE_PATH: '/' });
  }

  console.log(`\nCzyszczenie katalogu docelowego: ${OUT_DIR}`);
  await fsp.rm(OUT_DIR, { recursive: true, force: true });
  await fsp.mkdir(path.join(OUT_DIR, 'server'), { recursive: true });

  // 1. Przenośna binarka Node.js (kopia aktualnie uruchomionego node.exe)
  const nodeBinaryName = path.basename(process.execPath);
  const targetNodePath = path.join(OUT_DIR, nodeBinaryName);
  console.log(`- Kopiowanie środowiska Node.js (${process.version})...`);
  await fsp.copyFile(process.execPath, targetNodePath);

  // 2. Zbudowany serwer i klient
  await copyIfExists(
    path.join(ROOT_DIR, 'server', 'dist'),
    path.join(OUT_DIR, 'server', 'dist'),
    'server/dist'
  );
  await copyIfExists(
    path.join(ROOT_DIR, 'client', 'dist'),
    path.join(OUT_DIR, 'client', 'dist'),
    'client/dist'
  );

  // 3. Minimalny package.json serwera (tylko zależności produkcyjne)
  const rawServerPkg = await fsp.readFile(path.join(ROOT_DIR, 'server', 'package.json'), 'utf-8');
  const serverPkg = JSON.parse(rawServerPkg);
  const prodPkg = {
    name: serverPkg.name,
    version: serverPkg.version,
    private: true,
    type: serverPkg.type ?? 'module',
    dependencies: serverPkg.dependencies ?? {},
  };
  await fsp.writeFile(
    path.join(OUT_DIR, 'server', 'package.json'),
    JSON.stringify(prodPkg, null, 2),
    'utf-8'
  );

  run('npm install --omit=dev --no-audit --no-fund', path.join(OUT_DIR, 'server'));

  // 4. Narzędzia (np. pmtiles.exe)
  await copyIfExists(
    path.join(ROOT_DIR, 'server', 'tools'),
    path.join(OUT_DIR, 'server', 'tools'),
    'server/tools'
  );

  // 5. Dane map i LiDAR (opcjonalnie pomijane przy --skip-data)
  if (skipData) {
    console.log('- Pominięto dane map (--skip-data). Tworzę puste foldery.');
    await fsp.mkdir(path.join(OUT_DIR, 'server', 'data', 'packs'), { recursive: true });
    await fsp.mkdir(path.join(OUT_DIR, 'server', 'lidar-raw'), { recursive: true });
  } else {
    await copyIfExists(
      path.join(ROOT_DIR, 'server', 'data'),
      path.join(OUT_DIR, 'server', 'data'),
      'server/data'
    );
    await copyIfExists(
      path.join(ROOT_DIR, 'server', 'lidar-raw'),
      path.join(OUT_DIR, 'server', 'lidar-raw'),
      'server/lidar-raw'
    );
    await fsp.mkdir(path.join(OUT_DIR, 'server', 'data', 'packs'), { recursive: true });
  }

  // 6. Skrypt start.bat (Windows)
  const startBat = [
    '@echo off',
    'chcp 65001 >nul',
    'title EuroMap Topo - Portable',
    'cd /d "%~dp0"',
    'set PORT=3001',
    'set HOST=0.0.0.0',
    '',
    'if exist "%~dp0node.exe" (',
    '  set NODE_BIN="%~dp0node.exe"',
    ') else (',
    '  set NODE_BIN=node',
    ')',
    '',
    'echo Uruchamianie EuroMap Topo Portable na porcie %PORT%...',
    'start "" /b cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:%PORT%"',
    '%NODE_BIN% server\\dist\\index.js',
    '',
    'if errorlevel 1 (',
    '  echo.',
    '  echo Serwer zakonczyl prace z bledem.',
    '  pause',
    ')',
    '',
  ].join('\r\n');

  await fsp.writeFile(path.join(OUT_DIR, 'start.bat'), startBat, 'utf-8');

  // 7. Krótka instrukcja
  const readmeTxt = [
    'EuroMap Topo — wersja Portable',
    '==============================',
    '',
    '1. Podlacz dysk/pendrive do dowolnego komputera z Windows (64-bit).',
    '   Nie trzeba instalowac Node.js ani zadnych dodatkowych programow.',
    '2. Kliknij dwukrotnie plik "start.bat".',
    '   Po 2 sekundach otworzy sie przegladarka z adresem http://localhost:3001.',
    '3. Aby pobrac paczke .mapack na telefon:',
    '   - Polacz telefon z ta sama siecia Wi-Fi (lub wlacz hotspot z telefonu).',
    '   - W oknie konsoli sprawdz adres "Telefon (Wi-Fi): http://192.168.x.x:3001".',
    '   - Otworz ten adres w przegladarce na telefonie (lub zeskanuj QR w aplikacji),',
    '     wygeneruj/pobierz plik .mapack i zaimportuj go w swojej PWA EuroMap.',
    '4. Aby zamknac serwer, zamknij czarne okno konsoli.',
    '',
    'Foldery danych:',
    '- server\\data\\       -> mapy .pmtiles, GeoJSON-y, czcionki, gotowe paczki (packs\\)',
    '- server\\lidar-raw\\  -> pliki wysokosciowe .hgt (LiDAR)',
    '- server\\tools\\      -> pmtiles.exe (do wycinania regionow)',
    '',
  ].join('\r\n');

  await fsp.writeFile(path.join(OUT_DIR, 'README_PORTABLE.txt'), readmeTxt, 'utf-8');

  console.log('\nGotowe! Mozesz skopiowac caly folder:');
  console.log(`  ${OUT_DIR}`);
  console.log('na dysk przenosny lub pendrive i uruchomic przez start.bat.');
}

main().catch((err) => {
  console.error('\nBłąd podczas budowania wersji Portable:', err);
  process.exit(1);
});
