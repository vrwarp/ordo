import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { notFound } from './errors.ts';

/**
 * d/svc item 11 (0.16.0 track RB): a bench page served by the hub. design/14 "Measuring on venue machines" needed
 * Node, pnpm and a checkout on each venue machine to run `bench:venue`. On: the hub serves `GET /bench/venue`, a page
 * that runs the same browser part (`packages/renderer/bench/venue.page.ts`: machine, display, WebGPU adapter, upload,
 * five-layer pass) in the venue's own Chrome and offers the JSON as a download; its script is bundled into the hub's
 * dist (`dist/bench/venue.js`, build.mjs), never the operator's (its bundle and the editor quota are unchanged).
 * Operate sessions only (the hub is public, ADR 0010: nothing here is reachable unauthenticated); the operator's
 * security headers (`script-src 'self'`, no inline script). Off: no route, no assets (0.15.0). A compile-time
 * constant read as an injected default (`HubConfig.benchPage`, tests only) and tested both ways. Off in this draft
 * until its e2e acceptance (the slide raster and GPU-venue parts are not in the page yet).
 */
export const BENCH_PAGE_ON = false;

/** The page's mark (tests and the e2e find it). */
export const BENCH_PAGE_MARK = 'data-ordo-bench="venue"';

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Measure this computer · ordo</title>
<link rel="stylesheet" href="/bench/venue.css">
</head>
<body ${BENCH_PAGE_MARK}>
<main>
<h1>Measure this computer</h1>
<p>Keep this tab in front and the window on the screen it will drive. The measurement takes about a minute; nothing is
stored on the hub. Download the result and send it to the tech team.</p>
<p><button id="run" type="button">Measure</button> <a id="save" hidden download="venue.json">Download the result</a></p>
<pre id="out" aria-live="polite"></pre>
</main>
<script type="module" src="/bench/venue.js"></script>
</body>
</html>
`;

const CSS = `body{font:15px system-ui,sans-serif;margin:24px;max-width:760px;background:#fff;color:#111}
@media (prefers-color-scheme:dark){body{background:#111;color:#eee}}
pre{white-space:pre-wrap;background:rgba(127,127,127,.12);padding:12px;border-radius:6px}
button{font:inherit;padding:6px 14px}`;

/** Where build.mjs writes the page's script: `dist/bench/venue.js`, next to the hub's bundle. */
export function benchDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), 'bench');
}

/** Register the bench page's routes (operate, full sessions). */
export function registerBenchPage(app: FastifyInstance, dir: string = benchDir()): void {
  app.route({
    method: 'GET',
    url: '/bench/venue',
    config: { access: 'operate', cap: 'full' },
    handler: async (_req, reply) =>
      reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(PAGE),
  });
  app.route({
    method: 'GET',
    url: '/bench/venue.css',
    config: { access: 'operate', cap: 'full' },
    handler: async (_req, reply) =>
      reply.type('text/css; charset=utf-8').header('cache-control', 'no-cache').send(CSS),
  });
  app.route({
    method: 'GET',
    url: '/bench/venue.js',
    config: { access: 'operate', cap: 'full' },
    handler: async (_req, reply) => {
      let js: Buffer;
      try {
        js = await readFile(join(dir, 'venue.js'));
      } catch {
        throw notFound('The bench page was not built with this hub');
      }
      return reply.type('text/javascript; charset=utf-8').header('cache-control', 'no-cache').send(js);
    },
  });
}
