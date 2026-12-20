/**
 * d/svc item 11: the hub's bench page (`GET /bench/venue`, apps/hub/src/benchPage.ts). It runs three parts of the venue
 * bench in this Chrome, one after another, on a button, or at once with `?quick=1` (short runs; `&headless=1` skips
 * every run that needs a visible window: the frame intervals and the compositor's live runs):
 * 1. the machine and its graphics (packages/renderer/bench/venue.page.ts, which sets `window.__venue`);
 * 2. slides drawn at 1080p and 4K as the asset worker draws them (slides.page.ts, in a worker: `/bench/slides.js`),
 *    with the hub's sans-serif faces (`/bench/font/regular|bold`; none on the hub: the part is skipped and says so);
 * 3. the compositor (gpu-venue.page.ts, in a worker: `/bench/gpu-venue.js`): strips, sprites, the replace path and
 *    its live runs, on canvases this page shows (one in front per run).
 * The report is shown with design/14's summary lines and offered as one JSON download; `window.__report` holds it for
 * the e2e. A part that fails says why in its line; the others still run.
 */
import '../../../packages/renderer/bench/venue.page.ts';
import type { VenueReport } from '../../../packages/renderer/bench/gpu-venue.page.ts';
import type { SlidesReport } from '../../../packages/renderer/bench/slides.page.ts';
import type { VenuePageReport } from '../../../packages/renderer/bench/venue.page.ts';

type Run = (measureFrames: boolean, runs: number) => Promise<VenuePageReport>;
/** One part's result, or why it has none. */
type Part<T> = { report: T } | { error: string };
export type BenchPageReport = {
  venue: Part<VenuePageReport>;
  slides: Part<SlidesReport>;
  gpuVenue: Part<VenueReport>;
};
const w = window as unknown as { __venue: Run; __report?: BenchPageReport };
const q = new URLSearchParams(location.search);
const out = document.getElementById('out')!;
const save = document.getElementById('save') as HTMLAnchorElement;
const button = document.getElementById('run') as HTMLButtonElement;

const f = (x: number | undefined) => (x === undefined ? '-' : x.toFixed(2));

function venueLine(r: VenuePageReport): string {
  const g = r.gpu;
  const at = (n: number) => g.sizes.find((s) => s.width === n);
  return [
    `${r.machine.cores} cores, ${r.machine.deviceMemoryGB ?? '?'} GB, screen ${r.machine.screen.width}x${r.machine.screen.height}@${r.machine.screen.devicePixelRatio}`,
    g.available
      ? `WebGPU ${g.adapter?.vendor ?? '?'} ${g.adapter?.architecture ?? ''}${g.isFallbackAdapter ? ' (fallback)' : ''}; upload 1080 p95 ${f(at(1920)?.uploadDoneMs.p95)} ms, 4K p95 ${f(at(3840)?.uploadDoneMs.p95)} ms; compose 1080 p95 ${f(at(1920)?.composeGpuMs?.p95)} ms`
      : `no WebGPU (${g.error ?? 'unavailable'})`,
  ].join('\n');
}

function slidesLine(r: SlidesReport): string {
  const worst = (width: number) => {
    const rows = r.rows.filter((x) => x.width === width);
    const top = rows.reduce<(typeof rows)[number] | undefined>(
      (a, b) => (a && a.raster.p95 >= b.raster.p95 ? a : b),
      undefined,
    );
    return top ? `${f(top.raster.p95)} ms (${top.kind})` : '-';
  };
  return `slides (${r.rows.length} rows): slowest raster p95 at 1080p ${worst(1920)}, at 4K ${worst(3840)}`;
}

function gpuLine(r: VenueReport): string {
  return `compositor: ${r.adapter.vendor ?? '?'} ${r.adapter.architecture ?? ''}${r.adapter.isFallbackAdapter ? ' (fallback)' : ''}, ${r.sizes.length} sizes measured`;
}

