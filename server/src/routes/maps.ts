import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LocalDemService } from '../services/demService.js';
import { HgtService } from '../services/hgtService.js';
import { checkValhallaStatus } from './routing.js';

export interface MapFileInfo {
  name: string;
  sizeBytes: number;
  sizeMB: number;
  updatedAt: string;
  role: 'basemap' | 'trails' | 'dem' | 'hillshade' | 'other';
  url: string;
}

const SAFE_FILENAME_REGEX = /^[a-zA-Z0-9._-]+\.pmtiles$/;
const TILE_Y_PNG_REGEX = /^(\d+)\.png$/;
const SAFE_FONTSTACK_REGEX = /^[a-zA-Z0-9 _-]+$/;
const SAFE_FONT_RANGE_REGEX = /^\d+-\d+\.pbf$/;

function detectRole(filename: string): MapFileInfo['role'] {
  const lower = filename.toLowerCase();
  if (lower.includes('dem') || lower.includes('elev') || lower.includes('terrarium')) {
    return 'dem';
  }
  if (lower.includes('hillshade') || lower.includes('relief') || lower.includes('shading')) {
    return 'hillshade';
  }
  if (lower.includes('trail') || lower.includes('szlak') || lower.includes('hiking')) {
    return 'trails';
  }
  if (
    lower.includes('europe') ||
    lower.includes('base') ||
    lower.includes('map') ||
    lower.includes('poland') ||
    lower.includes('tatry')
  ) {
    return 'basemap';
  }
  return 'other';
}

