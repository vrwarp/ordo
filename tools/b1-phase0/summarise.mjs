// B1 Phase 0: the figures of measure.spec.ts runs (docs/design/29-b1/rebuild-plan.md section 3 items 3 and 4).
// Usage: node tools/b1-phase0/summarise.mjs <run-0.json> [<run-1.json> ...]  (prints a plain report)
import { readFileSync } from 'node:fs';

const STALL_MS = 25; // RING_STALL_MS of the plan (1.4)
const q = (xs, p) => {
  if (!xs.length) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : '-');
const dist = (xs) =>
  `n ${xs.length} p50 ${r1(q(xs, 0.5))} p95 ${r1(q(xs, 0.95))} p99 ${r1(q(xs, 0.99))} max ${r1(xs.length ? Math.max(...xs) : Number.NaN)}`;

const runs = process.argv.slice(2).map((f) => JSON.parse(readFileSync(f, 'utf8')));
const jobs = [];
const perGo = [];
const depth = [];
const ringRates = [];
const framesAll = [];
for (const run of runs) {
  const gos = run.gos;
  const phaseAt = (at) => {
    let ph = 'before';
    for (const g of gos) if (g.at <= at) ph = g.phase;
    return ph;
  };
  const open = new Map();
  const cancelled = new Set();
  for (const e of run.log) {
    if (e.d === 'out' && e.t === 'job') {
      open.set(e.key, {
        key: e.key,
        kind: e.kind,
        role: e.role,
        sent: e.mono,
        sentAt: e.at,
        phase: phaseAt(e.at),
      });
      depth.push({ phase: phaseAt(e.at), inflight: e.inflight });
    } else if (e.d === 'out' && e.t === 'cancel') {
      for (const k of e.keys ?? []) if (open.has(k)) cancelled.add(k);
    } else if (e.d === 'in' && (e.t === 'done' || e.t === 'error') && open.has(e.key)) {
      const j = open.get(e.key);
      open.delete(e.key);
      jobs.push({
        ...j,
        t: e.t,
        doneRole: e.role,
        linkMs: e.mono - j.sent,
        ms: e.ms,
        rasterMs: e.rasterMs,
        busyMs: e.busyMs,
        waitMs: e.waitMs,
        longestMs: e.longestMs,
        runMs: e.ms !== undefined ? e.ms - (e.waitMs ?? 0) : undefined,
        cancelledBefore: cancelled.has(e.key),
      });
    }
  }
  // Per GO: what the link sent to the asset worker until the next GO (or 1.5 s).
  for (let i = 0; i < gos.length; i++) {
    const g = gos[i];
    if (g.phase === 'start' || g.phase === 'reset') continue;
    const end = i + 1 < gos.length ? gos[i + 1].at : g.at + 1500;
    const w = run.log.filter((e) => e.at >= g.at && e.at < end);
    const outJobs = w.filter((e) => e.d === 'out' && e.t === 'job');
    perGo.push({
      phase: g.phase,
      jobs: outJobs.length,
      slideJobs: outJobs.filter((e) => e.kind === 'slide').length,
      warms: w.filter((e) => e.d === 'out' && e.t === 'warm').length,
      cancels: w
        .filter((e) => e.d === 'out' && e.t === 'cancel')
        .reduce((n, e) => n + (e.keys?.length ?? 0), 0),
      maxInflight: Math.max(0, ...w.filter((e) => e.inflight !== undefined).map((e) => e.inflight)),
    });
  }
  // Frames: stalled frames (> 25 ms) and runs of them coalesced into one record (plan 1.4), per phase and peak per s.
  const fr = run.frames;
  const stalls = [];
  for (let i = 1; i < fr.length; i++) {
    const gap = fr[i] - fr[i - 1];
    // A gap over 1 s is a hole in the samples (the 600-frame ring polled), not one frame: left out.
    if (gap > STALL_MS && gap < 1000) stalls.push({ at: fr[i], gap });
  }
  const runStarts = [];
  for (let i = 0; i < stalls.length; i++) {
    const prev = stalls[i - 1];
    // consecutive stalled frames: the previous stalled frame ended where this one began
    if (!prev || Math.abs(stalls[i].at - stalls[i].gap - prev.at) > 0.5) {
      runStarts.push(stalls[i].at);
    }
  }
  framesAll.push({
    run: run.run,
    frames: fr.length,
    spanS: fr.length ? (fr[fr.length - 1] - fr[0]) / 1000 : 0,
  });
  for (const ph of run.phases) {
    // frames are render-worker wall time (performance.timeOrigin + now), the same clock as Date.now() here
    const inPh = (t) => t >= ph.from && t <= ph.to;
    const s = stalls.filter((x) => inPh(x.at));
    const rs = runStarts.filter(inPh);
    const nGo = gos.filter((g) => g.phase === ph.name).length;
    const secs = (ph.to - ph.from) / 1000;
    let peak = 0;
    for (const t0 of rs) peak = Math.max(peak, rs.filter((t) => t >= t0 && t < t0 + 1000).length);
    const fIn = fr.filter(inPh).length;
    ringRates.push({
      run: run.run,
      phase: ph.name,
      secs: r1(secs),
      framesSeen: fIn,
      stalledFrames: s.length,
      stallRuns: rs.length,
      maxGap: r1(s.length ? Math.max(...s.map((x) => x.gap)) : 0),
      recordsPerS: r1((rs.length + 2 * nGo) / secs),
      rawPerS: r1((s.length + 2 * nGo) / secs),
      peakRunsIn1s: peak,
    });
  }
}

