/**
 * B1 "Pictures on": reading the render flip ring in the picture arms (design/29 B1 §1.4, §1.6; rebuild plan Track E).
 * Pure functions over snapshots, unit-tested on synthetic rings in flipring.test.ts; no browser here.
 *
 * - `assertNoDrops`: every arm's first check, on every ring and trace it reads: a ring that wrapped lost records, so
 *   counts taken from it are not counts. It fails loud, naming the ring and the arm.
 * - `realFramesBetween`: the stalled frames the renderer REALLY had in a window, from the ring's run-length coalesced
 *   stall records only (Q111.a). Frames under RING_STALL_MS are not recorded and are NOT estimated (the round-8
 *   `time / 16.7` estimate is gone); a window the ring did not cover fails, with the coverage printed.
 * - `holdVerdict`: the hold bound 183.3 ms less max(link lag meter, the give-up timer's own lateness) (Q112.a,
 *   Q116.a, Q127.a), plus the separate check that fails a timer more than 150 ms late.
 * - `classifyLost`: every GO of a window classed strictly (Q109.a): superseded-unseen only when a successor GO came
 *   BEFORE the cue's own 150 ms deadline and the cue was never drawn; everything else that was not drawn in bound is
 *   a lost GO, and a cue drawn after a newer GO is stale (never allowed).
 * - `s1Residue`: cues the pictures arm never drew where the off arm drew them (the S1 residue, printed per arm).
 *
 * Times are all `monoNow()` (timeOrigin + performance.now(), comparable between the page and its workers): the GO
 * marks are the link's receipt of each GO, the ring's `at` the render worker's.
 */
import {
  FRAME_MS_60,
  HOLD_BOUND_MS,
  LATE_TIMER_FAIL_MS,
  PICTURE_FIRST_DRAW_MS,
  RING_STALL_MS,
  type RingRecord,
  type RingSnapshot,
} from '../apps/output/src/picture-contract.ts';

/** Anything with the ring/trace bookkeeping (`RingSnapshot`, `LinkTraceSnapshot`). */
export type Wrapping = {
  seq: number;
  dropped: number;
  capacity: number;
  records: readonly { seq: number }[];
};

/**
 * Fails (throws) when a ring or trace lost records, or its records are not the contiguous newest `records.length`
 * of `seq` written. Message: `<arm>: <ring> dropped <n> records ...` so a log names what wrapped where.
 */
export function assertNoDrops(snap: Wrapping, ring: string, arm: string): void {
  if (snap.dropped !== 0) {
    throw new Error(
      `${arm}: the ${ring} dropped ${snap.dropped} records (seq ${snap.seq}, capacity ${snap.capacity}); ` +
        'the window is not fully recorded, so nothing counted from it is a count',
    );
  }
  const n = snap.records.length;
  const first = snap.seq - n;
  if (first !== 0) {
    throw new Error(
      `${arm}: the ${ring} holds ${n} records of ${snap.seq} written with dropped 0: inconsistent snapshot`,
    );
  }
  for (let i = 0; i < n; i++) {
    if (snap.records[i]!.seq !== first + i) {
      throw new Error(
        `${arm}: the ${ring} record ${i} has seq ${snap.records[i]!.seq}, expected ${first + i}: a gap`,
      );
    }
  }
}

export type RealFrames = {
  /** Stalled frames (each longer than RING_STALL_MS) of the runs wholly inside the window: exact. */
  frames: number;
  /** Their summed duration (ms). */
  stalledMs: number;
  /** Runs wholly inside the window. */
  runs: number;
  /** Runs that straddle an edge of the window: their frames cannot be split exactly, so they are NOT in `frames`. */
  straddling: { at: number; frames: number; totalDur: number }[];
  /** The span the ring's records cover and the window asked for, for the printed coverage line. */
  coverage: { firstAt: number; lastAt: number; from: number; to: number };
  line: string;
};

/**
 * The stalled frames the renderer had in [from, to] (Q111.a "real frames"), read from the ring's stall runs only.
 * Throws (the arm fails) when the ring dropped records, or when it does not cover the window. Start: its first
 * record is at or before `from`, or `since` (a snapshot of the same ring taken at `since.takenAt` <= `from`, whose
 * `seq` this ring has reached) proves it was recording then. End: its last record is at or after `to`, or `takenAt`
 * (when this snapshot was taken, mono) is. Frames under RING_STALL_MS are not counted and not estimated.
 */