/** Run a part's worker script with `msg` (and `transfer`); its `{ ok, report | error }` answer. */
function inWorker<T>(
  url: string,
  msg: unknown,
  transfer: Transferable[] = [],
  onLive?: (i: number) => void,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const wk = new Worker(url);
    wk.onmessage = (e: MessageEvent<{ ok?: boolean; report?: T; error?: string; live?: number }>) => {
      if (e.data.live !== undefined) {
        onLive?.(e.data.live);
        return;
      }
      wk.terminate();
      if (e.data.ok) resolve(e.data.report!);
      else reject(new Error(e.data.error ?? 'the part stopped'));
    };
    wk.onerror = (e) => {
      wk.terminate();
      reject(new Error(e.message || 'the part could not start'));
    };
    wk.postMessage(msg, transfer);
  });
}

async function part<T>(run: () => Promise<T>): Promise<Part<T>> {
  try {
    return { report: await run() };
  } catch (e) {
    return {
      error: String((e as Error)?.message ?? e)
        .split('\n')[0]!
        .slice(0, 300),
    };
  }
}

async function slides(quick: boolean): Promise<SlidesReport> {
  const face = async (name: string) => {
    const r = await fetch(`/bench/font/${name}`);
    if (!r.ok) throw new Error('skipped: the hub has no sans-serif face to draw the slides with');
    return r.arrayBuffer();
  };
  const [regular, bold] = await Promise.all([face('regular'), face('bold')]);
  return inWorker<SlidesReport>(
    '/bench/slides.js',
    { regular, bold, iterations: quick ? 3 : 20, sizes: [1920, 3840] },
    [regular, bold],
  );
}

async function gpuVenue(liveSeconds: number): Promise<VenueReport> {
  // A shown canvas per live run (1080p and 4K, without strips and with), transferred as the output transfers its
  // canvas to its render worker: the live frames are presented and paced by the display.
  const shown: HTMLCanvasElement[] = [];
  const canvases: OffscreenCanvas[] = [];
  if (liveSeconds > 0)
    for (const [cw, ch] of [
      [1920, 1080],
      [1920, 1080],
      [3840, 2160],
      [3840, 2160],
    ] as const) {
      const el = document.createElement('canvas');
      el.width = cw;
      el.height = ch;
      el.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;';
      document.body.appendChild(el);
      shown.push(el);
      canvases.push(el.transferControlToOffscreen());
    }
  try {
    return await inWorker<VenueReport>('/bench/gpu-venue.js', { liveSeconds, canvases }, canvases, (i) =>
      shown.forEach((el, k) => {
        el.style.zIndex = k === i ? '2' : '1';
      }),
    );
  } finally {
    for (const el of shown) el.remove();
  }
}

function line<T>(name: string, p: Part<T>, ok: (r: T) => string): string {
  return 'report' in p ? ok(p.report) : `${name}: ${p.error}`;
}

async function run(): Promise<void> {
  if (document.hidden) {
    out.textContent = 'Bring this tab to the front first: a hidden tab is not measured.';
    return;
  }
  button.disabled = true;
  save.hidden = true;
  const quick = q.get('quick') === '1';
  const headless = q.get('headless') === '1';
  const lines: string[] = [];
  const say = (s: string) => {
    out.textContent = [...lines, s].join('\n');
  };
  try {
    say('Measuring the machine and its graphics…');
    const venue = await part(() => w.__venue(!headless, quick ? 3 : 20));
    lines.push(line('machine', venue, venueLine));
    say('Drawing slides at 1080p and 4K…');
    const sl = await part(() => slides(quick));
    lines.push(line('slides', sl, slidesLine));
    say('Measuring the compositor…');
    const gv = await part(() => gpuVenue(headless ? 0 : quick ? 2 : 8));
    lines.push(line('compositor', gv, gpuLine));
    const r: BenchPageReport = { venue, slides: sl, gpuVenue: gv };
    w.__report = r;
    out.textContent = lines.join('\n');
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    save.href = URL.createObjectURL(blob);
    save.hidden = false;
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', () => void run());
if (q.get('quick') === '1') void run();