const by = (xs, f) => {
  const m = new Map();
  for (const x of xs) {
    const k = f(x);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(x);
  }
  return m;
};
console.log(`runs: ${runs.length}; jobs answered: ${jobs.length}`);
console.log(
  '\n== slide jobs by phase and role at send (ms = worker arrival -> picture sent; linkMs = link send -> done)',
);
for (const [k, xs] of by(
  jobs.filter((j) => j.kind === 'slide' && j.t === 'done'),
  (j) => `${j.phase} / sent ${j.role}${j.doneRole !== j.role ? ` -> ${j.doneRole}` : ''}`,
)) {
  console.log(`-- ${k}`);
  console.log(`   linkMs   ${dist(xs.map((j) => j.linkMs))}`);
  console.log(`   ms       ${dist(xs.map((j) => j.ms))}`);
  console.log(`   runMs    ${dist(xs.map((j) => j.runMs).filter((x) => x !== undefined))}`);
  console.log(`   busyMs   ${dist(xs.map((j) => j.busyMs ?? 0))}`);
  console.log(`   rasterMs ${dist(xs.map((j) => j.rasterMs ?? 0))}`);
  console.log(`   waitMs   ${dist(xs.map((j) => j.waitMs ?? 0))}`);
  console.log(`   longest  ${dist(xs.map((j) => j.longestMs ?? 0))}`);
}
console.log('\n== every answered job (any kind): run time in the worker (ms - waitMs) and longest slice');
console.log(`   runMs   ${dist(jobs.map((j) => j.runMs).filter((x) => x !== undefined))}`);
console.log(`   longest ${dist(jobs.map((j) => j.longestMs ?? 0))}`);
console.log(
  `   over 400 ms run: ${jobs.filter((j) => (j.runMs ?? 0) > 400).length}; over 120 ms slice: ${jobs.filter((j) => (j.longestMs ?? 0) > 120).length}`,
);
console.log(`   errors: ${jobs.filter((j) => j.t === 'error').length}`);
console.log('\n== per GO: jobs sent, slide jobs, warm jobs, keys cancelled, max jobs in flight (link view)');
for (const [k, xs] of by(perGo, (g) => g.phase))
  console.log(
    `-- ${k} (${xs.length} GOs): jobs ${dist(xs.map((g) => g.jobs))}; slide ${dist(xs.map((g) => g.slideJobs))}; warm ${dist(xs.map((g) => g.warms))}; cancelled ${dist(xs.map((g) => g.cancels))}; inflight ${dist(xs.map((g) => g.maxInflight))}`,
  );
console.log('\n== jobs in flight when a job is sent (queue depth, link view)');
for (const [k, xs] of by(depth, (d) => d.phase)) console.log(`-- ${k}: ${dist(xs.map((d) => d.inflight))}`);
console.log('\n== flip-ring record rate (stall runs > 25 ms coalesced, plus GO and flip records)');
for (const r of ringRates) console.log(`   ${JSON.stringify(r)}`);
console.log(`   frames: ${JSON.stringify(framesAll)}`);