export function realFramesBetween(
  ring: RingSnapshot,
  from: number,
  to: number,
  opts: { arm: string; takenAt?: number; since?: { seq: number; takenAt: number } },
): RealFrames {
  assertNoDrops(ring, 'flip ring', opts.arm);
  const recs = ring.records;
  const firstAt = recs.length ? recs[0]!.at : Number.NaN;
  const lastAt = recs.length ? recs[recs.length - 1]!.at : Number.NaN;
  const coverage = { firstAt, lastAt, from, to };
  const endKnown = Math.max(
    recs.length ? lastAt : Number.NEGATIVE_INFINITY,
    opts.takenAt ?? Number.NEGATIVE_INFINITY,
  );
  const startKnown = Math.min(
    recs.length ? firstAt : Number.POSITIVE_INFINITY,
    opts.since && opts.since.seq <= ring.seq ? opts.since.takenAt : Number.POSITIVE_INFINITY,
  );
  if (!(to >= from) || !(startKnown <= from) || !(endKnown >= to)) {
    throw new Error(
      `${opts.arm}: the flip ring does not cover the window [${from.toFixed(1)}, ${to.toFixed(1)}] ` +
        `(records ${recs.length ? `${firstAt.toFixed(1)}..${lastAt.toFixed(1)}` : 'none'}, recording since ` +
        `${opts.since?.takenAt.toFixed(1) ?? '?'}, taken ${opts.takenAt?.toFixed(1) ?? '?'}): real frames cannot be counted`,
    );
  }
  let frames = 0;
  let stalledMs = 0;
  let runs = 0;
  const straddling: RealFrames['straddling'] = [];
  for (const r of recs) {
    if (r.kind !== 'stall-run') continue;
    const end = r.at + r.totalDur;
    if (end <= from || r.at >= to) continue;
    if (r.at >= from && end <= to) {
      frames += r.frames;
      stalledMs += r.totalDur;
      runs++;
    } else straddling.push({ at: r.at, frames: r.frames, totalDur: r.totalDur });
  }
  const line =
    `real frames over ${RING_STALL_MS} ms in [${from.toFixed(1)}, ${to.toFixed(1)}]: ${frames} in ${runs} runs ` +
    `(${stalledMs.toFixed(1)} ms)${straddling.length ? `, ${straddling.length} runs straddling an edge` : ''}; ` +
    `ring covers ${firstAt.toFixed(1)}..${lastAt.toFixed(1)}`;
  return { frames, stalledMs, runs, straddling, coverage, line };
}

/** What a hold is judged on: the GO-to-flip time and the two lateness figures the link measured (all ms). */
export type HoldInputs = {
  /** The link's receipt of the GO to the flip presented (ring 'flip' at minus the GO mark). */
  holdMs: number;
  /**
   * The largest link lag meter gap OVERLAPPING [GO, flip], clipped to it (gaps of LAG_METER_MIN_GAP_MS and more
   * only), or undefined: what is subtracted.
   */
  lagMs?: number;
  /** That gap's full length (unclipped): a link stalled more than LATE_TIMER_FAIL_MS during the hold fails it. */
  lagFullMs?: number;
  /** The first-draw give-up timer's own lateness (fired minus due, monotonic) from the trace's 'giveup' record. */
  giveupLatenessMs?: number;
  /**
   * Q141 (owner, for the stand-in hold): the GO's deliberate scheduled wait, the 'go' trace field `schedMs` (how far
   * the GO's hub `at` was ahead of the window's hub clock at receipt; the give-up and the flip wait for it). Clamped
   * at 0 and ADDED to the subtraction: the give-up's due already includes it, so its lateness does not.
   */
  schedMs?: number;
};

export type HoldVerdict = {
  ok: boolean;
  /** holdMs less the subtraction. */
  effectiveMs: number;
  subtractedMs: number;
  source: 'lag' | 'timer' | 'sched' | 'none';
  reasons: string[];
  line: string;
};

/**
 * The hold verdict (Q112.a, Q116.a, Q141): effective = hold - scheduled wait - max(lag meter, the give-up timer's own
 * lateness), the scheduled wait only where the caller passes it (the stand-in hold, Q141); it fails
 * when effective > `boundMs` (owner-pinned 183.3: 150 + two frames at 60 Hz), and separately when the timer itself
 * fired more than `lateFailMs` late (owner-pinned 150; the check "stays unchanged", Q116.a). Neither figure alone is
 * the source, so a lag meter that saw nothing (gaps under 20 ms) cannot hide a late timer. A negative or missing
 * figure subtracts nothing; a figure that is not a finite number fails. A missed render frame is never subtracted
 * (Q141): the bound's two frames are all a renderer gets.
 */
