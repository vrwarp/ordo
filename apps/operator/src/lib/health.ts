import { type LiveState, decksOf, loopTitle } from '@ordo/domain';
import { FRAMES_OVER_NOTICE_ON } from '@ordo/domain/framesOverNotice.ts';
import type { OutputHealthEntry } from '@ordo/protocol';

export type Dot = 'green' | 'amber' | 'red' | 'grey';

/** "1 screen", "3 screens". */
export const screensText = (n: number) => `${n} screen${n === 1 ? '' : 's'}`;

/** Overall health dot for an output in the top bar. */
export function outputDot(h: OutputHealthEntry | undefined, now = Date.now()): Dot {
  if (!h?.connected) return 'red';
  if (now - h.lastSeen > 5000) return 'red';
  if (h.error || h.audio === 'lost' || h.armedOk === false) return 'red';
  if (h.cache.total > 0 && h.cache.ready < h.cache.total) return 'amber';
  if (h.bus === 'fallback') return 'amber';
  if (outputIssues(h).some((i) => i.level === 'warn')) return 'amber';
  return 'green';
}

export type HealthIssueId = 'fontMissing' | 'fontCoverage' | 'raster' | 'upload' | 'unitsLate' | 'framesOver';

/**
 * Something on an output that does not stop the service but should be looked at (design/27 §13, M7): a
 * `label` in plain words for the volunteer at the desk (what the audience may notice and whom to tell), and
 * a `detail` with the figures for the tech. `level` 'warn' (a performance alarm: the output's dot turns
 * amber and the top bar says it) or 'note' (fonts, late parts, and the performance alarms of a screen running
 * above 1080 (Q105.d): nothing to do during a service, so only the diagnostics view and the dot's tooltip list
 * it, for the tech to look at before the next one).
 */
export type HealthIssue = { id: HealthIssueId; level: 'warn' | 'note'; label: string; detail: string };

/** The outputs' unit cache (renderer `UNIT_CACHE_BYTES`; not imported: the renderer stays out of this bundle). */
const UNIT_CACHE_BYTES = 192 * 1024 * 1024;
const mb = (bytes: number) => Math.round(bytes / 1e6);
/** Raster p95 budget at 1080 and below (renderer `perfBudgets`; not imported, as above). */
const BUDGET_1080_RASTER_MS = 10;

const list = (xs: readonly string[], max = 6) =>
  xs.length > max ? `${xs.slice(0, max).join(', ')} and ${xs.length - max} more` : xs.join(', ');

/**
 * d/svc 7 (W46): "Slide 12 of 'Easter'" for cue `cue` of the live state: its playlist item's name (a presentation's
 * title) and its place among that item's cues; never the slide's text. Undefined when the state does not have it.
 */
export function cueWords(s: LiveState | undefined, cue: number): string | undefined {
  const c = s?.cues[cue];
  if (!s || !c) return undefined;
  let n = 0;
  for (const x of s.cues) {
    if (x.itemIndex !== c.itemIndex) continue;
    n++;
    if (x === c) break;
  }
  const item = s.resolved?.playlist.items[c.itemIndex];
  const title =
    item?.kind === 'loop'
      ? loopTitle(item, () => c.presentationId && s.resolved?.presentations[c.presentationId]?.title)
      : decksOf(item).map((d) => s.resolved?.presentations[d.presentationId]?.title)[0];
  return title ? `Slide ${n} of “${title}”` : `Slide ${n}`;
}

/**
 * The issues an output reports: missing fonts, characters no font has, and budget alarms. d/svc 7 (W46, with `state`,
 * `FRAMES_OVER_NOTICE_ON`): a slide too slow to draw while it is live.
 */
