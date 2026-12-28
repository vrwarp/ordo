/*
 * What a font file says it is: its family, weight and style. The hub (`apps/hub/src/fonts/sfnt.ts`) and a computer that is
 * away from it (design/42 step 10) read a font added from a USB stick the same way, so it has the same name on both.
 */

export type FontFace = { family: string; weight: number; style: 'normal' | 'italic'; fullName?: string };

/** As the hub's reader (`FONT_LIMITS`): past these a file is not a real font. */
const MAX_TABLES = 256;
const MAX_TABLE_BYTES = 4 * 1024 * 1024;
const MAX_NAME_RECORDS = 10_000;

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

function textAt(t: DataView, at: number, length: number, platform: number): string {
  const wide = platform === 0 || platform === 3;
  const end = Math.min(at + length, t.byteLength);
  let s = '';
  for (let i = at; i + (wide ? 1 : 0) < end; i += wide ? 2 : 1)
    s += String.fromCharCode(wide ? t.getUint16(i) : t.getUint8(i));
  return s;
}

/** name table: id → best string (Windows English first, then Unicode, then Mac). */
export function readNames(name: Uint8Array): Map<number, string> {
  const t = viewOf(name);
  const count = t.getUint16(2);
  if (count > MAX_NAME_RECORDS) throw new Error(`font name table has ${count} records`);
  const strings = t.getUint16(4);
  const best = new Map<number, { score: number; value: string }>();
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    const platform = t.getUint16(r);
    const lang = t.getUint16(r + 4);
    const id = t.getUint16(r + 6);
    const score =
      platform === 3 && lang === 0x409
        ? 4
        : platform === 3
          ? 3
          : platform === 0
            ? 2
            : platform === 1 && lang === 0
              ? 1
              : 0;
    const cur = best.get(id);
    if (cur && cur.score >= score) continue;
    const value = textAt(t, strings + t.getUint16(r + 10), t.getUint16(r + 8), platform)
      .replace(/\0/g, '')
      .trim();
    if (value) best.set(id, { score, value });
  }
  return new Map([...best].map(([k, v]) => [k, v.value]));
}

const WEIGHT_WORDS: [RegExp, number][] = [
  [/hairline|thin/i, 100],
  [/extra[- ]?light|ultra[- ]?light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi[- ]?bold|demi[- ]?bold/i, 600],
  [/extra[- ]?bold|ultra[- ]?bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
];

export function weightFromName(s: string): number {
  for (const [re, w] of WEIGHT_WORDS) if (re.test(s)) return w;
  return 400;
}

/** Family, weight and style from a font's `name`, `OS/2` and `head` tables. Throws if it does not say its family. */
export function faceOfTables(tables: ReadonlyMap<string, Uint8Array>): FontFace {
  const name = tables.get('name');
  if (!name) throw new Error('font has no name table');
  const names = readNames(name);
  const family = names.get(16) ?? names.get(1);
  if (!family) throw new Error('font has no family name');
  const sub = names.get(17) ?? names.get(2) ?? '';
  let weight = weightFromName(sub);
  let italic = /italic|oblique/i.test(sub);
  const os2 = tables.get('OS/2');
  if (os2 && os2.length >= 64) {
    const t = viewOf(os2);
    const w = t.getUint16(4);
    if (w >= 1 && w <= 1000) weight = w < 10 ? w * 100 : w;
    const fsSel = t.getUint16(62);
    italic = italic || (fsSel & 1) === 1 || (fsSel & 0x200) === 0x200;
  } else {
    const head = tables.get('head');
    if (head && head.length >= 46) {
      const mac = viewOf(head).getUint16(44);
      if (mac & 1) weight = Math.max(weight, 700);
      if (mac & 2) italic = true;
    }
  }
  return {
    family,
    weight: Math.round(weight / 100) * 100 || 400,
    style: italic ? 'italic' : 'normal',
    fullName: names.get(4),
  };
}

/** Best-effort family/weight/style from a filename such as `OpenSans-SemiBoldItalic.woff2`. */
export function faceFromFilename(filename: string): FontFace {
  const base = (filename.split(/[\\/]/).pop() ?? filename).replace(/\.[a-z0-9]+$/i, '');
  const [fam, styleRaw = ''] = base.split(/[-_](?=[^-_]*$)/);
  const styleWord = styleRaw || '';
  const family = (fam ?? base)
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .trim();
  return {
    family: family || base,
    weight: weightFromName(styleWord),
    style: /italic|oblique/i.test(styleWord) ? 'italic' : 'normal',
  };
}

/**
 * Tables of a TTF, OTF or WOFF, read in a browser from the file without holding all of it; undefined for any other file
 * (a WOFF2's tables no browser unpacks).
 */
export async function fileTables(
  file: Blob,
  want: readonly string[],
): Promise<Map<string, Uint8Array> | undefined> {
  const bytes = async (b: Blob) => new Uint8Array(await b.arrayBuffer());
  const head = viewOf(await bytes(file.slice(0, 44 + MAX_TABLES * 20)));
  if (head.byteLength < 12) return undefined;
  const sig = head.getUint32(0);
  const woff = sig === 0x774f4646;
  if (!woff && sig !== 0x00010000 && sig !== 0x4f54544f && sig !== 0x74727565) return undefined;
  const [count, first, size] = woff ? [head.getUint16(12), 44, 20] : [head.getUint16(4), 12, 16];
  if (count > MAX_TABLES) return undefined;
  const out = new Map<string, Uint8Array>();
  for (let at = first; at < first + count * size; at += size) {
    const tag = textAt(head, at, 4, 1);
    if (!want.includes(tag)) continue;
    const from = head.getUint32(at + (woff ? 4 : 8));
    const stored = head.getUint32(at + (woff ? 8 : 12));
    const length = head.getUint32(at + 12);
    if (Math.max(stored, length) > MAX_TABLE_BYTES) return undefined;
    const data = file.slice(from, from + stored);
    out.set(
      tag,
      stored >= length
        ? await bytes(data)
        : new Uint8Array(
            await new Response(data.stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(),
          ),
    );
  }
  return out;
}

/** What a chosen font file is, as the hub would say; undefined: it is no font. */
export async function faceOfFile(file: Blob, name: string): Promise<FontFace | undefined> {
  const sig = textAt(viewOf(new Uint8Array(await file.slice(0, 4).arrayBuffer())), 0, 4, 1);
  if (!['\0\x01\0\0', 'OTTO', 'true', 'wOFF', 'wOF2'].includes(sig)) return undefined;
  try {
    const t = await fileTables(file, ['name', 'OS/2', 'head']);
    if (t) return faceOfTables(t);
  } catch {
    // Its tables cannot be read: its file name says it, as on the hub.
  }
  return faceFromFilename(name);
}
