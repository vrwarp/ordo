/** Units made after a slide was drawn without them. */
import { frameKey } from '@ordo/renderer/frame.ts';
import { unitCache, unitsOfSlide, unitUnmade } from '@ordo/renderer/units.ts';
import { LOGICAL_WIDTH, type Slide } from '@ordo/domain';
import { LATE_UNIT, REFRESH_FADE_MS } from '../late.ts';
import { RANK, type Steps } from '../lanes.ts';
import { prepareSlides } from '../prepare/index.ts';
import { holdInto, holdKeys, type UnitHold, unitJob } from '../prepare/units.ts';
import { fontEpoch } from './fonts.ts';
import { frameOf, jobHost, prepare, prepareJobOf } from './frames.ts';
import { push } from './lanes.ts';
import { post, state, type SlideJob } from './state.ts';
import { heldSeq, keepUnits, lateJobs, lateKey, turnWait, type LateJob } from './waits.ts';

/** What a draw cut without rule (e) was: its direct part, the frame key of its split and whether the draw copied it. */
export type Approx = { slide: Slide; frame?: string; copied: boolean };
/** Drop a late job from `lateJobs` (its lane job is cancelled by the caller): the hold it owns is let go. */
export function dropLate(slideKey: string, late: LateJob): void {
  if (lateJobs.get(slideKey) === late) lateJobs.delete(slideKey);
  if (late.owns) {
    late.owns = false;
    late.hold.release();
  }
}
/**
 * Rounds of making one lane job of a late job takes at most (each bounded by `UNIT_WAIT_MS`). While its last round
 * made one of its parts (or found one unmakeable, or a draw added some), the late job goes on in a new lane job,
 * after the late work queued meanwhile (the slide's parts are never left unmade because rounds ran out: repair 3);
 * a round that made none of them ends it. Units it makes again that are not its parts (evicted after it made them)
 * never count (repair 4): so it goes on at most once per part, and every round makes one or ends it.
 */
const LATE_ROUNDS = 4;

/**
 * One lane job of `late` (see `LateJob`): make its parts in rounds, pinned into its hold, reporting them with
 * `unitsReady` at most once per `REFRESH_FADE_MS` while some remain and after each round, a part found unmakeable
 * as one drawn differently now (renderer units.ts `unitUnmade`: a decoration is then drawn directly). Its last
 * report says `ended` (all made, a round that made none of its parts, stopped, or an error; `left` the parts it did
 * not make), so the link never waits for parts no job makes. A cancelled or replaced job reports nothing. None with
 * `?late=next`: the slide's next draw copies them.
 */