export function outputIssues(
  h: OutputHealthEntry | undefined,
  state?: LiveState,
  framesOverOn: boolean = FRAMES_OVER_NOTICE_ON,
): HealthIssue[] {
  if (!h?.connected) return [];
  const out: HealthIssue[] = [];
  // W46: design/29's table calls it critical; it is a warning here so the top bar shows it (its warnings), and only
  // while the cue that dropped the frame is live (the count is cumulative; the line does not stay all service).
  const fo = h.framesOverCue;
  if (framesOverOn && h.framesOver && fo !== undefined && state?.live === fo) {
    const words = cueWords(state, fo);
    if (words)
      out.push({
        id: 'framesOver',
        level: 'warn',
        label: `${words} was too slow to draw, so a simpler version of it is shown.`,
        detail: `${h.framesOver} frame${h.framesOver === 1 ? '' : 's'} missed the time budget on this screen; the slide keeps the part it draws immediately. A simpler slide (fewer images or effects) draws in time.`,
      });
  }
  if (h.fontFallbacks?.length)
    out.push({
      id: 'fontMissing',
      level: 'note',
      label: 'A font is missing on this screen, so some text looks different. Tell the tech team.',
      detail: `Not loaded here: ${list(h.fontFallbacks)}. Text in these fonts is drawn in a fallback font. Upload the font in Library → Fonts or check that the screen’s cache is complete.`,
    });
  const fc = h.fontCoverage;
  if (fc?.count)
    out.push({
      id: 'fontCoverage',
      level: 'note',
      label: 'Some letters or symbols are not in any font, so they may look different or show as boxes.',
      detail: `${fc.count} character${fc.count === 1 ? '' : 's'} missing from this screen’s fonts: ${[...fc.chars].join(' ')}${fc.count > [...fc.chars].length ? ' …' : ''} (scripts: ${fc.scripts.join(', ')}). This computer’s own fonts draw them. Upload a font that includes them.`,
    });
  // W49 (design 29 §3, decided 2026-11-13): a GO never waits for drawing, so a slide shown before its slow parts
  // were ready showed them a moment later (they faded in). Nothing to do during a service.
  if (h.unitsLate)
    out.push({
      id: 'unitsLate',
      level: 'note',
      label: `Parts of ${h.unitsLate} slide${h.unitsLate === 1 ? '' : 's'} appeared a moment late on this screen.`,
      detail: `${h.unitsMade ?? 0} parts prepared ahead on this screen; ${h.unitsLate} slide${h.unitsLate === 1 ? '' : 's'} shown before all parts were ready, and the rest faded in. Unit cache: ${mb(h.unitCacheBytes ?? 0)} MB of ${mb(UNIT_CACHE_BYTES)} MB.`,
    });
  const alarms = new Set(h.alarms ?? []);
  const b = h.budgets;
  // Q105.d: a screen running above 1080 (its raster budget is past the 1080 one, `perfBudgets` in the renderer) was
  // set up that way on purpose (?res=): its alarms are notes for the diagnostics view, not the top bar or the dot.
  // Without budgets (an older output) they stay alarms. (A size only a few rows above 1080 rounds to the 1080 budget
  // and stays an alarm: no real screen has it.)
  const above1080 = (b?.rasterP95Ms ?? 0) > BUDGET_1080_RASTER_MS;
  const level = above1080 ? 'note' : 'warn';
  const why = above1080
    ? ' This screen runs above 1080, so this is listed here only, not in the top bar.'
    : '';
  if (alarms.has('raster'))
    out.push({
      id: 'raster',
      level,
      label: 'This computer is slow to prepare slides, so a slide may appear a moment late.',
      detail: `Slide drawing p50 ${alarmed(h)?.p50 ?? '?'} ms, p95 ${alarmed(h)?.p95 ?? '?'} ms over the last ${alarmed(h)?.n ?? '?'} slides${h.rasterHeavy ? ` whose content fits the budget (${h.rasterHeavy} more are past it by their content, such as large traced decorations, and not counted: p95 ${h.rasterMs?.p95 ?? '?'} ms with them)` : ''}; target p95 ≤ ${b?.rasterP95Ms ?? '?'} ms. Check the computer’s power plan and close other heavy apps.${why}`,
    });
  if (alarms.has('upload'))
    out.push({
      id: 'upload',
      level,
      label: 'This computer is slow to send new slides to the screen, so motion may stutter at a change.',
      detail: `Texture upload in strips up to ${h.uploadMs ?? '?'} ms in one frame over the last minute; target ≤ ${b?.uploadMs ?? '?'} ms.${wholeText(h)} Check the computer’s power plan and close other heavy apps.${why}`,
    });
  return out;
}

