import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LocalDemService } from '../services/demService.js';

interface SingleElevationQuery {
  lat?: string;
  lon?: string;
  lng?: string;
}

interface BatchElevationBody {
  points?: Array<[number, number]>;
}

interface TileParams {
  z: string;
  x: string;
  y: string;
}

export async function registerElevationRoutes(
  app: FastifyInstance,
  demService: LocalDemService
) {
  // 1. Pojedynczy odczyt wysokości z lokalnego DEM: GET /api/elevation?lat=49.1795&lon=20.0880
  app.get(
    '/api/elevation',
    async (req: FastifyRequest<{ Querystring: SingleElevationQuery }>, reply: FastifyReply) => {
      if (!demService.hasDem()) {
        return reply.code(404).send({
          error: 'Brak lokalnego pliku DEM (*.pmtiles) w server/data/.',
        });
      }

      const lat = Number.parseFloat(req.query.lat ?? '');
      const lon = Number.parseFloat(req.query.lon ?? req.query.lng ?? '');

      if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
        return reply.code(400).send({ error: 'Wymagane poprawne parametry lat i lon.' });
      }

      const elevationM = await demService.sampleElevation(lon, lat);
      if (elevationM === null) {
        return reply.code(404).send({
          error: 'Wskazany punkt znajduje się poza zakresem lokalnego pliku DEM.',
        });
      }

      const info = demService.getInfo();
      return {
        lat,
        lon,
        elevationM,
        source: 'local-dem',
        demFile: info.filename,
      };
    }
  );

  // 2. Zbiorczy odczyt wysokości dla trasy / GPX: POST /api/elevation { points: [[lon, lat], ...] }
  app.post(
    '/api/elevation',
    async (req: FastifyRequest<{ Body: BatchElevationBody }>, reply: FastifyReply) => {
      if (!demService.hasDem()) {
        return reply.code(404).send({
          error: 'Brak lokalnego pliku DEM (*.pmtiles) w server/data/.',
        });
      }

      const points = req.body?.points;
      if (!Array.isArray(points) || points.length === 0) {
        return reply.code(400).send({ error: 'Wymagana niepusta tablica points: [[lon, lat], ...].' });
      }

      if (points.length > 10_000) {
        return reply.code(400).send({ error: 'Maksymalnie 10 000 punktów w jednym zapytaniu.' });
      }

      const elevations = await demService.sampleBatch(points);
      const info = demService.getInfo();

      return {
        source: 'local-dem',
        demFile: info.filename,
        elevations,
      };
    }
  );

  // 3. Serwowanie kafelków PNG Terrarium z lokalnego DEM PMTiles dla maplibre-contour i hillshade
  app.get(
    '/tiles/dem/:z/:x/:y',
    async (req: FastifyRequest<{ Params: TileParams }>, reply: FastifyReply) => {
      if (!demService.hasDem()) {
        return reply.code(404).send({ error: 'Brak lokalnego pliku DEM.' });
      }

      const z = Number.parseInt(req.params.z, 10);
      const x = Number.parseInt(req.params.x, 10);
      const yRaw = req.params.y.replace(/\.png$/i, '');
      const y = Number.parseInt(yRaw, 10);

      if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || x < 0 || y < 0) {
        return reply.code(400).send({ error: 'Nieprawidłowe współrzędne kafelka z/x/y.' });
      }

      const pngBuffer = await demService.getRawTile(z, x, y);
      if (!pngBuffer) {
        return reply.code(404).send();
      }

      return reply
        .code(200)
        .header('Content-Type', 'image/png')
        .header('Cache-Control', 'public, max-age=86400')
        .send(pngBuffer);
    }
  );
}
