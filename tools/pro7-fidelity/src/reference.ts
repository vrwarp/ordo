/**
 * The committed reference corpus (`reference/propresenter`): .pro files with the PNG and JPEG ProPresenter itself
 * exported for every slide. `renderings-manifest.csv` says which picture folders belong to which file.
 */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { isAbsolute, join, normalize } from 'node:path';
import { parseCsvRecords } from './csv.ts';

export const REFERENCE_DEFAULT_DIR = 'reference/propresenter';
export const REFERENCE_MANIFEST = 'renderings-manifest.csv';

export type ReferenceDeck = {
  /** The manifest's `presentation`: the deck's name everywhere (report, baseline, filters). */
  name: string;
  proPath: string;
  proSha256: string;
  slideCount: number;
  /** One path per slide, in slide order. */
  pngPaths: string[];
  jpegPaths: string[];
  source: string;
  version: string;
  platform: string;
};

const COLUMNS = ['presentation', 'pro_file', 'png_folder', 'jpeg_folder', 'slides', 'pro_sha256'] as const;

/** A manifest path below the corpus; one that leaves it throws. */
function inside(dir: string, rel: string): string {
  const n = normalize(rel);
  if (!rel || isAbsolute(rel) || n === '..' || n.startsWith('../')) throw new Error(`unsafe path "${rel}"`);
  return join(dir, n);
}

/** The pictures `slide-<n>.<ext>` of a folder in slide order; a gap, a duplicate or another count throws. */
export function orderSlidePictures(files: readonly string[], ext: RegExp, count: number): string[] {
  const byNumber = new Map<number, string>();
  for (const f of files) {
    const m = /^slide-(\d+)\.([a-z]+)$/i.exec(f);
    if (!m || !ext.test(m[2]!)) continue;
    const n = Number(m[1]);
    if (byNumber.has(n)) throw new Error(`two pictures of slide ${n}: ${byNumber.get(n)}, ${f}`);
    byNumber.set(n, f);
  }
  if (byNumber.size !== count) throw new Error(`${byNumber.size} pictures, the manifest says ${count}`);
  const out: string[] = [];
  for (let n = 1; n <= count; n++) {
    const f = byNumber.get(n);
    if (!f) throw new Error(`no picture of slide ${n}`);
    out.push(f);
  }
  return out;
}

/**
 * Every deck of the corpus, checked: the picture folders hold exactly one PNG and one JPEG per slide. Throws with every
 * problem found, not just the first. The .pro bytes are checked where they are read (`readReferencePro`).
 */
export async function loadReferenceCorpus(dir: string): Promise<ReferenceDeck[]> {
  const manifest = join(dir, REFERENCE_MANIFEST);
  if (!existsSync(manifest)) throw new Error(`no ${REFERENCE_MANIFEST} in ${dir}`);
  const records = parseCsvRecords(await readFile(manifest, 'utf8'));
  const decks: ReferenceDeck[] = [];
  const problems: string[] = [];
  const names = new Set<string>();
  for (const [i, r] of records.entries()) {
    const name = r.presentation ?? '';
    try {
      for (const c of COLUMNS) if (!r[c]) throw new Error(`empty column ${c}`);
      if (names.has(name)) throw new Error('listed twice');
      names.add(name);
      const slideCount = Number(r.slides);
      if (!Number.isInteger(slideCount) || slideCount < 1) throw new Error(`slides "${r.slides}"`);
      const pngDir = inside(dir, r.png_folder!);
      const jpegDir = inside(dir, r.jpeg_folder!);
      const png = orderSlidePictures(await readdir(pngDir), /^png$/i, slideCount);
      const jpeg = orderSlidePictures(await readdir(jpegDir), /^jpe?g$/i, slideCount);
      decks.push({
        name,
        proPath: inside(dir, r.pro_file!),
        proSha256: r.pro_sha256!.toLowerCase(),
        slideCount,
        pngPaths: png.map((f) => join(pngDir, f)),
        jpegPaths: jpeg.map((f) => join(jpegDir, f)),
        source: r.source_name ?? '',
        version: r.propresenter_version ?? '',
        platform: r.platform ?? '',
      });
    } catch (err) {
      problems.push(`record ${i + 1} "${name}": ${(err as Error).message}`);
    }
  }
  if (problems.length) throw new Error(`${REFERENCE_MANIFEST}:\n  ${problems.join('\n  ')}`);
  return decks;
}

