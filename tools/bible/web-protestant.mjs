// Makes apps/hub/assets/bible/web-protestant.json: the World English Bible, Protestant edition, that comes with ordo
// (design/33 §6). The source is eBible.org's USFM of the updated 66-book edition, unpacked to a folder:
//   https://ebible.org/Scriptures/engwebp_usfm.zip
//   node tools/bible/web-protestant.mjs <folder> <the date the files carry, e.g. 2026-12-24>
// The words are left exactly as they are ("World English Bible" is eBible.org's trademark, for the unchanged text only).
// Footnotes, cross references and headings are left out; a new line of poetry is a line break. `paragraphs` has the
// verses, after a chapter's first, that begin a paragraph; a negative one goes on from a quotation inside a paragraph.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir, date] = process.argv.slice(2);
if (!dir || !/^\d{4}-\d\d-\d\d$/.test(date ?? '')) {
  console.error('Usage: node tools/bible/web-protestant.mjs <folder of .usfm files> <YYYY-MM-DD>');
  process.exit(1);
}
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const table = readFileSync(join(root, 'packages/domain/src/bibleRef.ts'), 'utf8');
const ids = [...table.matchAll(/(?:^|`)([0-9A-Z]{3})\|/gm)].map((m) => m[1]);
const files = readdirSync(dir);

function book(id) {
  let t = readFileSync(
    join(
      dir,
      files.find((f) => f.endsWith(`-${id}engwebp.usfm`)),
    ),
    'utf8',
  );
  t = t.replace(/\\([fx])\s[\s\S]*?\\\1\*/g, '');
  t = t.replace(/\\\+?(w|wh)\s([^|\\]*)(?:\|[^\\]*)?\\\+?\1\*/g, '$2');
  t = t.replace(/\\\+?(?:wj|k|bk|qs)\*/g, '').replace(/\\\+?(?:wj|k|bk|qs)\s/g, '');
  const chapters = [];
  const paragraphs = {};
  let c = 0;
  let v = 0;
  let prev;
  let starts = 0;
  let line = false;
  let gap = false;
  for (const tok of t.split(/(?=\\[a-z])/)) {
    const m = /^\\([a-z]+)\d*\s?([\s\S]*)$/.exec(tok);
    if (!m) continue;
    const k = m[1];
    let x = m[2].replace(/\s+/g, ' ');
    if (k === 'c') {
      c = Number.parseInt(x, 10);
      v = 0;
      prev = undefined;
      starts = 0;
      gap = false;
      chapters[c - 1] = [];
      continue;
    }
    if (!c) continue;
    if (k === 'b') {
      gap = true;
      continue;
    }
    if (['p', 'm', 'pi', 'mi', 'nb', 'li', 'q'].includes(k)) {
      const poetry = k === 'q';
      if (!poetry) starts = Math.max(starts, ['m', 'mi', 'nb'].includes(k) || (prev === 'q' && !gap) ? 1 : 2);
      else if (prev === 'q') starts = Math.max(starts, gap ? 2 : 0);
      else starts = Math.max(starts, gap ? 2 : 1);
      if (k === 'li' && prev === 'li') starts = 0;
      prev = k === 'li' ? 'li' : poetry ? 'q' : 'p';
      gap = false;
      line = poetry;
    } else if (k === 'v') {
      const n = /^(\d+) ?/.exec(x);
      v = Number(n[1]);
      if (/^\d+-/.test(x)) throw new Error(`${id} ${c}: verses joined at ${x}`);
      if (starts && v > 1) (paragraphs[c] ??= []).push(starts === 2 ? v : -v);
      starts = 0;
      line = false;
      chapters[c - 1][v - 1] = x.slice(n[0].length).trim();
      continue;
    } else if (
      ['s', 'ms', 'd', 'sp', 'cl', 'r', 'mt', 'is', 'ip', 'ili', 'toc', 'h', 'ide', 'id'].includes(k)
    ) {
      if (['s', 'ms', 'sp'].includes(k)) gap = true;
      continue;
    } else throw new Error(`${id} ${c}:${v}: \\${k} is not known`);
    x = x.trim();
    if (x && v) {
      const had = chapters[c - 1][v - 1];
      chapters[c - 1][v - 1] = (had + (line && had ? '\n' : ' ') + x).trim();
      line = false;
      starts = 0;
    }
  }
  const tidy = (s = '') => s.replace(/ +/g, ' ').replace(/ +([,.;:!?’”])/g, '$1');
  return { chapters: chapters.map((ch) => Array.from(ch, tidy)), paragraphs };
}

const books = {};
const paragraphs = {};
for (const id of ids) {
  const b = book(id);
  if (/[\\|]/.test(JSON.stringify(b.chapters).replace(/\\["n]/g, ''))) throw new Error(`${id}: marks left`);
  books[id] = b.chapters;
  paragraphs[id] = b.paragraphs;
}
const lines = Object.entries(books).map(
  ([id, ch]) => `"${id}":[\n${ch.map((x) => JSON.stringify(x)).join(',\n')}]`,
);
writeFileSync(
  join(root, 'apps/hub/assets/bible/web-protestant.json'),
  `{"name":"World English Bible, Protestant edition","source":"https://ebible.org/Scriptures/engwebp_usfm.zip","date":"${date}","books":{\n${lines.join(',\n')}},\n"paragraphs":${JSON.stringify(paragraphs)}}\n`,
);
console.log(`${ids.length} books, ${Object.values(books).flat(2).filter(Boolean).length} verses with words`);
