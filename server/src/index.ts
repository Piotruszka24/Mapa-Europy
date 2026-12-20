import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { LocalDemService } from './services/demService.js';
import { registerMapRoutes } from './routes/maps.js';
import { registerPackRoutes } from './routes/packs.js';
import { registerElevationRoutes } from './routes/elevation.js';
import { registerRoutingRoutes } from './routes/routing.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT ?? 3001);
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR ?? path.resolve(__dirname, '../data');

async function start() {
  const app = Fastify({
    logger: {
      level: 'info',
    },
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'HEAD', 'OPTIONS'],
    allowedHeaders: ['Range', 'If-None-Match', 'Content-Type'],
    exposedHeaders: ['Content-Range', 'Content-Length', 'Accept-Ranges', 'ETag'],
  });

  const demService = new LocalDemService(DATA_DIR);
  await demService.reload();

  await registerMapRoutes(app, DATA_DIR, demService);
  await registerPackRoutes(app, DATA_DIR, demService);
  await registerElevationRoutes(app, demService);
  await registerRoutingRoutes(app, demService);

  app.addHook('onClose', async () => {
    await demService.close();
  });

  try {
    await app.listen({ port: PORT, host: HOST });
    app.log.info(`PC Hub Map Server działa na http://${HOST}:${PORT}`);
    app.log.info(`Katalog map PMTiles: ${DATA_DIR}`);
    if (demService.hasDem()) {
      app.log.info(`Aktywny lokalny DEM: ${demService.getInfo().filename}`);
    }
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
