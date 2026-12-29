// Puts the walkthrough together:  ORDO_SHOTS=<shots> pnpm exec playwright test e2e/worship --project=chromium, then
//   node tools/worship/walkthrough/build.ts <shots> <out>
// <out> is a folder of static files. The pictures are not kept in the repository: the tests take them anew.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { journeys, plain, short } from '../journeys.ts';

const [shots, out] = process.argv.slice(2);
if (!shots || !out) throw new Error('node tools/worship/walkthrough/build.ts <shots> <out>');
const here = fileURLToPath(new URL('.', import.meta.url));
const requirements: Record<string, string> = {};

for (const l of readFileSync(`${here}../../../docs/prd/16-charts.md`, 'utf8').split('\n')) {
  const r = /^\| ([A-Z]+-\d+) +\| (.*) \| [^|]* \|$/.exec(l);
  if (!r) continue;
  requirements[r[1]!] ??= plain(r[2]!.trim()).replace(' ⚑', '');
}
/** Which device a picture is of, by its shape. */
function device(file: string): 'ipad' | 'pc' | 'phone' {
  const b = readFileSync(file);
  for (let at = 2; at < b.length; at += 2 + b.readUInt16BE(at + 2)) {
    const mark = b[at + 1]!;
    if (mark < 0xc0 || mark > 0xc3) continue;
    const [h, w] = [b.readUInt16BE(at + 5), b.readUInt16BE(at + 7)];
    return w < h * 0.6 ? 'phone' : w / h > 1.5 ? 'pc' : 'ipad';
  }
  throw new Error(`${file} is no JPEG`);
}
mkdirSync(join(out, 'shots'), { recursive: true });
let pictures = 0;
function picture(name: string | undefined) {
  if (!name) return undefined;
  const from = join(shots!, `${name}.jpg`);
  if (!existsSync(from)) throw new Error(`${from} is missing: run the worship specs with ORDO_SHOTS`);
  const file = `${name.replace('/', '-').replace('.', '_')}.jpg`;
  if (!existsSync(join(out!, 'shots', file))) pictures++;
  copyFileSync(from, join(out!, 'shots', file));
  return { file, on: device(from) };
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
      result: i.result,
      says: i.held?.says,
      spec: i.held?.spec,
      why: i.why,
      picture: picture(i.held?.picture),
      requirements: i.requirements,
    })),
  })),
  requirements,
};
for (const f of ['index.html', 'style.css', 'app.js']) copyFileSync(join(here, f), join(out, f));
writeFileSync(join(out, 'data.js'), `const DATA = ${JSON.stringify(data, null, 1)};\n`);
console.log(`${out}: ${pictures} pictures`);