async function lateUnits(job: SlideJob, late: LateJob, scale: number, steps: Steps): Promise<void> {
  // Woken by its cancel (`lateKey`), as its unit turns are; never hurried.
  const host = jobHost(steps, lateKey(job.key));
  late.host = host;
  const fade = (state.drawing.late ?? LATE_UNIT) === 'fade';
  const { outstanding } = late;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Report the parts ready since the last report; `end`: the late job's last report, also with none. */
  const flush = (end = false) => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    if (late.ended || steps.cancelled) return;
    // Those made meanwhile by another job (an arm, the warm-up) are ready too, and one that could not be made
    // is drawn differently now.
    for (const k of outstanding)
      if (unitCache.has('unit', k) || unitUnmade(k)) {
        outstanding.delete(k);
        late.fresh.push(k);
      }
    const last = end || !outstanding.size;
    if (!late.fresh.length && !last) return;
    late.ended = last;
    if (fade)
      post({
        t: 'unitsReady',
        layer: job.layer,
        slideKey: job.key,
        keys: late.fresh,
        left: outstanding.size,
        ...(last ? { ended: true as const } : {}),
        ...(last && late.stopped && outstanding.size ? { stopped: true as const } : {}),
      });
    late.fresh = [];
    late.last = performance.now();
  };
  unitJob(host, {
    // Stopped (its slide left the screen): the unit it is making is abandoned at its next turn.
    stop: () => late.stopped,
    // A unit whose making failed is not tried again by its late job (one failing slowly would use up each round).
    skip: (k) => unitUnmade(k),
    onUnit: (k) => {
      if (late.ended || !outstanding.delete(k)) return;
      late.fresh.push(k);
      const since = performance.now() - late.last;
      if (!outstanding.size || since >= REFRESH_FADE_MS) flush();
      else timer ??= setTimeout(() => flush(), REFRESH_FADE_MS - since);
    },
    afterTurn: turnWait(lateKey(job.key)),
  });
  /**
   * The parts of the whole split, for a late job whose parts were those of a draw cut without rule (e): the frame
   * and the units of the direct part with it replace those of the cut draw (`late.approx`), the parts left out of
   * the draw for another reason stay. A frame the draw did not copy and that is in the cache is reported now, so
   * the slide is drawn again with it. True when the parts changed. A turn of the lane's of its own (the split is
   * worked out here for the first time: the slide's planning is a turn of the same size).
   */
  const replan = (): Promise<boolean> => steps.slice(replanned, 'replan');
  const replanned = (): boolean => {
    const was = late.approx;
    late.approx = undefined;
    if (!was) return false;
    const split = frameOf(job, scale);
    const slide = split ? split.direct : job.slide;
    if (!slide) return false;
    const have = (k: string) => unitCache.has('unit', k) || unitUnmade(k);
    const fk = split ? frameKey(split, fontEpoch, job.fontScope) : undefined;
    const want = new Set<string>();
    if (fk && !have(fk)) want.add(fk);
    // Track G: the whole split's units already made (a stand-in's parts its job made after it, `fromStandIn`); its
    // frame is reported below as before.
    const made = new Set<string>();
    for (const u of unitsOfSlide(slide, scale, job.look))
      if (u.of !== 'prepared') (have(u.key) ? made : want).add(u.key);
    // Those the cut draw asked for and the whole split does not: the objects below the direct part are the frame's.
    const old = new Set<string>(was.frame ? [was.frame] : []);
    for (const u of unitsOfSlide(was.slide, scale, job.look)) if (u.of !== 'prepared') old.add(u.key);
    let changed = false;
    for (const k of old)
      if (outstanding.has(k) && !want.has(k)) {
        outstanding.delete(k);
        // Track G: a part the stand-in drew as its legacy copy and its job made since is reported, so the re-draw
        // copies it (0.14.0's late jobs drop it with the parts the whole split leaves to the frame).
        if (late.fromStandIn && made.has(k) && !late.fresh.includes(k)) late.fresh.push(k);
        changed = true;
      }
    for (const k of want)
      if (!outstanding.has(k)) {
        outstanding.add(k);
        changed = true;
      }
    if (fk && unitCache.has('unit', fk) && !(was.copied && was.frame === fk)) {
      late.fresh.push(fk);
      changed = true;
    }
    return changed;
  };
  let more = false;
  try {
    let progressed = true;
    const going = () => outstanding.size > 0 && !late.ended && !late.stopped;
    for (
      let round = 0;
      round < LATE_ROUNDS && progressed && !late.ended && !late.stopped && (going() || late.approx);
      round++
    ) {
      // Pinned with the slide's last draw (a draw meanwhile hands its hold on).
      holdInto(host, late.hold);
      late.grew = false;
      // A draw cut without rule (e): its parts are the whole split's first, off the GO's path.
      if (late.approx) {
        late.grew = await replan();
        flush();
        if (!going()) {
          progressed = false;
          break;
        }
      }
      const left0 = outstanding.size;
      await prepareSlides(prepareJobOf(job, frameOf(job, scale), scale, steps), host);
      flush();
      // Only its own parts count: a unit made again after it was evicted is not one (repair 4).
      progressed = outstanding.size < left0 || late.grew;
    }
    more = progressed && going();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const current = lateJobs.get(job.key) === late;
    if (more && !steps.cancelled && current) pushLate(job, late, scale);
    else {
      // Replaced by a newer late job of the slide (this one stopped): only that one reports.
      if (current) {
        lateJobs.delete(job.key);
        flush(true);
      } else late.ended = true;
      if (late.owns) {
        late.owns = false;
        late.hold.release();
      }
    }
  }
}

