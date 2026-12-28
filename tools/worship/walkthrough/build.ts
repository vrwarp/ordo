// Puts the walkthrough together:  ORDO_SHOTS=<shots> pnpm e2e e2e/worship.spec.ts, then
//   node tools/worship/walkthrough/build.ts <shots> <out>
// <out> is a folder of static files. The pictures are not kept in the repository: the tests take them anew.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journeys, plain, short, state } from '../journeys.ts';

const [shots, out] = process.argv.slice(2);
if (!shots || !out) throw new Error('node tools/worship/walkthrough/build.ts <shots> <out>');
const here = fileURLToPath(new URL('.', import.meta.url));
const requirements: Record<string, string> = {};
const release: Record<string, string> = {};
let at = '';
for (const l of readFileSync(`${here}../../../docs/prd/16-charts.md`, 'utf8').split('\n')) {
  const h = /^## (?:Release (.))?/.exec(l);
  if (h) at = h[1] ?? '';
  const r = /^\| ([A-Z]+-\d+) +\| (.*) \| [^|]* \|$/.exec(l);
  if (!r) continue;
  requirements[r[1]!] ??= plain(r[2]!.trim()).replace(' ⚑', '');
  release[r[1]!] ??= at;
}
const data = {
  journeys: journeys().map((j) => ({
    id: j.id,
    title: j.title,
    items: j.items.map((i) => ({
      id: i.id,
      kind: i.kind,
      text: plain(i.text),
      brief: short(i.text, 84),
      shows: plain(i.shows),
      back: plain(i.back),
      state: state(i),
      result: i.result,
      missing: i.missing,
      release:
        state(i) === 'yes'
          ? ''
          : i.requirements
              .map((r) => release[r])
              .filter(Boolean)
              .sort()[0],
      requirements: i.requirements,
    })),
  })),
  requirements,
};
mkdirSync(join(out, 'shots'), { recursive: true });
for (const f of ['index.html', 'style.css', 'screens.js', 'frames.js', 'app.js'])
  copyFileSync(join(here, f), join(out, f));
writeFileSync(join(out, 'data.js'), `const DATA = ${JSON.stringify(data, null, 1)};\n`);
const used = [...readFileSync(join(here, 'frames.js'), 'utf8').matchAll(/shot\('([^']+)'/g)].map(
  (m) => m[1]!,
);
for (const s of new Set(used)) {
  const from = join(shots, `${s}.jpg`);
  if (!existsSync(from)) throw new Error(`${from} is missing: run e2e/worship.spec.ts with ORDO_SHOTS`);
  copyFileSync(from, join(out, 'shots', `${s}.jpg`));
}
console.log(`${out}: ${new Set(used).size} pictures`);
