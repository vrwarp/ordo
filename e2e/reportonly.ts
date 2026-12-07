/**
 * B1 "Pictures on": which picture arms are report-only, and the gate every arm's verdict goes through (design/29 B1
 * §1.8; rebuild plan Track E). Unit-tested in reportonly.test.ts.
 *
 * Report-only, exactly (owner decisions; nothing else):
 * - O32 (Q159): the timing of arms J, K, L and N at 3840 (their hooked windows included) on every CPU count and hub.
 *   It replaces Q108/Q114's LibreOffice-hub rule and O27/O31's 4-CPU rule. The verdict prints the arm's counts and
 *   main's (`mainAt3840`); the PR lists the J/K gap against main on 2 CPUs as a known regression. Arm N's memory
 *   check at 3840 is NOT timing: it blocks at the 3840 ceiling (O34) through its own blocking gate;
 * - Q109.b: rapid GOs (arm L) composited by WebGPU on SwiftShader (a venue GPU run is wanted; stated in the PR).
 * Every other arm and shape is BLOCKING.
 *
 * `gatedWith` runs an arm's judging under a deadline. A blocking arm fails on a failed verdict, on an error, and on
 * the deadline (a hang fails it: round 7's arm N hung for an hour). A report-only arm prints a failed verdict and
 * the deadline as its outcome; an error (a throw from the judging: a crash, dropped ring records, a bug in the arm)
 * fails it like a blocking arm (guidance 3 A11, 74).
 *
 * Contract for the arms: an invalid measurement THROWS from `judge` (dropped > 0 on a ring or trace, zero GOs
 * sampled, the compositor not the pinned one, the page closed); `{ok: false}` means only "measured, and a figure is
 * over its limit".
 */

export type ArmName =
  | 'E'
  | 'E4k'
  | 'H'
  | 'I'
  | 'J'
  | 'K'
  | 'L'
  | 'M'
  | 'N'
  | 'P1'
  | 'Q'
  | 'S7'
  | 'stall'
  | 'standin';

/** O32 (Q159): why a 3840 timing arm is report-only. */
export const O32_REASON =
  'O32 (Q159): 3840 timing, report-only on every CPU count and hub; the gap against main is a known regression';

/** An output resolution, `{w, h}` or a `?res=` value such as '3840x2160'. */
export type Res = { w: number; h: number } | string;

function width(res: Res): number {
  if (typeof res !== 'string') return res.w;
  const m = /^(\d+)x(\d+)$/.exec(res);
  if (!m) throw new Error(`not a resolution: ${res}`);
  return Number(m[1]);
}

/**
 * Why this arm shape is report-only, or null when it is blocking. `_lo`: the hub runs LibreOffice (the 2-CPU LO hub
 * of the arms); since O32 no shape depends on it or on `cpus`, both kept so a call states the run's shape.
 * `compositor`/`swiftshader`: what the output window composited with (its telemetry).
 */
export function reportOnlyFor(
  arm: ArmName,
  _lo: boolean,
  res: Res,
  gpu: { compositor?: 'webgpu' | 'canvas2d'; swiftshader?: boolean; cpus?: number } = {},
): string | null {
  if (width(res) >= 3840 && (arm === 'J' || arm === 'K' || arm === 'L' || arm === 'N')) return O32_REASON;
  if (arm === 'L' && gpu.compositor === 'webgpu' && gpu.swiftshader === true) {
    return 'Q109.b: rapid GOs on WebGPU over SwiftShader, a venue GPU run is wanted';
  }
  return null;
}

/**
 * Main 4c712d2's counts for a 3840 timing arm, by the same harness (notes/Answers7.md section 2, O27: 2 pinned CPUs,
 * hub without LibreOffice, 3 runs, main given a measurement-only ring and trace), printed beside a report-only verdict
 * (O32). Main has no chaos hooks (no hooked windows) and no bitmap counters (arm N throws before its GO line there).
 * On main both of L's sides are main's live draw.
 */
export function mainAt3840(arm: ArmName): string {
  const head = 'main 4c712d2 at 3840, 2 CPUs, no LibreOffice (Answers7, 3 runs)';
  const noHook = 'the hooked window not run (main has no chaos hooks)';
  switch (arm) {
    case 'J':
      return `${head}: arm J 0/30 0/30 0/30 lost; ${noHook}`;
    case 'K':
      return `${head}: arm K 0/25 0/25 0/25 lost; ${noHook}`;
    case 'L':
      return `${head}: arm L lost, pictures side (off side): w0 3/13 3/13 1/13 (1/13 4/13 3/13), w1 3/13 1/13 5/13 (3/13 3/13 2/13), w2 3/13 2/13 4/13 (3/13 4/13 3/13); ${noHook}`;
    case 'N':
      return 'arm N at 3840: not measured on main (no bitmap counters), its GO line is printed after the balance check';
    default:
      throw new Error(`arm ${arm} is not a 3840 timing arm`);
  }
}

/** An arm's verdict: whether it holds, and the lines it prints either way. */
export type Verdict = { ok: boolean; lines: string[] };

export type GateOutcome = 'pass' | 'fail' | 'error' | 'deadline';

/** What `gatedWith` returns: never 'error' (an error always throws). */
export type Gated = { outcome: Exclude<GateOutcome, 'error'>; reportOnly: string | null; lines: string[] };