export function holdVerdict(
  hold: HoldInputs,
  boundMs: number = HOLD_BOUND_MS,
  lateFailMs: number = LATE_TIMER_FAIL_MS,
): HoldVerdict {
  const reasons: string[] = [];
  const finite = (v: number | undefined, name: string): number => {
    if (v === undefined) return 0;
    if (!Number.isFinite(v)) {
      reasons.push(`${name} is ${v}, not a number of ms`);
      return 0;
    }
    return Math.max(0, v);
  };
  if (!Number.isFinite(hold.holdMs)) reasons.push(`hold is ${hold.holdMs}, not a number of ms`);
  const lag = finite(hold.lagMs, 'lag meter');
  const late = finite(hold.giveupLatenessMs, 'give-up lateness');
  const sched = finite(hold.schedMs, 'scheduled wait');
  const subtractedMs = sched + Math.max(lag, late);
  const source =
    subtractedMs === 0 ? 'none' : sched >= Math.max(lag, late) ? 'sched' : late >= lag ? 'timer' : 'lag';
  const effectiveMs = hold.holdMs - subtractedMs;
  if (effectiveMs > boundMs) {
    reasons.push(
      `hold ${hold.holdMs.toFixed(1)} ms - ${subtractedMs.toFixed(1)} ms (${source}) = ${effectiveMs.toFixed(1)} ms > ${boundMs.toFixed(1)} ms`,
    );
  }
  if (late > lateFailMs) {
    reasons.push(`the give-up timer fired ${late.toFixed(1)} ms late (> ${lateFailMs} ms)`);
  }
  // A link stalled longer than the late-timer limit during the hold fails it on its own (guidance 3 A4, 71): the
  // lag subtraction must not excuse the very stall the arms exist to catch.
  const lagFull = Math.max(finite(hold.lagFullMs, 'lag gap'), lag);
  if (lagFull > lateFailMs) {
    reasons.push(`the link stalled ${lagFull.toFixed(1)} ms during the hold (> ${lateFailMs} ms)`);
  }
  const ok = reasons.length === 0;
  const line =
    `hold ${hold.holdMs.toFixed(1)} ms, lag ${lag.toFixed(1)}, timer late ${late.toFixed(1)}` +
    `${hold.schedMs !== undefined ? `, sched ${sched.toFixed(1)}` : ''}: ` +
    `${effectiveMs.toFixed(1)} vs ${boundMs.toFixed(1)} ms ${ok ? 'ok' : `FAIL (${reasons.join('; ')})`}`;
  return { ok, effectiveMs, subtractedMs, source, reasons, line };
}

/**
 * A GO as the link received it: the cue and the monotonic receipt time. `gen`: the link's GO number (the trace 'go'
 * record's `go`, the ring 'flip' record's `go`), so a revisited cue's flips are told apart; all marks carry it or
 * none. `dueFrom`: a late-sent job's clock start (liveSince rule: max(GO receipt, send)), from which its deadline
 * and hold run (restart and take-over arms only). `sentAt`: the test's own send of the GO (mono, same machine), for
 * the printed click-to-flip figure (guidance 3 A8; never changes a class).
 */
export type GoMark = {
  cue: number;
  at: number;
  gen?: number;
  dueFrom?: number;
  sentAt?: number;
  /** The 'go' record's `schedMs`: subtracted from a STAND-IN hold only (owner Q141), never from another. */
  schedMs?: number;
};

export type GoClass = 'ok' | 'standin' | 'late' | 'superseded' | 'unseen' | 'stale';

export type ClassifiedGo = {
  index: number;
  cue: number;
  at: number;
  /** The successor GO's receipt (Infinity for the window's last GO). */
  successorAt: number;
  /** The cue's own flip (presented) at or after its GO and before the cue's next GO, if any. */
  flipAt?: number;
  /** What the first flip presented (the ring's `what`). */
  what?: string;
  /** A stand-in replaced by the full slide before the successor GO. */
  replacedAt?: number;
  replacedBy?: 'picture' | 'fallback';
  cls: GoClass;
  /** True for every class that is a lost GO (late, unseen, stale). A stand-in only GO is not lost; counted apart. */
  lost: boolean;
  hold?: HoldVerdict;
  /** Stalled render frames between the GO and its flip (or the end of its turn): attribution only, printed. */
  frames?: RealFrames;
  /** The test's send to the flip, and to the link's receipt (`sentAt` given): printed, never a class. */
  fromSendMs?: number;
  receiptDelayMs?: number;
  line: string;
};

