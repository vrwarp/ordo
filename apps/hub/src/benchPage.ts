import { existsSync } from 'node:fs';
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
 * constant read as an injected default (`HubConfig.benchPage`; ORDO_BENCH_PAGE=on|off for one hub) and tested both
 * ways. Deepen 2: the page also runs the slide raster part (`slides.page.ts`, in a worker of its own, with the hub's
 * sans-serif regular and bold faces, `/bench/font/regular|bold`) and the GPU-venue part (`gpu-venue.page.ts`, in a
 * worker, its live runs on canvases the page shows); the operator's Diagnostics page links to it when it is served.
 * On in 0.16.0 (owner 2026-12-21T08:24Z, after its e2e acceptance); ORDO_BENCH_PAGE=off takes it off one hub.
 */
export const BENCH_PAGE_ON = true;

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
<p>Keep this tab in front and the window on the screen it will drive. The measurement takes a few minutes (the
machine and its graphics, then slides drawn at 1080p and 4K, then the compositor's live runs); nothing is stored on
the hub. Download the result and send it to the tech team.</p>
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

/**
 * The faces the slide raster part draws with: a sans-serif regular and bold of the hub's computer (the first pair
 * found), the same bytes on every venue machine measured from this hub. None found: the page skips that part.
 */
export const BENCH_FONTS: readonly { regular: string; bold: string }[] = [
  {
    regular: '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    bold: '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  },
  { regular: '/usr/share/fonts/dejavu/DejaVuSans.ttf', bold: '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf' },
  { regular: 'C:\\Windows\\Fonts\\arial.ttf', bold: 'C:\\Windows\\Fonts\\arialbd.ttf' },
  {
    regular: '/System/Library/Fonts/Supplemental/Arial.ttf',
    bold: '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  },
];

/** The first pair of `fonts` whose both files exist. */
export function benchFonts(
  fonts: readonly { regular: string; bold: string }[] = BENCH_FONTS,
): { regular: string; bold: string } | undefined {
  return fonts.find((f) => existsSync(f.regular) && existsSync(f.bold));
}

/** A built script of the page (`dist/bench/<name>`), or a 404 when this hub was not built with it. */
async function script(dir: string, name: string): Promise<Buffer> {
  try {
    return await readFile(join(dir, name));
  } catch {
    throw notFound('The bench page was not built with this hub');
  }
}

/** Register the bench page's routes (operate, full sessions). */
export function registerBenchPage(
  app: FastifyInstance,
  dir: string = benchDir(),
  /** The faces of the slide part; null: none (the page skips that part). */
  fonts: { regular: string; bold: string } | null = benchFonts() ?? null,
): void {
  app.route({
    method: 'GET',
    url: '/bench/venue',
    config: { access: 'operate', cap: 'full', guard: 'none' },
    handler: async (_req, reply) =>
      reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(PAGE),
  });
  app.route({
    method: 'GET',
    url: '/bench/venue.css',
    config: { access: 'operate', cap: 'full', guard: 'none' },
    handler: async (_req, reply) =>
      reply.type('text/css; charset=utf-8').header('cache-control', 'no-cache').send(CSS),
  });
  // The page's script and the two parts it runs in workers of their own (slides.page.ts, gpu-venue.page.ts).
  for (const name of ['venue.js', 'slides.js', 'gpu-venue.js'])
    app.route({
      method: 'GET',
      url: `/bench/${name}`,
      config: { access: 'operate', cap: 'full', guard: 'none' },
      handler: async (_req, reply) =>
        reply
          .type('text/javascript; charset=utf-8')
          .header('cache-control', 'no-cache')
          .send(await script(dir, name)),
    });
  app.route({
    method: 'GET',
    url: '/bench/font/:face',
    config: { access: 'operate', cap: 'full', guard: 'none' },
    handler: async (req, reply) => {
      const face = (req.params as { face: string }).face;
      if (!fonts || (face !== 'regular' && face !== 'bold'))
        throw notFound('This hub has no face for the slide measurement');
      return reply
        .type('font/ttf')
        .header('cache-control', 'no-cache')
        .send(await readFile(fonts[face]));
    },
  });
}
