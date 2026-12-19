/**
 * d/svc item 11: the hub's bench page (`GET /bench/venue`, apps/hub/src/benchPage.ts). It loads the venue bench's
 * browser part (packages/renderer/bench/venue.page.ts, which sets `window.__venue`) and runs it on a button, or at once
 * with `?quick=1` (a short run; `&headless=1` skips the frame-interval run, which needs a visible window). The report
 * is shown with design/14's summary line and offered as a JSON download; `window.__report` holds it for the e2e.
 */
import '../../../packages/renderer/bench/venue.page.ts';
import type { VenuePageReport } from '../../../packages/renderer/bench/venue.page.ts';

type Run = (measureFrames: boolean, runs: number) => Promise<VenuePageReport>;
const w = window as unknown as { __venue: Run; __report?: VenuePageReport };
const q = new URLSearchParams(location.search);
const out = document.getElementById('out')!;
const save = document.getElementById('save') as HTMLAnchorElement;
const button = document.getElementById('run') as HTMLButtonElement;

function summary(r: VenuePageReport): string {
  const g = r.gpu;
  const at = (n: number) => g.sizes.find((s) => s.width === n);
  const f = (x: number | undefined) => (x === undefined ? '-' : x.toFixed(2));
  return [
    `${r.machine.cores} cores, ${r.machine.deviceMemoryGB ?? '?'} GB, screen ${r.machine.screen.width}x${r.machine.screen.height}@${r.machine.screen.devicePixelRatio}`,
    g.available
      ? `WebGPU ${g.adapter?.vendor ?? '?'} ${g.adapter?.architecture ?? ''}${g.isFallbackAdapter ? ' (fallback)' : ''}; upload 1080 p95 ${f(at(1920)?.uploadDoneMs.p95)} ms, 4K p95 ${f(at(3840)?.uploadDoneMs.p95)} ms; compose 1080 p95 ${f(at(1920)?.composeGpuMs?.p95)} ms`
      : `no WebGPU (${g.error ?? 'unavailable'})`,
  ].join('\n');
}

async function run(): Promise<void> {
  if (document.hidden) {
    out.textContent = 'Bring this tab to the front first: a hidden tab is not measured.';
    return;
  }
  button.disabled = true;
  out.textContent = 'Measuring…';
  try {
    const quick = q.get('quick') === '1';
    const r = await w.__venue(q.get('headless') !== '1', quick ? 3 : 20);
    w.__report = r;
    out.textContent = summary(r);
    const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
    save.href = URL.createObjectURL(blob);
    save.hidden = false;
  } catch (e) {
    out.textContent = `The measurement stopped: ${(e as Error).message}`;
  } finally {
    button.disabled = false;
  }
}

button.addEventListener('click', () => void run());
if (q.get('quick') === '1') void run();