export type Classification = {
  gos: ClassifiedGo[];
  lost: ClassifiedGo[];
  superseded: ClassifiedGo[];
  /** GOs whose only flip before the successor was the stand-in (Q125): not lost; prepared-cue arms assert none. */
  standin: ClassifiedGo[];
  /** GOs that pass ONLY because of a subtraction (raw hold over the bound): compared with the off arm. */
  excused: ClassifiedGo[];
  counts: Record<GoClass, number>;
  /**
   * Flip records whose frame the engine did not draw (`drawn` false: the compositor was rebuilding after a device
   * loss, guidance 50): never a presentation, so never a cue's flip here. Every arm but the device-loss chaos arm
   * asserts none (`assertAllDrawn`).
   */
  undrawn: number;
  lines: string[];
};

/** A link lag meter gap: it ran [end - ms, end] (mono). */
export type LagGap = { end: number; ms: number };
/** A trace 'giveup' record as the hold reads it. */
export type GiveupMark = { mono: number; cue: number; lateness: number; gen?: number };

/**
 * One GO's lateness figures (guidance 71 1.1): the largest single lag gap overlapping [from, flip], clipped to it
 * (max, never a sum), with its full length; and the give-up of this GO (by gen when both carry it, else the cue's
 * give-up inside this GO's turn and not after the flip).
 */
export function holdInputsFor(
  go: GoMark,
  flipAt: number,
  successorAt: number,
  lagGaps: readonly LagGap[] = [],
  giveups: readonly GiveupMark[] = [],
): Omit<HoldInputs, 'holdMs'> {
  const from = go.dueFrom ?? go.at;
  let lagMs = 0;
  let lagFullMs = 0;
  for (const g of lagGaps) {
    const ov = Math.min(g.end, flipAt) - Math.max(g.end - g.ms, from);
    if (ov > 0 && ov > lagMs) {
      lagMs = ov;
      lagFullMs = g.ms;
    }
  }
  const gu = giveups.find(
    (r) =>
      r.cue === go.cue &&
      (go.gen !== undefined && r.gen !== undefined
        ? r.gen === go.gen
        : r.mono >= from && r.mono < successorAt && r.mono <= flipAt + 1),
  );
  return { lagMs, lagFullMs, ...(gu ? { giveupLatenessMs: gu.lateness } : {}) };
}

/**
 * Classes every GO of a window (Q109.a, strict; design/29 B1 §1.6):
 * - 'ok': drawn before its successor GO, and the hold verdict passes (with this GO's lateness figures:
 *   `holdsByIndex` by the GO's index, else `holdInputsFor` from `lagGaps` and `giveups`, else the raw time); a
 *   stand-in replaced by the full slide before the successor is 'ok' with `replacedAt`;
 * - 'standin': its first flip was the stand-in, in bound, and nothing replaced it before the successor: not lost,
 *   counted apart (a prepared-cue arm asserts none);
 * - 'late': drawn before its successor but the hold verdict fails (a cue drawn 6-26 ms before its successor after a
 *   137 ms fallback is drawn, so it is judged on its hold, not excused);
 * - 'superseded': never drawn, and the successor GO arrived strictly BEFORE the cue's own deadline (its GO, or its
 *   `dueFrom`, + `deadlineMs`, 150): superseded-unseen, not a defect (Q109.a);
 * - 'unseen': never drawn and its deadline passed before any successor (or it was the last GO): lost;
 * - 'stale': drawn only after a newer GO (a delivery 10.5 s late is one): lost, and never allowed.
 * GO marks must come in receipt order. With `gen` on the marks a flip belongs to the GO of its `go` number (a late
 * flip of the first visit is that visit's, stale, and never serves the revisit); a base-path flip (go 0) is matched by
 * cue inside the GO's turn. Without gen a cue GOed twice throws unless `allowRevisitWithoutGen`.
 * "Drawn" is a flip record whose frame the engine drew: a flip record with `drawn` false is not a presentation (it
 * is counted in `undrawn`, and the cue's later drawn flip, if any, is its flip).
 * The ring must not have dropped records (`assertNoDrops` first) and must cover every GO's turn (else it throws).
 * Stalled frames per GO are attached and printed for attribution; they never change a class.
 */