/** The top bar's lines: each enabled output's warnings (never its notes, which are the diagnostics view's). */
export function topBarNotes(
  outputs: readonly { id: string; name: string }[],
  health: Record<string, OutputHealthEntry | undefined>,
  state?: LiveState,
): string[] {
  return outputs.flatMap((o) =>
    outputIssues(health[o.id], state)
      .filter((i) => i.level === 'warn')
      .map((i) => `${o.name}: ${i.label}`),
  );
}

/** The raster figures the alarm read: the slides whose content fits the budget when some do not, else all. */
function alarmed(h: OutputHealthEntry): OutputHealthEntry['rasterMs'] {
  return h.rasterAlarmMs ?? h.rasterMs;
}

/** Whole uploads made by design (a refresh, recovery after a GPU reset), for an upload detail. */
function wholeText(h: OutputHealthEntry): string {
  const w = h.wholeUploads;
  return w?.count
    ? ` Apart from these, ${w.count} frame${w.count === 1 ? '' : 's'} uploaded the entire screen at once (a redrawn slide or recovery after a GPU reset), up to ${w.maxMs} ms in the last minute; this is by design and not counted.`
    : '';
}

/** "p50 / p95 ms" of slide drawing, or a dash. */
export function rasterText(h: OutputHealthEntry | undefined): string {
  const r = h?.rasterMs;
  return r ? `${r.p50} / ${r.p95} ms` : '—';
}

/** Per-output arm marker for a cue: grey (not armed), amber (arming), green (armed), red (failed). */
export function armDot(h: OutputHealthEntry | undefined, cueIndex: number, state: LiveState): Dot {
  if (!h?.connected) return 'grey';
  if (h.armed === cueIndex) {
    if (h.armedOk === false) return 'red';
    if (h.armedOk === true) return 'green';
    return 'amber';
  }
  if (h.live === cueIndex && state.live === cueIndex) return 'green';
  if (state.armed === cueIndex) return 'amber';
  return 'grey';
}

/** Whether an output is still waiting to show the live cue (GO on an unarmed slide). */
export function waitingForLive(h: OutputHealthEntry | undefined, state: LiveState): boolean {
  if (!h || !h.connected || state.live === undefined) return false;
  return h.live !== state.live;
}

/** Minimum cache progress across windows (the operator's own fill counts as one window). */
export function cacheSummary(
  entries: OutputHealthEntry[],
  own?: { ready: number; total: number },
): { ready: number; total: number; frac: number } {
  let worst = own && own.total > 0 ? own.ready / own.total : 1;
  let ready = own?.ready ?? 0;
  let total = own?.total ?? 0;
  for (const h of entries) {
    if (!h.connected || h.cache.total === 0) continue;
    const f = h.cache.ready / h.cache.total;
    if (f < worst) {
      worst = f;
      ready = h.cache.ready;
      total = h.cache.total;
    }
  }
  return { ready, total, frac: worst };
}

/** One line for the screens list: what an operator needs to know; `dotTitle` has the figures. */
export function screenStatus(h: OutputHealthEntry | undefined): string {
  if (!h?.connected) return h?.error ? `Not open · ${h.error}` : 'Not open';
  const parts = ['Connected'];
  if (h.cache.total > 0 && h.cache.ready < h.cache.total)
    parts.push(`getting files ${h.cache.ready} of ${h.cache.total}`);
  if (h.gpuLost) parts.push('graphics restarted');
  if (h.error) parts.push(h.error);
  return [
    ...parts,
    ...outputIssues(h)
      .filter((i) => i.level === 'warn')
      .map((i) => i.label),
  ].join(' · ');
}