/**
 * Runs `judge` under `deadlineMs`. The signal passed to it is aborted at the deadline (stop sampling, close pages).
 * - Blocking (`reportOnly` null): 'pass' returns; 'fail', 'error' and 'deadline' throw with every line, so the test
 *   fails.
 * - Report-only: 'fail' and 'deadline' are printed with the reason and returned; 'error' throws (report-only covers a
 *   failed verdict and the deadline, never an error).
 * `log` prints (default console.log); every line is prefixed with the arm and, when report-only, the reason.
 */
export async function gatedWith(
  arm: string,
  reportOnly: string | null,
  judge: (signal: AbortSignal) => Promise<Verdict>,
  opts: { deadlineMs: number; log?: (line: string) => void },
): Promise<Gated> {
  const log = opts.log ?? ((l: string) => console.log(l));
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<'deadline'>((resolve) => {
    timer = setTimeout(() => resolve('deadline'), opts.deadlineMs);
  });
  let outcome: GateOutcome;
  let lines: string[];
  try {
    const r = await Promise.race([judge(stop.signal), deadline]);
    if (r === 'deadline') {
      outcome = 'deadline';
      lines = [`no verdict within the ${opts.deadlineMs} ms deadline`];
    } else {
      outcome = r.ok ? 'pass' : 'fail';
      lines = r.lines;
    }
  } catch (err) {
    outcome = 'error';
    lines = [err instanceof Error ? err.message : String(err)];
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
  const head =
    reportOnly && outcome === 'error'
      ? `${arm}: FAIL (error; report-only covers a failed verdict and the deadline, not an error) (${reportOnly})`
      : reportOnly
        ? `${arm}: REPORT-ONLY (${reportOnly}): ${outcome}`
        : `${arm}: ${outcome === 'pass' ? 'pass' : `FAIL (${outcome})`}`;
  if (reportOnly && outcome === 'deadline')
    lines = [...lines, 'judging was still running at the deadline; errors after it are not seen'];
  const out = [head, ...lines.map((l) => `  ${l}`)];
  for (const l of out) log(l);
  if (outcome === 'error' || (!reportOnly && outcome !== 'pass')) throw new Error(out.join('\n'));
  return { outcome, reportOnly, lines };
}

/**
 * O37 (owner, Q164): arm L's hooked window (GO every 170 ms, 150 ms give-up, decode hook) judges the stand-in hold
 * against HOLD_BOUND_MS (183.3) as BLOCKING only on 4 CPUs. On fewer (the 2 pinned CPUs of the timing tiers) a GO lost
 * ONLY because its stand-in hold is over the bound is report-only: printed against the bound, never failing the arm.
 * The PR lists the 2-CPU tail (185.0-189.6 ms in about 2 of 11 clean runs after 50dd1f5) as a known limit. Everything
 * else stays blocking on every CPU count: a stale or unseen GO (O38: stale stays lost), a late picture or fallback, a
 * stand-in hold that also fails another check (the give-up timer late, a link stall), and O22's stand-in replacement.
 * Guidance 58 rule #1 (the give-up anchored at max(receipt, send)) is unchanged. Arm L's other windows are unchanged.
 */
export const O37_REASON =
  "O37 (Q164): arm L's hooked window below 4 CPUs, the 183.3 ms stand-in hold is report-only (the 2-CPU tail is a known limit)";

/** O37: whether the hooked window's stand-in hold blocks at this CPU count (4 or more: yes). */
export function hookedStandinHoldBlocks(cpus: number): boolean {
  return cpus >= 4;
}

/** The fields of a classified GO (flipring.ts ClassifiedGo) that O37's split reads. */
export type HoldGo = {
  index: number;
  cue: number;
  cls: string;
  lost: boolean;
  what?: string;
  hold?: { ok: boolean; effectiveMs: number; reasons: string[]; line: string };
};

/**
 * O37: splits the hooked window's lost GOs into the blocking ones and the report-only ones (a stand-in hold over
 * `boundMs` and nothing else, below 4 CPUs), and prints every stand-in GO's hold against the bound.
 */
export function hookedStandinHolds(
  arm: string,
  gos: readonly HoldGo[],
  cpus: number,
  boundMs: number,
): { blocking: HoldGo[]; reported: HoldGo[]; lines: string[] } {
  const blocks = hookedStandinHoldBlocks(cpus);
  const holdOnly = (g: HoldGo) =>
    g.cls === 'late' &&
    g.what === 'standin' &&
    g.hold !== undefined &&
    !g.hold.ok &&
    g.hold.effectiveMs > boundMs &&
    g.hold.reasons.length === 1;
  const lost = gos.filter((g) => g.lost);
  const reported = blocks ? [] : lost.filter(holdOnly);
  const blocking = lost.filter((g) => !reported.includes(g));
  const standins = gos.filter((g) => g.what === 'standin' && g.hold);
  const lines = [
    `${arm}: stand-in holds against ${boundMs.toFixed(1)} ms on ${cpus} CPUs: ${
      blocks ? 'BLOCKING' : `REPORT-ONLY (${O37_REASON})`
    }; ${standins.filter((g) => g.hold!.effectiveMs > boundMs).length} of ${standins.length} over, ${
      reported.length
    } reported only`,
    ...standins.map(
      (g) =>
        `  ${arm} GO ${g.index} cue ${g.cue}: ${g.hold!.line}${reported.includes(g) ? ' [report-only, O37]' : ''}`,
    ),
  ];
  return { blocking, reported, lines };
}
