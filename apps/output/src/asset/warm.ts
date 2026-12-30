/** The live playlist's units, made ahead. */
import { glyphPaintersWanted, loadGlyphPainters } from '@ordo/renderer';
import { frameKey } from '@ordo/renderer/frame.ts';
import { UNIT_CACHE_BYTES, unitCache, unitsOfSlide, unitWork } from '@ordo/renderer/units.ts';
import { LOGICAL_WIDTH, type Slide } from '@ordo/domain';
import { RANK, type Steps } from '../lanes.ts';
import { prepareSlides } from '../prepare/index.ts';
import { unitJob } from '../prepare/units.ts';
import { fontEpoch } from './fonts.ts';
import { frameOf, jobHost, prepareJobOf } from './frames.ts';
import { lanes, push } from './lanes.ts';
import { post, state } from './state.ts';
import { endTurnWaits, turnWait } from './waits.ts';

const WARM_UNITS_KEY = 'warm units';
/** Warm-up stops once the unit cache holds this much (two thirds of it): the rest is the live, armed and late cues'. */
const WARM_UNITS_BYTES = Math.floor((UNIT_CACHE_BYTES * 2) / 3);

/** The warm-up's lane job queued or running and not cancelled (its number), 0 none. */
export let warmQueued = 0;
let warmSeq = 0;

/** Queue the warm-up (bulk: it starts once nothing interactive is queued or running). */
/** Start loading the glyph painters the slides' texts need (the WordArt painter), without waiting for it. */
export function warmPainters(slides: readonly { slide: Slide }[]): void {
  const objects: unknown[] = [];
  for (const s of slides) if (Array.isArray(s.slide?.objects)) objects.push(...s.slide.objects);
  if (glyphPaintersWanted(objects).length) void loadGlyphPainters(objects);
}

export function queueWarmUnits(): void {
  const w = state.warmList;
  if (!w || w.stopped || state.drawing.warm === false || warmQueued) return;
  const n = ++warmSeq;
  warmQueued = n;
  push(
    {
      key: WARM_UNITS_KEY,
      chain: WARM_UNITS_KEY,
      rank: RANK.bulk,
      gate: state.fonts$,
      run: async (s) => {
        try {
          await warmUnits(w, s);
        } finally {
          if (warmQueued === n) warmQueued = 0;
        }
      },
    },
    'warm',
  );
}

/** Stop the warm-up's lane job (it stops at its next turn); `queueWarmUnits` goes on from its slide. */
export function stopWarmUnits(): void {
  if (!warmQueued) return;
  warmQueued = 0;
  lanes.cancel([WARM_UNITS_KEY]);
  endTurnWaits([WARM_UNITS_KEY]);
}

/**
 * Make the units of the live playlist's slides, in cue order from the live cue, unpinned, until the unit cache
 * holds `WARM_UNITS_BYTES` (two thirds of it): after each slide, the nearer cues' units are used last, so they
 * are evicted last. A live job cancels this (`onJobMessage`) and it goes on from the slide it was at.
 */
async function warmUnits(w: NonNullable<typeof state.warmList>, steps: Steps): Promise<void> {
  const scale = state.width / LOGICAL_WIDTH;
  const full = () => unitCache.bytes('unit') >= WARM_UNITS_BYTES;
  /** Keys warmed so far, nearest cue first. */
  const kept: string[] = [];
  while (w.next < w.job.slides.length && state.warmList === w) {
    if (full()) {
      w.stopped = 'full';
      break;
    }
    const { cueIndex, slide, images: slideImages, fontScope } = w.job.slides[w.next]!;
    const host = jobHost(steps);
    unitJob(host, { stop: full, afterTurn: turnWait(WARM_UNITS_KEY) });
    // A raw slide is its own uncut one: a crowded slide is split here as its jobs split it (one key for every path).
    const fj = {
      slide,
      full: slide,
      look: w.job.look,
      images: slideImages,
      ...(fontScope ? { fontScope } : {}),
    };
    const split = frameOf(fj, scale);
    await prepareSlides(prepareJobOf(fj, split, scale, steps), host);
    const ready = await steps.slice(() => {
      const plan = unitsOfSlide(split ? split.direct : slide, scale, w.job.look);
      const have = plan.filter((u) => unitCache.has('unit', u.key));
      for (const u of have) kept.push(u.key);
      let made = have.length;
      let units = plan.length;
      if (split) {
        units++;
        const k = frameKey(split, fontEpoch, fontScope);
        if (unitCache.has('unit', k)) {
          made++;
          kept.push(k);
        }
      }
      for (let i = kept.length - 1; i >= 0; i--) unitCache.get('unit', kept[i]!);
      return { units, ready: made };
    }, 'warm-ready');
    w.next++;
    if (w.next >= w.job.slides.length) w.stopped = 'done';
    post({
      t: 'unitsWarmed',
      key: w.job.key,
      cueIndex,
      ...ready,
      ...(w.stopped ? { stopped: w.stopped } : {}),
      unitCacheBytes: unitCache.bytes('unit'),
      unitsMade: unitWork().made,
    });
  }
  if (w.stopped === 'full')
    post({
      t: 'unitsWarmed',
      key: w.job.key,
      cueIndex: w.job.slides[w.next]?.cueIndex ?? -1,
      units: 0,
      ready: 0,
      stopped: 'full',
      unitCacheBytes: unitCache.bytes('unit'),
      unitsMade: unitWork().made,
    });
}