export function classifyLost(input: {
  arm: string;
  gos: readonly GoMark[];
  ring: RingSnapshot;
  takenAt?: number;
  /** A snapshot of the same ring taken before the window (proves it was recording; see realFramesBetween). */
  since?: { seq: number; takenAt: number };
  boundMs?: number;
  deadlineMs?: number;
  lagGaps?: readonly LagGap[];
  giveups?: readonly GiveupMark[];
  /** Lateness figures per GO, keyed by the GO's INDEX in `gos` (never by cue). */
  holdsByIndex?: ReadonlyMap<number, Omit<HoldInputs, 'holdMs'>>;
  allowRevisitWithoutGen?: boolean;
}): Classification {
  const { arm, ring } = input;
  const boundMs = input.boundMs ?? HOLD_BOUND_MS;
  const deadlineMs = input.deadlineMs ?? PICTURE_FIRST_DRAW_MS;
  assertNoDrops(ring, 'flip ring', arm);
  const flips = ring.records.filter((r: RingRecord) => r.kind === 'flip' && r.drawn !== false);
  const undrawn = ring.records.filter((r: RingRecord) => r.kind === 'flip' && r.drawn === false).length;
  const gos = input.gos;
  const withGen = gos.filter((g) => g.gen !== undefined).length;
  if (withGen !== 0 && withGen !== gos.length)
    throw new Error(`${arm}: ${withGen} of ${gos.length} GO marks carry a gen: all or none`);
  const useGen = withGen > 0;
  const gens = new Set<number>();
  for (let i = 0; i < gos.length; i++) {
    const g = gos[i]!;
    if (i > 0 && g.at < gos[i - 1]!.at) throw new Error(`${arm}: GO marks not in receipt order at ${i}`);
    if (g.dueFrom !== undefined && !(Number.isFinite(g.dueFrom) && g.dueFrom >= g.at))
      throw new Error(`${arm}: GO ${i} dueFrom ${g.dueFrom} is before its GO ${g.at}`);
    if (g.sentAt !== undefined && g.sentAt > g.at + 1)
      throw new Error(`${arm}: GO ${i} was sent at ${g.sentAt}, after its receipt ${g.at}: clock domain`);
    if (useGen) {
      if (gens.has(g.gen!)) throw new Error(`${arm}: gen ${g.gen} appears twice in the GO marks`);
      gens.add(g.gen!);
    } else if (!input.allowRevisitWithoutGen && gos.findIndex((x) => x.cue === g.cue) !== i) {
      throw new Error(`${arm}: cue ${g.cue} is GOed twice and the marks carry no gen`);
    }
  }
  for (const k of input.holdsByIndex?.keys() ?? [])
    if (!(Number.isInteger(k) && k >= 0 && k < gos.length))
      throw new Error(`${arm}: holdsByIndex has index ${k}, the window has ${gos.length} GOs`);
  const out: ClassifiedGo[] = [];
  for (let i = 0; i < gos.length; i++) {
    const go = gos[i]!;
    const from = go.dueFrom ?? go.at;
    const successorAt = gos[i + 1]?.at ?? Number.POSITIVE_INFINITY;
    let sameCueNext = Number.POSITIVE_INFINITY;
    for (let j = i + 1; j < gos.length; j++) {
      if (gos[j]!.cue === go.cue) {
        sameCueNext = gos[j]!.at;
        break;
      }
    }
    const byTime = (f: RingRecord) => f.cue === go.cue && f.at >= go.at && f.at < sameCueNext;
    const mine = useGen
      ? flips.filter((f) => (f.go !== 0 ? f.go === go.gen : byTime(f)))
      : flips.filter(byTime);
    if (useGen)
      for (const f of mine) {
        if (f.cue !== go.cue)
          throw new Error(`${arm}: flip of GO ${f.go} is cue ${f.cue}, its GO is cue ${go.cue}`);
        if (f.at < go.at - 1)
          throw new Error(
            `${arm}: flip of GO ${i} is ${(go.at - f.at).toFixed(1)} ms BEFORE its GO: clock domain`,
          );
      }
    const flip = mine[0];
    const flipAt = flip?.at;
    let cls: GoClass;
    let hold: HoldVerdict | undefined;
    let replacedAt: number | undefined;
    let replacedBy: 'picture' | 'fallback' | undefined;
    if (flipAt === undefined) cls = successorAt < from + deadlineMs ? 'superseded' : 'unseen';
    else if (flipAt >= successorAt) cls = 'stale';
    else {
      hold = holdVerdict(
        {
          holdMs: flipAt - from,
          ...(input.holdsByIndex?.get(i) ??
            holdInputsFor(go, flipAt, successorAt, input.lagGaps, input.giveups)),
          ...(flip!.what === 'standin' && go.schedMs !== undefined ? { schedMs: go.schedMs } : {}),
        },
        boundMs,
      );
      cls = hold.ok ? 'ok' : 'late';
      if (hold.ok && flip!.what === 'standin') {
        const rep = mine.find(
          (f) => f.at > flipAt && f.at < successorAt && (f.what === 'picture' || f.what === 'fallback'),
        );
        if (rep) {
          replacedAt = rep.at;
          replacedBy = rep.what as 'picture' | 'fallback';
        } else cls = 'standin';
      }
    }
    const end = flipAt ?? Math.min(successorAt, from + boundMs);
    const frames = realFramesBetween(ring, go.at, Math.max(go.at, end), {
      arm: `${arm} GO ${i} (cue ${go.cue})`,
      ...(input.takenAt !== undefined ? { takenAt: input.takenAt } : {}),
      ...(input.since ? { since: input.since } : {}),
    });
    const lost = cls === 'late' || cls === 'unseen' || cls === 'stale';
    const fromSendMs = go.sentAt !== undefined && flipAt !== undefined ? flipAt - go.sentAt : undefined;
    const receiptDelayMs = go.sentAt !== undefined ? go.at - go.sentAt : undefined;
    const line =
      `${arm} GO ${i} cue ${go.cue}: ${cls}${lost ? ' (LOST)' : ''}` +
      (flipAt !== undefined ? `, flip +${(flipAt - go.at).toFixed(1)} ms` : ', never drawn') +
      (flip && flip.what !== 'other' ? ` (${flip.what})` : '') +
      (replacedAt !== undefined
        ? `, stand-in replaced +${(replacedAt - go.at).toFixed(1)} ms by ${replacedBy}`
        : '') +
      (go.dueFrom !== undefined ? `, due from +${(go.dueFrom - go.at).toFixed(1)} ms (late send)` : '') +
      (Number.isFinite(successorAt) ? `, successor +${(successorAt - go.at).toFixed(1)} ms` : '') +
      (receiptDelayMs !== undefined && receiptDelayMs > 20
        ? `, sent ${receiptDelayMs.toFixed(1)} ms before its receipt${fromSendMs !== undefined ? ` (send to flip ${fromSendMs.toFixed(1)} ms)` : ''}`
        : '') +
      (hold && !hold.ok ? `; ${hold.line}` : '') +
      (frames.frames || frames.straddling.length
        ? `; ${frames.frames} stalled frames${frames.straddling.length ? ` (+${frames.straddling.length} runs at the edges)` : ''}`
        : '');
    const g: ClassifiedGo = { index: i, cue: go.cue, at: go.at, successorAt, cls, lost, frames, line };
    if (flipAt !== undefined) g.flipAt = flipAt;
    if (flip) g.what = flip.what;
    if (replacedAt !== undefined) {
      g.replacedAt = replacedAt;
      g.replacedBy = replacedBy!;
    }
    if (hold) g.hold = hold;
    if (fromSendMs !== undefined) g.fromSendMs = fromSendMs;
    if (receiptDelayMs !== undefined) g.receiptDelayMs = receiptDelayMs;
    out.push(g);
  }
  const counts: Record<GoClass, number> = { ok: 0, standin: 0, late: 0, superseded: 0, unseen: 0, stale: 0 };
  for (const g of out) counts[g.cls]++;
  const lost = out.filter((g) => g.lost);
  const superseded = out.filter((g) => g.cls === 'superseded');
  const standin = out.filter((g) => g.cls === 'standin');
  const excused = out.filter(
    (g) => g.hold?.ok && g.hold.subtractedMs > 0 && g.hold.effectiveMs + g.hold.subtractedMs > boundMs,
  );
  const lines = [
    `${arm}: ${out.length} GOs: ${counts.ok} ok, ${counts.standin} stand-in only, ${counts.superseded} superseded-unseen, ` +
      `${lost.length} lost (${counts.late} late, ${counts.unseen} unseen, ${counts.stale} stale), ` +
      `${excused.length} excused by lag/timer` +
      (undrawn ? `; ${undrawn} undrawn flip records (not presented)` : ''),
    ...out.filter((g) => g.cls !== 'ok').map((g) => `  ${g.line}`),
  ];
  return { gos: out, lost, superseded, standin, excused, counts, undrawn, lines };
}

