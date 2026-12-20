import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUT_DIR = path.resolve(__dirname, '../data/fonts');

const BASE_URL = 'https://protomaps.github.io/basemaps-assets/fonts';
const FONTS = ['Noto Sans Regular', 'Noto Sans Medium', 'Noto Sans Italic'];
const CONCURRENCY = 8;
const MAX_RETRIES = 3;
const TIMEOUT_MS = 15_000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildRanges() {
  const ranges = [];
  for (let start = 0; start < 65536; start += 256) {
    ranges.push(`${start}-${start + 255}.pbf`);
  }
  return ranges;
}

async function fileExists(filePath) {
  try {
    await fsp.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function downloadFile(url, destPath) {
  let lastErr = null;

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': 'EuroMap-Topo/0.6.0' },
      });

      if (res.status === 404) {
        return { status: 'missing', bytes: 0 };
      }

      if (!res.ok) {
        const retryable = res.status === 429 || res.status >= 500;
        const err = new Error(`HTTP ${res.status}`);
        if (!retryable) throw err;
        lastErr = err;
        await sleep(500 * attempt);
        continue;
      }

      const buf = Buffer.from(await res.arrayBuffer());
      await fsp.writeFile(destPath, buf);
      return { status: 'downloaded', bytes: buf.byteLength };
    } catch (err) {
      lastErr = err;
      if (attempt < MAX_RETRIES) {
        await sleep(500 * attempt);
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return { status: 'failed', bytes: 0, error: lastErr?.message ?? 'Nieznany błąd' };
}

async function main() {
  const ranges = buildRanges();
  const tasks = [];

  for (const font of FONTS) {
    const fontDir = path.join(OUT_DIR, font);
    await fsp.mkdir(fontDir, { recursive: true });
    for (const range of ranges) {
      tasks.push({
        font,
        range,
        url: `${BASE_URL}/${encodeURIComponent(font)}/${range}`,
        destPath: path.join(fontDir, range),
      });
    }
  }

  console.log(`Pobieranie czcionek (${FONTS.length} kroje × ${ranges.length} zakresów = ${tasks.length} plików)...`);

  let cursor = 0;
  let done = 0;
  let downloaded = 0;
  let skipped = 0;
  let missing = 0;
  let failed = 0;
  let downloadedBytes = 0;

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= tasks.length) return;
      const task = tasks[idx];

      if (await fileExists(task.destPath)) {
        skipped++;
      } else {
        const res = await downloadFile(task.url, task.destPath);
        if (res.status === 'downloaded') {
          downloaded++;
          downloadedBytes += res.bytes;
        } else if (res.status === 'missing') {
          missing++;
        } else {
          failed++;
          console.warn(`  Błąd: ${task.font}/${task.range} (${res.error})`);
        }
      }

      done++;
      if (done % 128 === 0 || done === tasks.length) {
        console.log(`  Postęp: ${done}/${tasks.length}`);
      }
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const mb = (downloadedBytes / (1024 * 1024)).toFixed(2);
  console.log(
    `\nZakończono -> pobrano: ${downloaded} (${mb} MB), pominięto: ${skipped}, brak (404): ${missing}, błędy: ${failed}`
  );
  console.log(`Folder docelowy: ${OUT_DIR}`);

  if (failed > 0) {
    console.error('Uruchom skrypt ponownie, aby dociągnąć brakujące pliki.');
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[BŁĄD]', err.message);
  process.exit(1);
});
