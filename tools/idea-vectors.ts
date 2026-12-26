/** Makes apps/operator/src/lib/ideaVectors.bin from ideaAbout.ts: node tools/idea-vectors.ts <model module> <songs.json> */
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { textsOf } from '../apps/operator/src/lib/ideaAbout.ts';
import { IDEAS } from '../apps/operator/src/lib/ideas.ts';

const [model, songs] = process.argv.slice(2) as [string, string];
const { embed } = createRequire(import.meta.url)(model) as { embed: (t: string) => Float32Array };
const read = (t: string) => embed(t.toLowerCase());
const all = IDEAS.map((i) => textsOf(i.name).map(read));
// Many kinds of songs; only the averages are kept. What an idea is like to any song says nothing about one.
const list = JSON.parse(readFileSync(songs, 'utf8')) as { sections: { lines: string[] }[] }[];
const dot = (a: Float32Array, b: Float32Array) => a.reduce((s, x, i) => s + x * b[i]!, 0);
const mean = (l: number[]) => l.reduce((a, b) => a + b, 0) / l.length;
const verses = list.map((s) => s.sections.map((x) => read(x.lines.join('. '))));
const usual = all.map((v) => mean(verses.map((song) => mean(song.map((q) => dot(v[1]!, q))))));
const vectors = all.flat();
const out = Buffer.alloc(2 + IDEAS.length * 5 + vectors.length * 384);
out.writeUInt16LE(IDEAS.length, 0);
for (const [i, v] of all.entries()) {
  out.writeUInt8(v.length, 2 + i);
  out.writeFloatLE(usual[i]!, 2 + IDEAS.length + i * 4);
}
let at = 2 + IDEAS.length * 5;
for (const v of vectors) {
  const most = Math.max(...v.map(Math.abs));
  for (const x of v) out.writeInt8(Math.round((x / most) * 127), at++);
}
writeFileSync(new URL('../apps/operator/src/lib/ideaVectors.bin', import.meta.url), out);
console.log(`${vectors.length} vectors, ${out.length} bytes`);