/** The deck's .pro bytes; throws when they are not the file the pictures were exported from. */
export async function readReferencePro(deck: ReferenceDeck): Promise<Uint8Array> {
  const bytes = new Uint8Array(await readFile(deck.proPath));
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== deck.proSha256)
    throw new Error(`sha256 ${sha.slice(0, 12)}…, the manifest says ${deck.proSha256.slice(0, 12)}…`);
  return bytes;
}

const MAX_NAME_BYTES = 120;

/**
 * A folder name for a deck: readable (Unicode kept, characters a file system or an artifact upload refuses replaced) and
 * unique, by a hash of the exact name. A slug of ASCII letters alone would give every Arabic title the same folder.
 */
export function safeFolderName(name: string): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}/\\:*?"<>|]+/gu, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[\s.]+/, '');
  let out = '';
  let bytes = 0;
  for (const ch of cleaned) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > MAX_NAME_BYTES) break;
    out += ch;
    bytes += n;
  }
  const hash = createHash('sha256').update(name).digest('hex').slice(0, 8);
  return `${out.replace(/[\s.]+$/, '') || 'deck'}-${hash}`;
}

/** Whether a `--decks` / `--slides` token names the deck: any part of its name, case and accents' form ignored. */
export function deckMatches(name: string, token: string): boolean {
  const norm = (s: string) => s.normalize('NFC').toLowerCase();
  return norm(name).includes(norm(token));
}

/** At most `max` of `items`, spread evenly over the whole list, the same ones every time. */
export function sampleEvenly<T>(items: readonly T[], max: number | undefined): T[] {
  if (max === undefined || items.length <= max) return [...items];
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(items[Math.floor(((i + 0.5) * items.length) / max)]!);
  return out;
}

/**
 * What CI scores on every run (`--subset`): for each defect the reference corpus showed, slides that had it. Named and not
 * sampled, so that a class of defects cannot fall out of it by chance. A new class adds a slide here.
 *
 * No Arabic, Hebrew or Korean: their fonts are not in every font list, and without them the glyphs come from whatever the
 * machine has, which is not the same on CI and where the baseline was written. The importer's own tests hold those.
 */