/**
 * The pictures arm must not buy its holds with link stalls (guidance 3 A4, 71): it fails when more of its GOs pass
 * only by a subtraction than the off arm's, plus `extra`.
 */
export function excusedVerdict(
  arm: string,
  on: Classification,
  off: Classification,
  extra = 2,
): { ok: boolean; line: string } {
  const ok = on.excused.length <= off.excused.length + extra;
  return {
    ok,
    line:
      `${arm}: GOs passing only by a lag/timer subtraction: pictures ${on.excused.length}, off ${off.excused.length} ` +
      `(allowed off + ${extra}): ${ok ? 'ok' : 'FAIL'}`,
  };
}

/** Fails a classification with undrawn flip records (every arm but the device-loss chaos arm; guidance 50). */
export function assertAllDrawn(c: Classification, arm: string): void {
  if (c.undrawn > 0)
    throw new Error(
      `${arm}: ${c.undrawn} flip records of frames the engine did not draw (a flip that was never presented)`,
    );
}

/**
 * The S1 residue (design/29 B1 §1.6): GOs (matched by position in the arm's script, same cue) that the pictures arm
 * never drew (superseded or unseen) where the off arm drew them. Printed per arm and listed in the PR. With `max`
 * (arms H and L, guidance 3 A7) `ok` is false above it; without, it fails nothing by itself (a lost GO already fails
 * through `classifyLost`). Also counts the GOs shown only by their stand-in where the off arm drew the slide.
 */
