/** The diagnostics file and backups. Library process. */
import { APP_VERSION } from '@ordo/protocol';
import type { FastifyInstance } from 'fastify';
import JSZip from 'jszip';
import { stripTokens } from './librarysettings.ts';
import { redactor } from './enforce.ts';
import type { LibraryKit } from './libraryKit.ts';
import { routeFn, type LibraryApiCtx } from './routeKit.ts';

export function registerDiagnosticsRoutes(app: FastifyInstance, hub: LibraryApiCtx, kit: LibraryKit): void {
  const { lib, live, cfg } = hub;
  const route = routeFn(app, { paced: true });
  const { capabilitiesAnswer } = kit;

  route('GET', '/diagnostics/export', 'operate', 'full', 'filtered', async (_req, reply) => {
    const zip = new JSZip();
    const s = stripTokens(lib.getSettings());
    const d = await hub.liveDiag();
    // It goes to whoever helps with a problem, so what Booth does not have is not in it (design/34 §6).
    const redact = redactor(lib);
    const booths = lib.access.on ? lib.access.visible({ kind: 'pin' }, 'job') : undefined;
    const add = (name: string, text: string) => zip.file(name, redact(text));
    add('logs.ndjson', hub.ring.snapshot().join('\n'));
    if (d?.log) add('logs-live.ndjson', d.log.join('\n'));
    add('journal.json', JSON.stringify(d?.journal ?? 'the live process did not answer', null, 1));
    add('settings.json', JSON.stringify(s, null, 1));
    add('health.json', JSON.stringify(d?.health ?? {}, null, 1));
    add('capabilities.json', JSON.stringify(capabilitiesAnswer(), null, 1));
    add(
      'hub.json',
      JSON.stringify(
        {
          version: APP_VERSION,
          node: process.version,
          uptimeS: Math.round(process.uptime()),
          domain: cfg.domain,
          seq: d?.seq,
          mode: d?.mode ?? live.mode(),
          playlist: d?.playlist,
          sockets: d?.sockets,
          live: d?.extra,
          processes: hub.diagExtra?.(),
          jobs: hub.jobs.list(50).map((j) => ({
            id: j.id,
            kind: j.kind,
            state: j.state,
            // An error quotes the file: a person's own import keeps its reason to itself.
            error: j.error && booths && !booths.has(j.id) ? '[private]' : j.error,
            updatedAt: j.updatedAt,
          })),
          backups: (await hub.backups.list()).files.slice(0, 10),
          exportedAt: new Date().toISOString(),
        },
        null,
        1,
      ),
    );
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    reply.header(
      'Content-Disposition',
      `attachment; filename="ordo-diagnostics-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.zip"`,
    );
    reply.header('Cache-Control', 'no-store');
    return reply.type('application/zip').send(buf);
  });
  route('POST', '/backup/run', 'admin', 'full', 'none', async () => hub.backups.run());
  route('GET', '/backup/list', 'admin', 'full', 'none', async () => hub.backups.list());
}