export function dotTitle(h: OutputHealthEntry | undefined, name: string): string {
  // A closed window has no figures to report: its zeros would read as a measurement.
  if (!h || !h.connected)
    return [`${name}: not connected`, h?.error ? `error: ${h.error}` : ''].filter(Boolean).join('\n');
  return [
    `${name}: connected${h.bus ? ` via ${h.bus}` : ''}`,
    `frames ${h.presented}, missed ${h.missed}, long tasks ${h.longTasks}, late flips ${h.lateFlips ?? 0}`,
    `cache ${h.cache.ready}/${h.cache.total}`,
    h.fps !== undefined ? `fps ${h.fps.toFixed(1)}` : '',
    h.gpuLost ? `GPU lost ${h.gpuLost}×` : '',
    h.videoDropped ? `video dropped ${h.videoDropped}` : '',
    h.unitsMade || h.unitsLate
      ? `units made ${h.unitsMade ?? 0}, slides with late parts ${h.unitsLate ?? 0}, unit cache ${mb(h.unitCacheBytes ?? 0)} MB`
      : '',
    h.audio ? `audio ${h.audio}` : '',
    h.error ? `error: ${h.error}` : '',
    ...outputIssues(h).map((i) => i.label),
  ]
    .filter(Boolean)
    .join('\n');
}

export type CacheIntegrity = {
  outputId: string;
  name: string;
  ready: number;
  total: number;
  /** Files of the live manifest this window does not hold yet (or failed to fetch). */
  missing: number;
  /** Not connected or not reporting: nothing can be said about its cache. */
  unknown: boolean;
};

/**
 * Cache integrity per output window (prd/08 "A cache integrity check runs at Launch"): compares
 * what each window reports against the manifest size the hub gave it. Only outputs in `outputs` (the
 * enabled ones) are checked; the stage window has no media to cache but reports fonts the same way.
 */
export function cacheIntegrity(
  outputs: { id: string; name: string }[],
  health: Record<string, OutputHealthEntry | undefined>,
): CacheIntegrity[] {
  return outputs.map((o) => {
    const h = health[o.id];
    if (!h?.connected) return { outputId: o.id, name: o.name, ready: 0, total: 0, missing: 0, unknown: true };
    const missing = Math.max(0, h.cache.total - h.cache.ready);
    return {
      outputId: o.id,
      name: o.name,
      ready: h.cache.ready,
      total: h.cache.total,
      missing,
      unknown: false,
    };
  });
}

/** True once every window has reported and none is still filling (ready = total). */
export function cacheSettled(rows: CacheIntegrity[]): boolean {
  return rows.every((r) => !r.unknown && r.missing === 0);
}

/**
 * Operator-facing summary of a cache check, or null when every window holds the whole manifest:
 * "3 files are not on Audience 1 yet, Lobby does not answer".
 */
export function cacheIntegrityMessage(rows: CacheIntegrity[]): string | null {
  const parts: string[] = [];
  for (const r of rows) {
    if (r.unknown) parts.push(`${r.name} does not answer`);
    else if (r.missing > 0)
      parts.push(`${r.missing} file${r.missing === 1 ? ' is' : 's are'} not on ${r.name} yet`);
  }
  return parts.length ? parts.join(', ') : null;
}

/**
 * Decides when a cache check after Launch is over: every window holds the whole manifest, or no window's
 * numbers have moved for `settleMs` (`unknownMs` for a window that has not reported yet, since launching
 * and connecting takes a few seconds), or `timeoutMs` has passed since the launch.
 */
export class CacheCheckTracker {
  private last = new Map<string, { key: string; at: number }>();
  private readonly started: number;
  private readonly opts: { settleMs: number; unknownMs: number; timeoutMs: number };
  constructor(
    started: number,
    opts: { settleMs: number; unknownMs: number; timeoutMs: number } = {
      settleMs: 5000,
      unknownMs: 15_000,
      timeoutMs: 60_000,
    },
  ) {
    this.started = started;
    this.opts = opts;
  }

  /** Feed the latest rows; true when the check should report now. */
  update(rows: CacheIntegrity[], now: number): boolean {
    if (cacheSettled(rows)) return true;
    if (now - this.started >= this.opts.timeoutMs) return true;
    let moving = false;
    for (const r of rows) {
      const key = r.unknown ? 'unknown' : `${r.ready}/${r.total}`;
      let prev = this.last.get(r.outputId);
      if (!prev || prev.key !== key) {
        prev = { key, at: now };
        this.last.set(r.outputId, prev);
      }
      if (r.unknown || r.missing > 0) {
        const limit = r.unknown ? this.opts.unknownMs : this.opts.settleMs;
        if (now - prev.at < limit) moving = true;
      }
    }
    return !moving;
  }
}