export function s1Residue(
  arm: string,
  on: Classification,
  off: Classification,
  opts: { max?: number } = {},
): { residue: ClassifiedGo[]; standinOnly: number; ok: boolean; line: string } {
  const residue: ClassifiedGo[] = [];
  let standinOnly = 0;
  for (const g of on.gos) {
    const o = off.gos[g.index];
    if (!o || o.cue !== g.cue) continue;
    if (g.flipAt === undefined && o.flipAt !== undefined) residue.push(g);
    if (g.cls === 'standin' && o.cls === 'ok') standinOnly++;
  }
  const ok = opts.max === undefined || residue.length <= opts.max;
  const line =
    `${arm}: S1 residue ${residue.length} (never drawn with pictures, drawn with ?picture=off)` +
    (opts.max !== undefined ? ` (at most ${opts.max}: ${ok ? 'ok' : 'FAIL'})` : '') +
    (residue.length ? `: ${residue.map((g) => `GO ${g.index} cue ${g.cue} (${g.cls})`).join(', ')}` : '') +
    `; ${standinOnly} stand-in only where off drew the slide`;
  return { residue, standinOnly, ok, line };
}

/** O58, arm K: what the trace says of one GO of the forced window (by its index). */
export type ForcedGoFacts = {
  /** The mono time the GO's give-up fired (undefined: it never fired, the cue was presented first). */
  giveupAt(index: number): number | undefined;
  /** Whether the link sent a live fallback draw for the GO (false: the slide was already held at the GO). */
  fallbackSent(index: number): boolean;
};

/**
 * O58 (Q178): the forced stand-in window's own check. The window holds every fallback draw back and every picture
 * past the give-up (test mode), so the stand-in path is what it tests: every GO's first flip must be its stand-in.
 * Returns one line per GO whose first flip was something else or that never flipped; empty `misses` when every GO
 * took the stand-in path. A window with no GO fails too (nothing was tested).
 *
 * `k` (arm K only): K's revisits and +1 steps find content the renderer already holds at the GO, which no hook
 * reaches, and the link shows it at once (picture-link.ts `drive`): the picture (held, or the armed one in flight
 * landing first) or the slide (the fallback, or LinkCore's own drawn slide, `what` 'other'). Such a GO needed no
 * stand-in and is counted in `heldFirst`, not a miss, when its first flip came BEFORE its give-up fired and, for a
 * slide, the link sent no fallback draw for that GO (a slide it drew for the GO is what the hold holds back). A
 * first flip at or after the give-up that is not the stand-in is a miss. Without `k` (arm J) none is allowed.
 */
