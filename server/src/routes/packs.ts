import fs from 'node:fs';
import fsp from 'node:fs/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { LocalDemService } from '../services/demService.js';
import {
  getLanAddresses,
  PackService,
  type ExportPackInput,
} from '../services/packService.js';

export async function registerPackRoutes(
  app: FastifyInstance,
  dataDir: string,
  demService: LocalDemService
) {
  const packService = new PackService(dataDir, demService);

  // 1. Lokalny adres IPv4 serwera w sieci Wi-Fi (do generowania kodu QR w Etapie 6D)
  app.get('/api/packs/network', async (req: FastifyRequest) => {
    const port = req.socket.localPort || Number(process.env.PORT ?? 3001);
    const candidates = getLanAddresses();
    const primary = candidates[0]?.ip ?? '127.0.0.1';

    return {
      ip: primary,
      port,
      baseUrl: `http://${primary}:${port}`,
      addresses: candidates.map((c) => ({ ip: c.ip, interface: c.name })),
    };
  });

  // 2. Lista wygenerowanych paczek .mapack
  app.get('/api/packs', async () => {
    const packs = await packService.listPacks();
    return {
      exporting: packService.isExporting(),
      packs,
    };
  });

  // 3. Eksport nowego regionu do pliku .mapack
  app.post(
    '/api/packs/export',
    async (req: FastifyRequest<{ Body: ExportPackInput }>, reply: FastifyReply) => {
      if (packService.isExporting()) {
        return reply
          .code(409)
          .send({ error: 'Trwa już eksport innej paczki. Poczekaj na jego zakończenie.' });
      }

      try {
        const result = await packService.exportPack(req.body);
        return reply.code(201).send(result);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Nie udało się wyeksportować paczki.';
        return reply.code(400).send({ error: message });
      }
    }
  );

  // 4. Pobieranie gotowego pliku .mapack
  app.get(
    '/api/packs/:name',
    async (req: FastifyRequest<{ Params: { name: string } }>, reply: FastifyReply) => {
      const resolved = packService.resolvePackPath(req.params.name);
      if (!resolved) {
        return reply.code(400).send({ error: 'Nieprawidłowa nazwa paczki .mapack.' });
      }

      let stat: fs.Stats;
      try {
        stat = await fsp.stat(resolved.filePath);
      } catch {
        return reply.code(404).send({ error: 'Nie znaleziono paczki .mapack.' });
      }

      return reply
        .code(200)
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Length', stat.size)
        .header('Content-Disposition', `attachment; filename="${resolved.fileName}"`)
        .send(fs.createReadStream(resolved.filePath));
    }
  );

  // 5. Usuwanie paczki .mapack
  app.delete(
    '/api/packs/:name',
    async (req: FastifyRequest<{ Params: { name: string } }>, reply: FastifyReply) => {
      try {
        const deletedName = await packService.deletePack(req.params.name);
        if (!deletedName) {
          return reply.code(400).send({ error: 'Nieprawidłowa nazwa paczki .mapack.' });
        }
        return reply.code(200).send({ deleted: true, fileName: deletedName });
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code === 'ENOENT') {
          return reply.code(404).send({ error: 'Nie znaleziono paczki .mapack.' });
        }
        throw err;
      }
    }
  );
}
