/**
 * B1 "Pictures on": which picture arms are report-only, and the gate every arm's verdict goes through (design/29 B1
 * §1.8; rebuild plan Track E). Unit-tested in reportonly.test.ts.
 *
 * Report-only, exactly (owner decisions; nothing else):
 * - Q108, Q114 "known gap, ship": arms J, K, L and N at 3840 on the 2-CPU LibreOffice hub (the persistent canvas,
 *   the WebGPU composite scale and the in-flight byte budget come after B1);
 * - O27 (Q155): arm L at 3840 on the hub without LibreOffice when it runs on fewer than 4 CPUs (main 4c712d2 loses
 *   GOs there too, by the same harness); it blocks on the full 4-CPU run. J and K are not: main keeps up there on
 *   2 CPUs (a regression to fix, O27), and N was not measured on main (no bitmap counters there);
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

/** An output resolution, `{w, h}` or a `?res=` value such as '3840x2160'. */
export type Res = { w: number; h: number } | string;

function width(res: Res): number {
  if (typeof res !== 'string') return res.w;
  const m = /^(\d+)x(\d+)$/.exec(res);
  if (!m) throw new Error(`not a resolution: ${res}`);
  return Number(m[1]);
}

/**
 * Why this arm shape is report-only, or null when it is blocking. `lo`: the hub runs LibreOffice (the 2-CPU LO hub
 * of the arms). `compositor`/`swiftshader`: what the output window composited with (its telemetry).
 */
export function reportOnlyFor(
  arm: ArmName,
  lo: boolean,
  res: Res,
  gpu: { compositor?: 'webgpu' | 'canvas2d'; swiftshader?: boolean; cpus?: number } = {},
): string | null {
  const big4 = width(res) >= 3840 && (arm === 'J' || arm === 'K' || arm === 'L' || arm === 'N');
  if (lo && big4) {
    return 'Q108/Q114: 3840 on the 2-CPU LibreOffice hub, known gap shipped';
  }
  if (arm === 'L' && width(res) >= 3840 && gpu.cpus !== undefined && gpu.cpus < 4) {
    return 'O27 (Q155): arm L at 3840 on a hub without LibreOffice below 4 CPUs (main loses GOs there too); blocking on the 4-CPU run';
  }
  if (arm === 'L' && gpu.compositor === 'webgpu' && gpu.swiftshader === true) {
    return 'Q109.b: rapid GOs on WebGPU over SwiftShader, a venue GPU run is wanted';
  }
  return null;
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