export function standInPathMisses(
  arm: string,
  c: Classification,
  k?: ForcedGoFacts,
): { misses: string[]; heldFirst: number } {
  if (!c.gos.length) return { misses: [`${arm}: no GO in the forced stand-in window`], heldFirst: 0 };
  const misses: string[] = [];
  let heldFirst = 0;
  for (const g of c.gos) {
    if (g.what === 'standin') continue;
    const at = g.flipAt !== undefined ? ` +${(g.flipAt - g.at).toFixed(1)} ms` : '';
    if (k && g.flipAt !== undefined) {
      const gu = k.giveupAt(g.index);
      const before = gu === undefined || g.flipAt < gu;
      const drawnForGo = g.what !== 'picture' && k.fallbackSent(g.index);
      if (before && !drawnForGo) {
        heldFirst++;
        continue;
      }
      misses.push(
        `${arm}: GO ${g.index} cue ${g.cue} did not take the stand-in path (first flip ${g.what}${at}` +
          (before
            ? ', a slide drawn for the GO'
            : `, at or after its give-up +${(gu! - g.at).toFixed(1)} ms`) +
          ')',
      );
      continue;
    }
    misses.push(
      `${arm}: GO ${g.index} cue ${g.cue} did not take the stand-in path (first flip ${g.what ?? 'none'}${at})`,
    );
  }
  if (heldFirst === c.gos.length)
    misses.push(`${arm}: every GO showed content held at the GO: no GO took the stand-in path`);
  return { misses, heldFirst };
}

/** The q-quantile (0..1) of `xs` by linear interpolation between order statistics; NaN when empty. */
export function quantile(xs: readonly number[], q: number): number {
  if (!xs.length) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * Math.min(1, Math.max(0, q));
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo]! + (s[hi]! - s[lo]!) * (pos - lo);
}

/** One frame at 60 Hz, re-exported for the arms. */
export const FRAME_MS = FRAME_MS_60;

/** A stand-in the screen showed for one GO, and the full slide that replaced it (if one did while that GO lasted). */
export type StandIn = {
  cue: number;
  /** The link's GO number of the flip (the ring's `go`). */
  go: number;
  at: number;
  replacedAt?: number;
  replacedBy?: 'picture' | 'fallback';
};

/**
 * The stand-in flips of a ring (guidance 78 P-b), each with the picture or fallback flip of the SAME GO that replaced
 * it. Replacement is matched by the GO number, not the cue alone, so a cue shown again later (A, B, A) is a new
 * entry. A full-slide flip after a stand-in of the same GO is its replacement; a second one is a picture replacing
 * the fallback, not a stand-in replacement. Fails (throws) on a wrapped ring.
 */
export function standInFlips(ring: RingSnapshot, o: { arm: string; cues?: readonly number[] }): StandIn[] {
  assertNoDrops(ring, 'flip ring', o.arm);
  const out: StandIn[] = [];
  for (const r of ring.records) {
    if (r.kind !== 'flip' || (o.cues && !o.cues.includes(r.cue))) continue;
    if (r.what === 'standin') {
      out.push({ cue: r.cue, go: r.go, at: r.at });
      continue;
    }
    if (r.what !== 'picture' && r.what !== 'fallback') continue;
    const s = out.findLast((x) => x.go === r.go && x.cue === r.cue);
    if (s && s.replacedAt === undefined) {
      s.replacedAt = r.at;
      s.replacedBy = r.what;
    }
  }
  return out;
}

/**
 * O22 (arm L): every GO shown only by its stand-in has its full slide on screen within `replaceMs`
 * (STANDIN_REPLACE_MS) while its cue is live: a stand-in still alone `replaceMs` after the GO, with the cue live
 * until then (its successor or the window's end, `endAt`, no earlier), or replaced later than `replaceMs`, fails.
 * The stand-in-only count is printed against the ?picture=off arm (`off`).
 */
export function standInReplaced(
  arm: string,
  on: Classification,
  off: Classification,
  replaceMs: number,
  endAt: number,
): { failures: string[]; line: string } {
  const failures: string[] = [];
  for (const g of on.gos) {
    const liveUntil = Math.min(g.successorAt, endAt);
    if (g.replacedAt !== undefined && g.replacedAt - g.at > replaceMs)
      failures.push(
        `${arm}: GO ${g.index} cue ${g.cue}: stand-in replaced +${(g.replacedAt - g.at).toFixed(1)} ms`,
      );
    else if (g.cls === 'standin' && liveUntil - g.at >= replaceMs)
      failures.push(
        `${arm}: GO ${g.index} cue ${g.cue}: stand-in not replaced in ${replaceMs} ms while live`,
      );
  }
  const line =
    `${arm}: ${on.standin.length} GOs shown only by their stand-in (off: ${off.standin.length}); ` +
    `stand-in replaced within ${replaceMs} ms while live: ${failures.length ? `FAIL (${failures.length})` : 'ok'}`;
  return { failures, line };
}