export const SUBSET: readonly { deck: string; slides: readonly number[]; covers: string }[] = [
  {
    deck: 'grace-bible--Easter22_template',
    slides: [3, 8],
    covers: 'faint text over a picture; Futura BT, which is not Futura',
  },
  {
    deck: 'grace-bible--Find Follow samples',
    slides: [6, 10, 14],
    covers: 'Futura; rotated text, left-aligned without side padding',
  },
  {
    deck: "grace-bible--Firm Foundation (He Won't)",
    slides: [4, 20],
    covers: 'linked text in upright scrolling strips; hollow text on a faded element; strap geometry',
  },
  {
    deck: 'grace-bible--Follow You Anywhere',
    slides: [3, 12, 20],
    covers: 'shrink-to-fit text stored smaller than it is drawn',
  },
  {
    deck: 'grace-bible--Host',
    slides: [5],
    covers: 'text shadow',
  },
  {
    deck: 'grace-bible--Libraries--Sync--Is He Worthy',
    slides: [7],
    covers: 'the gap before a last paragraph; overlapping lines',
  },
  {
    deck: 'grace-bible--Montage (with slides)',
    slides: [16, 22],
    covers: 'text cut at its box (accepted)',
  },
  {
    deck: 'grace-bible--Nadie Como Tú',
    slides: [4, 20, 40],
    covers: 'linked text, text on a single line, line straps',
  },
  {
    deck: 'grace-bible--Scripture Reading',
    slides: [1, 3, 5],
    covers: 'text gradient; line breaks turned into spaces; right-aligned tracking',
  },
  {
    deck: 'grace-bible--_EXAMPLE',
    slides: [1, 5, 10, 11, 14, 16, 17, 18, 19, 20],
    covers:
      'missing fonts regular and bold by \\b; tracking, centred and right-aligned; gradient over a text block',
  },
  {
    deck: 'grace-bible--_EXAMPLE Influence',
    slides: [1, 3, 4, 8, 9, 11, 12],
    covers: "text gradients; Helvetica Neue's weights; leading; a shrunk size that stays; one word per line",
  },
  {
    deck: "grace-bible--_EXAMPLE Lovin' It",
    slides: [1, 7, 8],
    covers: 'capitals by range in a bulleted list; Times',
  },
  {
    deck: 'grace-bible--_EXAMPLE Sermon',
    slides: [3, 4, 5],
    covers: 'bullets and indents; text cut at its box (accepted)',
  },
  {
    deck: 'grace-bible--_EXAMPLE Vivid Dark',
    slides: [2, 3, 5, 7],
    covers: 'rounded rectangle; thin weights; a shrunk size that stays',
  },
  {
    deck: 'j-omega--Libraries--Songs--Forever Reign',
    slides: [1, 6],
    covers: 'Times bold; leading blanks of a centred line',
  },
  {
    deck: 'j-omega--Libraries--Songs--House Of The Lord - A',
    slides: [2, 10],
    covers: 'RTF from Windows; an outline that casts the shadow; mixed runs',
  },
  {
    deck: 'j-omega--Libraries--Songs--In Christ Alone',
    slides: [1, 6],
    covers: 'a slide colour without alpha is see-through',
  },
  {
    deck: 'j-omega--Libraries--Songs--Whom Shall I Fear God Of Angel Armies',
    slides: [3],
    covers: 'Helvetica bold',
  },
  {
    deck: 'manual--builds-transitions-showcase',
    slides: [7],
    covers: 'capitals on part of a text; weight, slope, colour and tracking from the RTF, not the attributes',
  },
  {
    deck: 'manual--chord-chart-amazing-grace',
    slides: [1, 3],
    covers: "a stale family beside the font's name (Century Gothic); chords (accepted)",
  },
  {
    deck: 'manual--kids-creation-story',
    slides: [2, 8],
    covers: 'Comic Sans; rounded rectangle',
  },
  {
    deck: 'manual--kids-memory-verse',
    slides: [2, 5],
    covers: 'element shadows; Comic Sans',
  },
  {
    deck: 'manual--layered-overlap-stress',
    slides: [1, 7],
    covers: 'layers and opacity',
  },
  {
    deck: 'manual--sermon-notes-dense',
    slides: [1, 5],
    covers: '\\b0 beside a bold attribute',
  },
  {
    deck: 'manual--shapes-showcase',
    slides: [1, 3, 5, 8, 9, 10],
    covers: 'shadow direction; arrows from their stored path; corner radius',
  },
  {
    deck: 'manual--text-effects-showcase',
    slides: [1, 2, 3, 4, 7, 8, 9, 10],
    covers: 'outlines and their joins; enlarged text; text transforms; capitals of the box alone',
  },
  {
    deck: "tochyjoe--DCHQ Songs v2 work--out--batch-10--Here's My Victory Dance (Pantocrato)",
    slides: [4, 11, 16, 36],
    covers: 'line height 0.1 with straps (cut lines accepted)',
  },
  {
    deck: 'vifa--Libraries--🎶 Songs--Always On Time • 🇺🇸 + 🇮🇩 🗸',
    slides: [2, 10],
    covers: 'margins; a heavy face the Mac did not have',
  },
];