function parseTileParams(params: { z: string; x: string; yFile: string }): {
  z: number;
  x: number;
  y: number;
} | null {
  const yMatch = TILE_Y_PNG_REGEX.exec(params.yFile);
  if (!yMatch) return null;
  const z = Number.parseInt(params.z, 10);
  const x = Number.parseInt(params.x, 10);
  const y = Number.parseInt(yMatch[1], 10);
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (z < 0 || z > 20 || x < 0 || y < 0) return null;
  const limit = 2 ** z;
  if (x >= limit || y >= limit) return null;
  return { z, x, y };
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await fsp.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function sendGeoJsonFile(filePath: string, reply: FastifyReply) {
  try {
    const content = await fsp.readFile(filePath, 'utf-8');
    return reply
      .code(200)
      .header('Content-Type', 'application/geo+json; charset=utf-8')
      .header('Cache-Control', 'no-cache')
      .send(content);
  } catch {
    return reply
      .code(200)
      .header('Content-Type', 'application/geo+json; charset=utf-8')
      .send({ type: 'FeatureCollection', features: [] });
  }
}

export async function registerMapRoutes(
  app: FastifyInstance,
  dataDir: string,
  demService: LocalDemService
) {
  await fsp.mkdir(dataDir, { recursive: true });
  const hgtService = new HgtService(dataDir);
  demService.setHgtService(hgtService);
  await hgtService.reload();

  // 1. Status serwera, lista plików PMTiles, stan DEM/HGT, hillshade, Topo HD i lokalnej Valhalli
  app.get('/api/status', async () => {
    await Promise.all([demService.reload(), hgtService.reload()]);

    const entries = await fsp.readdir(dataDir, { withFileTypes: true });
    const files: MapFileInfo[] = [];

    for (const entry of entries) {
      if (!entry.isFile() || !SAFE_FILENAME_REGEX.test(entry.name)) continue;
      const fullPath = path.join(dataDir, entry.name);
      const stat = await fsp.stat(fullPath);

      files.push({
        name: entry.name,
        sizeBytes: stat.size,
        sizeMB: Number((stat.size / (1024 * 1024)).toFixed(2)),
        updatedAt: stat.mtime.toISOString(),
        role: detectRole(entry.name),
        url: `/maps/${encodeURIComponent(entry.name)}`,
      });
    }

    const basemap =
      files.find((f) => f.role === 'basemap') ?? files.find((f) => f.role === 'other') ?? null;
    const trails = files.find((f) => f.role === 'trails') ?? null;
    const dem = files.find((f) => f.role === 'dem') ?? null;
    const hillshade = files.find((f) => f.role === 'hillshade') ?? null;
    const hgtInfo = hgtService.getInfo();

    const [valhalla, hasLocalTopoTerrain, hasLocalVectorTrails, hasLocalTopoAids] =
      await Promise.all([
        checkValhallaStatus(),
        fileExists(path.join(dataDir, 'topo-terrain.geojson')),
        fileExists(path.join(dataDir, 'topo-trails.geojson')),
        fileExists(path.join(dataDir, 'topo-aids.geojson')),
      ]);

    const hasPmtilesDem = demService.hasDem();

    return {
      status: 'ok',
      dataDir,
      hasLocalBasemap: Boolean(basemap),
      hasLocalTrails: Boolean(trails),
      hasLocalDem: hasPmtilesDem || hgtInfo.available,
      hasLocalHillshade: Boolean(hillshade) || hgtInfo.available,
      hasLocalHgt: hgtInfo.available,
      hasLocalTopoTerrain,
      hasLocalVectorTrails,
      hasLocalTopoAids,
      demInfo: hasPmtilesDem
        ? demService.getInfo()
        : {
            available: hgtInfo.available,
            filename: hgtInfo.filename,
            minZoom: hgtInfo.minZoom,
            maxZoom: hgtInfo.demMaxZoom,
            bounds: hgtInfo.bounds,
          },
      hgtInfo,
      valhalla,
      detected: {
        basemap: basemap?.name ?? null,
        trails: trails?.name ?? null,
        dem: dem?.name ?? null,
        hillshade: hillshade?.name ?? null,
      },
      files,
    };
  });

  // 2. Kafelki wysokości Terrarium RGB generowane w locie z plików .hgt
  app.get(
    '/tiles/hgt-dem/:z/:x/:yFile',
    async (
      req: FastifyRequest<{ Params: { z: string; x: string; yFile: string } }>,
      reply: FastifyReply
    ) => {
      const coords = parseTileParams(req.params);
      if (!coords) {
        return reply.code(400).send({ error: 'Nieprawidłowe współrzędne kafelka' });
      }

      const buf = await hgtService.getDemTile(coords.z, coords.x, coords.y);
      if (!buf) {
        return reply.code(404).send();
      }

      return reply
        .code(200)
        .header('Content-Type', 'image/png')
        .header('Cache-Control', 'public, max-age=86400')
        .send(buf);
    }
  );

  // 3. Kafelki wielokierunkowego cieniowania + stromizny (RGBA) generowane w locie z plików .hgt
  app.get(
    '/tiles/hgt-hillshade/:z/:x/:yFile',
    async (
      req: FastifyRequest<{ Params: { z: string; x: string; yFile: string } }>,
      reply: FastifyReply
    ) => {
      const coords = parseTileParams(req.params);
      if (!coords) {
        return reply.code(400).send({ error: 'Nieprawidłowe współrzędne kafelka' });
      }

      const buf = await hgtService.getHillshadeTile(coords.z, coords.x, coords.y);
      if (!buf) {
        return reply.code(404).send();
      }

      return reply
        .code(200)
        .header('Content-Type', 'image/png')
        .header('Cache-Control', 'public, max-age=86400')
        .send(buf);
    }
  );

  // 3b. Lokalne czcionki wektorowe (glyphs .pbf) dla trybu 100% offline
  app.get(
    '/fonts/:fontstack/:range',
    async (
      req: FastifyRequest<{ Params: { fontstack: string; range: string } }>,
      reply: FastifyReply
    ) => {
      const { fontstack, range } = req.params;
      if (!SAFE_FONT_RANGE_REGEX.test(range)) {
        return reply.code(400).send({ error: 'Nieprawidłowy zakres czcionki' });
      }

      const fontsDir = path.resolve(dataDir, 'fonts');
      const candidates = fontstack
        .split(',')
        .map((name) => name.trim())
        .filter(Boolean);

      for (const candidate of candidates) {
        if (!SAFE_FONTSTACK_REGEX.test(candidate)) continue;
        const filePath = path.resolve(fontsDir, candidate, range);
        if (!filePath.startsWith(`${fontsDir}${path.sep}`)) continue;

        try {
          const buf = await fsp.readFile(filePath);
          return reply
            .code(200)
            .header('Content-Type', 'application/x-protobuf')
            .header('Cache-Control', 'public, max-age=604800')
            .send(buf);
        } catch {
          // Próbujemy kolejną czcionkę z listy, jeśli podano fallback
        }
      }

      return reply.code(404).send();
    }
  );



  // 4. Lokalne obiekty górskie (szczyty, przełęcze, lodowce, schroniska, stawy)
  app.get('/api/pois', async (_req, reply: FastifyReply) => {
    return sendGeoJsonFile(path.join(dataDir, 'topo-pois.geojson'), reply);
  });

  // 5. Lokalne pokrycie alpejskie (skały, piargi, kosodrzewina, hale, lodowczyki, urwiska)
  app.get('/api/topo-terrain', async (_req, reply: FastifyReply) => {
    return sendGeoJsonFile(path.join(dataDir, 'topo-terrain.geojson'), reply);
  });

  // 6. Lokalne wektorowe szlaki turystyczne w prawdziwych kolorach
  app.get('/api/topo-trails', async (_req, reply: FastifyReply) => {
    return sendGeoJsonFile(path.join(dataDir, 'topo-trails.geojson'), reply);
  });

  // 7. Lokalne łańcuchy, drabinki, klamry i via ferraty z ocenami trudności
  app.get('/api/topo-aids', async (_req, reply: FastifyReply) => {
    return sendGeoJsonFile(path.join(dataDir, 'topo-aids.geojson'), reply);
  });

  // 8. Obsługa HEAD /maps/:filename
  app.head(
    '/maps/:filename',
    async (req: FastifyRequest<{ Params: { filename: string } }>, reply: FastifyReply) => {
      const { filename } = req.params;
      if (!SAFE_FILENAME_REGEX.test(filename)) {
        return reply.code(400).send({ error: 'Nieprawidłowa nazwa pliku PMTiles' });
      }

      const filePath = path.join(dataDir, filename);
      try {
        const stat = await fsp.stat(filePath);
        const etag = `"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

        return reply
          .code(200)
          .header('Content-Type', 'application/octet-stream')
          .header('Content-Length', stat.size)
          .header('Accept-Ranges', 'bytes')
          .header('ETag', etag)
          .header('Cache-Control', 'public, max-age=86400')
          .send();
      } catch {
        return reply.code(404).send({ error: 'Nie znaleziono pliku mapy' });
      }
    }
  );

  // 9. Obsługa GET /maps/:filename z pełnym wsparciem HTTP Range (206 Partial Content)
  app.get(
    '/maps/:filename',
    async (req: FastifyRequest<{ Params: { filename: string } }>, reply: FastifyReply) => {
      const { filename } = req.params;
      if (!SAFE_FILENAME_REGEX.test(filename)) {
        return reply.code(400).send({ error: 'Nieprawidłowa nazwa pliku PMTiles' });
      }

      const filePath = path.join(dataDir, filename);
      let stat: fs.Stats;
      try {
        stat = await fsp.stat(filePath);
      } catch {
        return reply.code(404).send({ error: 'Nie znaleziono pliku mapy' });
      }

      const fileSize = stat.size;
      const etag = `"${fileSize}-${Math.floor(stat.mtimeMs)}"`;
      const rangeHeader = req.headers.range;

      reply
        .header('Accept-Ranges', 'bytes')
        .header('ETag', etag)
        .header('Content-Type', 'application/octet-stream')
        .header('Cache-Control', 'public, max-age=86400');

      if (!rangeHeader) {
        reply.code(200).header('Content-Length', fileSize);
        return reply.send(fs.createReadStream(filePath));
      }

      const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
      if (!match) {
        return reply
          .code(416)
          .header('Content-Range', `bytes */${fileSize}`)
          .send({ error: 'Nieprawidłowy nagłówek Range' });
      }

      const start = Number.parseInt(match[1], 10);
      const end = match[2] ? Math.min(Number.parseInt(match[2], 10), fileSize - 1) : fileSize - 1;

      if (Number.isNaN(start) || Number.isNaN(end) || start >= fileSize || start > end) {
        return reply
          .code(416)
          .header('Content-Range', `bytes */${fileSize}`)
          .send({ error: 'Zakres poza rozmiarem pliku' });
      }

      const chunkSize = end - start + 1;

      reply
        .code(206)
        .header('Content-Range', `bytes ${start}-${end}/${fileSize}`)
        .header('Content-Length', chunkSize);

      return reply.send(fs.createReadStream(filePath, { start, end }));
    }
  );
}
