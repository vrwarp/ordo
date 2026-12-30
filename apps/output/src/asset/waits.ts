/** What a job waits for and what wakes it: its cue went live, or its turn came; and the units held for its next draw. */
import type { AssetJob, JobRole } from '@ordo/renderer';
import { RANK } from '../lanes.ts';
import type { PrepareHost } from '../prepare/index.ts';
import type { UnitHold } from '../prepare/units.ts';
import type { Approx } from './late.ts';
import { state } from './state.ts';

/**
 * Waits for `p` until the job `key` is cancelled, hurried or rushed (`endTurnWaits`): true when `p` settled first.
 * Its wake is let go when `p` settles, so a long job leaves nothing behind.
 */
export function untilWoken(key: string, p: Promise<unknown>): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    let set = turnWaits.get(key);
    if (!set) turnWaits.set(key, (set = new Set()));
    const waits = set;
    const finish = (settled: boolean) => {
      if (!waits.delete(end)) return;
      if (!waits.size && turnWaits.get(key) === waits) turnWaits.delete(key);
      resolve(settled);
    };
    const end = () => finish(false);
    waits.add(end);
    p.then(
      () => finish(true),
      () => finish(true),
    );
  });
}

/**
 * Keys of the armed and warm jobs a GO hurried (`hurry`): their units step stops waiting at once (the unit it is
 * making is abandoned at its next turn) and they draw with what is ready. Forgotten when the job ends or is
 * cancelled: the same key sent again later (the operator came back to that cue) waits as any job of its role.
 */
export const hurried = new Set<string>();
/**
 * Keys of the armed slide jobs a live job of their layer rushed: a jump to another slide while their cue stays
 * armed (click-to-go on a hidden cue before it; a cue selected, then a GO to the one before it). Each layer is one
 * chain, so the jump's live job would start only once the arm had waited its `UNIT_WAIT_MS`. Their units step
 * stops waiting at once, as a hurried job's, and they draw with what is ready, the rest left to their late job;
 * unlike a hurried job's, their cue is not live: their hold stays on the layer's armed chain and the live slide's
 * late job goes on. Forgotten when the job ends or is cancelled.
 */
export const rushed = new Set<string>();
/**
 * Track G (deepen C2): armed slide jobs whose stand-in went to the render worker as armed content, by key: their
 * layer. A GO (`hurry`) to one while it runs sends `liveRole` for it on the render port, so its content there is the
 * live cue's before any later content of this port (`LayerStack.takeLive`). Forgotten when the job ends or is cancelled.
 */
export const standInsSent = new Map<string, number>();
/** Armed slide jobs sent, by key: their layer (looked up only while lanes still hold the key). */
export const armedSlides = new Map<string, number>();
/** Waits of unit turns (`turnWait`) by job key, ended at once by a hurry, a rush or a cancel. */
const turnWaits = new Map<string, Set<() => void>>();

/**
 * Test mode (`?unitTurnMs=`): each turn of unit making is followed by a wait of that long, so a unit takes a
 * known time to make without holding the thread (the e2e's slow units). Undefined otherwise.
 */
export function turnWait(key: string): (() => Promise<void>) | undefined {
  const ms = state.drawing.unitTurnMs;
  if (!(typeof ms === 'number' && ms > 0)) return undefined;
  return () =>
    new Promise<void>((resolve) => {
      let set = turnWaits.get(key);
      if (!set) turnWaits.set(key, (set = new Set()));
      const waits = set;
      const end = () => {
        clearTimeout(timer);
        waits.delete(end);
        if (!waits.size && turnWaits.get(key) === waits) turnWaits.delete(key);
        resolve();
      };
      const timer = setTimeout(end, ms);
      waits.add(end);
    });
}

export function endTurnWaits(keys: Iterable<string>): void {
  for (const k of keys) for (const end of [...(turnWaits.get(k) ?? [])]) end();
}