function pushLate(job: SlideJob, late: LateJob, scale: number): void {
  push(
    {
      key: lateKey(job.key),
      chain: 'late',
      rank: RANK.late,
      gate: state.fonts$,
      run: (s) => lateUnits(job, late, scale, s),
    },
    'other',
  );
}

/**
 * The parts a draw of `job` left (`left`; `hold`, that draw's units, before it is kept and the older hold let go):
 * made by its slide's late job, a new one unless one is running, which they join, its units (those made so far
 * with them) pinned into this draw's hold from now on.
 */
export function lateFor(
  job: SlideJob,
  left: readonly string[],
  hold: UnitHold,
  approx?: Approx,
  fromStandIn = false,
): void {
  const running = lateJobs.get(job.key);
  // A restart's `units` job not planned yet: this draw does what it would (its parts left go to a late job).
  if (running?.pending) lateJobs.delete(job.key);
  else if (running && !running.ended && !running.stopped) {
    if (running.hold !== hold) {
      const old = running.hold;
      holdKeys(hold, old.keys);
      running.hold = hold;
      if (running.host) holdInto(running.host, hold);
      if (running.owns) {
        running.owns = false;
        old.release();
      }
    }
    for (const k of left)
      if (!running.outstanding.has(k)) {
        running.outstanding.add(k);
        running.grew = true;
      }
    // The parts of a draw cut without rule (e) are worked out again with it at the job's next round.
    if (approx) {
      running.approx = approx;
      running.grew = true;
    }
    if (fromStandIn) running.fromStandIn = true;
    return;
  }
  if (!left.length && !approx) return;
  const late: LateJob = {
    layer: job.layer,
    hold,
    outstanding: new Set(left),
    grew: false,
    fresh: [],
    last: performance.now(),
    ended: false,
    owns: false,
    stopped: false,
    ...(approx ? { approx } : {}),
    ...(fromStandIn ? { fromStandIn: true } : {}),
  };
  lateJobs.set(job.key, late);
  pushLate(job, late, state.width / LOGICAL_WIDTH);
}

/**
 * `units` (the link, after an asset worker restart, design/14 "Late units"): the renderer holds `job`'s slide,
 * drawn by the worker that went away, with parts left late or made and not drawn in yet. Planned here with what
 * this worker has ready pinned as the layer's hold of `role` (as a draw of it would), the rest made as by a late
 * job and reported; nothing drawn (a re-draw now would draw the parts made before as their stand-ins). Found all
 * made (the warm-up): reported at once, so the link draws it with them.
 *
 * It is the slide's late job (`late`, pending) from the message on, so a live job of another slide on the layer
 * drops it, queued or planning, as any late job (repair 4); a draw of the slide meanwhile replaces it. Planned, it
 * takes the layer's hold of `role` only while no other job took it since the message (`seq`): taken on the live
 * chain, its slide left the screen and nothing is made or kept; on the armed chain, it keeps its hold itself.
 */
export async function remakeUnits(
  job: SlideJob,
  role: 'live' | 'armed',
  late: LateJob,
  seq: number,
  steps: Steps,
): Promise<void> {
  const scale = state.width / LOGICAL_WIDTH;
  const chain = `layer ${job.layer} ${role}`;
  const gone = () => steps.cancelled || lateJobs.get(job.key) !== late;
  if (gone()) return;
  let prep: Awaited<ReturnType<typeof prepare>>;
  try {
    prep = await prepare(job, scale, steps, { key: lateKey(job.key), stop: () => true });
  } catch (err) {
    if (lateJobs.get(job.key) === late) lateJobs.delete(job.key);
    throw err;
  }
  const taken = (heldSeq.get(chain) ?? 0) !== seq;
  if (gone() || (taken && role === 'live')) {
    prep.units.release();
    if (lateJobs.get(job.key) === late) lateJobs.delete(job.key);
    return;
  }
  late.pending = false;
  late.hold = prep.units;
  if (taken) late.owns = true;
  else keepUnits(chain, prep.units);
  const left = prep.made?.left ?? [];
  for (const k of left) late.outstanding.add(k);
  late.fresh = left.length ? [] : [...prep.units.keys];
  late.last = performance.now();
  await lateUnits(job, late, scale, steps);
}
