// B1 AB2 (guidance 56 D, O1): the labelled slices of measure.spec.ts runs made with instrument-b1.patch.
// Every asset `done` carries the job's longest slice (longestMs, longestLabel), its slices over SLICE_CAP_MS
// (overCap) and the beat timer's worst lateness since the last report (lateMs). Prints, per label, how often it
// was a job's longest slice and its distribution, the jobs with a slice over the cap by label, and the lateness.
// Main runs (no labels, no lateMs) print their longest slices as (none) and their sync draws by phase, to compare.
// Usage: node tools/b1-phase0/labels.mjs <run-0.json> [<run-1.json> ...]
import { readFileSync } from 'node:fs';

const q = (xs, p) => {
  if (!xs.length) return Number.NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p * s.length) - 1))];
};
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : '-');
const dist = (xs) =>
  `n ${xs.length} p50 ${r1(q(xs, 0.5))} p95 ${r1(q(xs, 0.95))} p99 ${r1(q(xs, 0.99))} max ${r1(xs.length ? Math.max(...xs) : Number.NaN)}`;

const byLabel = new Map();
const over = new Map();
const late = [];
const raster = new Map();
let dones = 0;
let unlabelled = 0;
for (const f of process.argv.slice(2)) {
  const run = JSON.parse(readFileSync(f, 'utf8'));
  const phaseAt = (at) => {
    let ph = 'before';
    for (const g of run.gos) if (g.at <= at) ph = g.phase;
    return ph;
  };
  for (const e of run.log) {
    if (e.d !== 'in' || e.t !== 'done') continue;
    const ph = phaseAt(e.at);
    if (!raster.has(ph)) raster.set(ph, []);
    if (typeof e.rasterMs === 'number') raster.get(ph).push(e.rasterMs);
    dones++;
    const label = e.longestLabel ?? '';
    if (!label) unlabelled++;
    const ms = e.longestMs ?? 0;
    if (!byLabel.has(label)) byLabel.set(label, []);
    byLabel.get(label).push(ms);
    if (e.overCap) over.set(label, (over.get(label) ?? 0) + 1);
    if (typeof e.lateMs === 'number') late.push(e.lateMs);
  }
}
console.log(`done messages ${dones} (longest slice unlabelled: ${unlabelled})`);
console.log('longest slice of a job, by its label:');
for (const [label, xs] of [...byLabel].sort((a, b) => Math.max(...b[1]) - Math.max(...a[1])))
  console.log(`  ${label || '(none)'}: ${dist(xs)}; jobs with a slice over the cap: ${over.get(label) ?? 0}`);
console.log(`beat timer lateness per done (ms): ${dist(late)}`);
console.log('sync draw (rasterMs) by phase:');
for (const [ph, xs] of raster) console.log(`  ${ph}: ${dist(xs)}`);