/**
 * A slide's late job (by slide key, one at a time): the units its draws were made without (a live or hurried job,
 * a re-draw), made in lane jobs of `RANK.late` on one chain. Its layer; the hold it pins what it makes into, the
 * slide's last draw's (`holdInto`: as long as that draw's own units, while the slide is live or armed; a draw of
 * the slide while the late job runs hands its hold on, so a part made after a re-draw is never evicted before the
 * next re-draw copies it); the parts it has still to make (`outstanding`: a draw that leaves more while it runs
 * adds them, `grew`); those made, or found unmakeable, since its last report and when that was; and whether its
 * last report went (`ended`: nothing joins it after). A live job of another slide on the layer drops it: that
 * slide left the screen (shown again, the link draws it again, which starts a new late job).
 *
 * Its hold let go by the layer's chain while it runs (`keepUnits`, repair 4): by the live chain (another slide's
 * hurried arm or fading re-draw, a restart's `units`), its slide left the screen, so it stops at its next turn
 * (`stopped`) and reports its end, the parts it did not make left to the slide's next draw; by the armed chain
 * (the next cue armed), its slide either went live by a GO to its armed cue, which the worker is not told, or left,
 * so it keeps the hold itself (`owns`) until it ends or a draw of the slide takes it over. So what it made is never
 * evicted before a re-draw copies it while it runs, and it never makes a part twice.
 */
export type LateJob = {
  layer: number;
  hold: UnitHold;
  /** The prepare host of the lane job running it, whose pins go to `hold`. */
  host?: PrepareHost;
  outstanding: Set<string>;
  grew: boolean;
  fresh: string[];
  last: number;
  ended: boolean;
  /** `hold` is its own (let go by the layer's armed chain): released when it ends or hands it on. */
  owns: boolean;
  /** Its hold was let go by the layer's live chain: its slide left the screen, it makes nothing more. */
  stopped: boolean;
  /** A restart's `units` job not planned yet (`remakeUnits`): a draw of the slide meanwhile replaces it. */
  pending?: boolean;
  /**
   * Its parts are those of a draw cut without rule (e) (a live slide job, `frameOf` `area` false): the job works the
   * whole split out first, off the GO's path, and its parts are that split's (`replan`).
   */
  approx?: Approx;
  /** Track G: its parts are (also) those of a stand-in that is its job's content (`run`, `lateFor`). */
  fromStandIn?: boolean;
};
export const lateJobs = new Map<string, LateJob>();
/** The hold of a restart's `units` job until it is planned: pins nothing. */
export const NO_HOLD: UnitHold = { keys: new Set<string>(), release: () => undefined };
export const lateKey = (slideKey: string) => `lu|${slideKey}`;

/**
 * The geometry units (prepare/units.ts) held for each layer's last live and armed slide job and for the last warm
 * job: a cue's units stay pinned while it is armed or warmed (made there, so its GO does no unit work), and are
 * let go when the next job of the same kind holds its own.
 */
const heldUnits = new Map<string, UnitHold>();
/** How many holds each chain kept so far (a restart's `units` job takes its chain only while it is unchanged). */
export const heldSeq = new Map<string, number>();

/**
 * Keep `hold` as `chain`'s, letting the older one go. A late job still pinning into the older one (`LateJob`): on a
 * layer's live chain it stops (its slide left the screen), on any other it keeps that hold itself until it ends.
 */
export function keepUnits(chain: string, hold: UnitHold): void {
  const old = heldUnits.get(chain);
  heldUnits.set(chain, hold);
  heldSeq.set(chain, (heldSeq.get(chain) ?? 0) + 1);
  if (!old || old === hold) return;
  const live = chain.endsWith(' live');
  for (const [k, late] of lateJobs) {
    if (late.hold !== old || late.ended || late.stopped || late.owns) continue;
    if (live) {
      late.stopped = true;
      endTurnWaits([lateKey(k)]);
    } else {
      late.owns = true;
      return;
    }
  }
  old.release();
}

/** A job's rank in the lanes: props first, then the live cue's layers, then the armed cue's, then re-draws. */
export function rankOf(job: AssetJob, role: JobRole | undefined): number {
  if (job.kind === 'props') return RANK.props;
  return role === 'live' ? RANK.live : role === 'late' ? RANK.late : RANK.armed;
}
