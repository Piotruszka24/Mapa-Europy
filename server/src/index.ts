import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { LocalDemService } from './services/demService.js';
import { getLanAddresses } from './services/packService.js';
import { registerMapRoutes } from './routes/maps.js';
import { registerPackRoutes } from './routes/packs.js';
import { registerElevationRoutes } from './routes/elevation.js';
import { registerRoutingRoutes } from './routes/routing.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR ?? path.resolve(__dirname, '../data');
const CLIENT_DIST_DIR = path.resolve(
  process.env.CLIENT_DIST_DIR ?? path.resolve(__dirname, '../../client/dist')
);

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.pbf': 'application/x-protobuf',
  '.txt': 'text/plain; charset=utf-8',
};

function getMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] ?? 'application/octet-stream';
}

function isApiPath(urlPath: string): boolean {
  return (
    urlPath === '/api' ||
    urlPath.startsWith('/api/') ||
    urlPath === '/maps' ||
    urlPath.startsWith('/maps/') ||
    urlPath === '/tiles' ||
    urlPath.startsWith('/tiles/') ||
    urlPath === '/fonts' ||
    urlPath.startsWith('/fonts/')
  );
}

async function start() {
  const app = Fastify({
    logger: {
      level: 'info',
    },
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'DELETE', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Range', 'If-None-Match', 'Content-Type'],
    exposedHeaders: ['Content-Range', 'Content-Length', 'Accept-Ranges', 'ETag'],
  });

  const demService = new LocalDemService(DATA_DIR);
  await demService.reload();

  await registerMapRoutes(app, DATA_DIR, demService);
  await registerPackRoutes(app, DATA_DIR, demService);
  await registerElevationRoutes(app, demService);
  await registerRoutingRoutes(app, demService);

  // Serwowanie zbudowanego klienta (tryb produkcyjny / Portable) bez dodatkowych paczek npm
  const indexHtmlPath = path.join(CLIENT_DIST_DIR, 'index.html');
  const hasClientDist = fs.existsSync(indexHtmlPath);

  if (hasClientDist) {
    const distPrefix = `${CLIENT_DIST_DIR}${path.sep}`;

    app.setNotFoundHandler(async (req, reply) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        return reply.code(404).send({ error: 'Not Found' });
      }

      const rawPath = (req.url ?? '/').split('?')[0];
      let decodedPath: string;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        return reply.code(400).send({ error: 'Bad Request' });
      }

      if (isApiPath(decodedPath)) {
        return reply.code(404).send({ error: 'Not Found' });
      }

      const relPath = decodedPath.replace(/^\/+/, '');
      const candidatePath = path.resolve(CLIENT_DIST_DIR, relPath || 'index.html');

      if (candidatePath !== CLIENT_DIST_DIR && candidatePath.startsWith(distPrefix)) {
        try {
          const stat = await fsp.stat(candidatePath);
          if (stat.isFile()) {
            const isHashedAsset = relPath.startsWith('assets/');
            const isNoCacheFile =
              relPath === '' ||
              relPath === 'index.html' ||
              relPath === 'sw.js' ||
              relPath.endsWith('.webmanifest');

            reply
              .code(200)
              .header('Content-Type', getMimeType(candidatePath))
              .header('Content-Length', stat.size)
              .header(
                'Cache-Control',
                isHashedAsset
                  ? 'public, max-age=31536000, immutable'
                  : isNoCacheFile
                    ? 'no-cache'
                    : 'public, max-age=3600'
              );

            return req.method === 'HEAD'
              ? reply.send()
              : reply.send(fs.createReadStream(candidatePath));
          }
        } catch {
          // Plik nie istnieje — przejdź do fallbacku SPA (jeśli brak rozszerzenia)
        }
      }

      // Dla brakujących plików statycznych (np. .js, .png) zwróć 404 zamiast index.html
      if (path.extname(decodedPath)) {
        return reply.code(404).send({ error: 'Not Found' });
      }

      const indexStat = await fsp.stat(indexHtmlPath);
      reply
        .code(200)
        .header('Content-Type', 'text/html; charset=utf-8')
        .header('Content-Length', indexStat.size)
        .header('Cache-Control', 'no-cache');

      return req.method === 'HEAD'
        ? reply.send()
        : reply.send(fs.createReadStream(indexHtmlPath));
    });
  }

  app.addHook('onClose', async () => {
    await demService.close();
  });

  try {
    await app.listen({ port: PORT, host: HOST });

    const lanIps = getLanAddresses().map((c) => c.ip);
    console.log('');
    console.log('======================================================');
    console.log('  EuroMap Topo — PC Hub Server');
    console.log(`  Komputer: http://localhost:${PORT}`);
    if (lanIps.length > 0) {
      for (const ip of lanIps.slice(0, 3)) {
        console.log(`  Telefon (Wi-Fi): http://${ip}:${PORT}`);
      }
    }
    console.log(`  Dane map: ${DATA_DIR}`);
    console.log(`  Frontend: ${hasClientDist ? CLIENT_DIST_DIR : 'nie znaleziono (użyj Vite dev)'}`);
    if (demService.hasDem()) {
      console.log(`  DEM: ${demService.getInfo().filename}`);
    }
    console.log('  Zatrzymanie serwera: zamknij to okno lub naciśnij Ctrl+C');
    console.log('======================================================');
    console.log('');
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
