/**
 * What a chosen font file says it is, for an upload started from one family's 'Upload' (the Fonts page). The hub files
 * a font under its family name, which is not always the name a presentation asks for: BebasNeue-Book.otf is family
 * 'Bebas Neue', full name 'Bebas Neue Book'. The file is asked before the upload names a family; a file that is
 * another font keeps its own name, and the message says so.
 */
import type { Font } from '@ordo/domain';
import { fontKey } from './fontMatches.ts';

/** Family, full name, PostScript name, typographic family. */
const NAME_IDS: ReadonlySet<number> = new Set([1, 4, 6, 16]);
/** As the hub's reader (`FONT_LIMITS`): past these a file is not a real font. */
const MAX_TABLES = 256;
const MAX_NAME_BYTES = 4 * 1024 * 1024;
const MAX_NAME_RECORDS = 10_000;

/** 'TeX Gyre Adventor', 'TeXGyreAdventor' and 'texgyre-adventor' are one name. */
const bare = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const view = async (b: Blob) => new DataView(await b.arrayBuffer());

/** The `name` table of a TTF, OTF or WOFF; undefined for any other file (a WOFF2's tables no browser unpacks). */
async function nameTable(file: Blob): Promise<DataView | undefined> {
  const head = await view(file.slice(0, 44 + MAX_TABLES * 20));
  const sig = head.getUint32(0);
  const woff = sig === 0x774f4646;
  if (!woff && sig !== 0x00010000 && sig !== 0x4f54544f && sig !== 0x74727565) return undefined;
  const [count, first, size] = woff ? [head.getUint16(12), 44, 20] : [head.getUint16(4), 12, 16];
  if (count > MAX_TABLES) return undefined;
  for (let at = first; at < first + count * size; at += size) {
    if (head.getUint32(at) !== 0x6e616d65) continue;
    const from = head.getUint32(at + (woff ? 4 : 8));
    const stored = head.getUint32(at + (woff ? 8 : 12));
    const length = head.getUint32(at + 12);
    if (Math.max(stored, length) > MAX_NAME_BYTES) return undefined;
    const data = file.slice(from, from + stored);
    if (stored >= length) return view(data);
    return new DataView(
      await new Response(data.stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer(),
    );
  }
  return undefined;
}

/** Every name a font file gives itself, in all its languages; none when it cannot be read. */
export async function fontFileNames(file: Blob): Promise<string[]> {
  try {
    const t = await nameTable(file);
    if (!t) return [];
    const count = t.getUint16(2);
    const strings = t.getUint16(4);
    if (count > MAX_NAME_RECORDS) return [];
    const names = new Set<string>();
    for (let r = 6; r < 6 + count * 12; r += 12) {
      if (!NAME_IDS.has(t.getUint16(r + 6))) continue;
      const wide = t.getUint16(r) !== 1;
      const at = strings + t.getUint16(r + 10);
      const end = at + t.getUint16(r + 8);
      let name = '';
      for (let i = at; i + (wide ? 1 : 0) < end; i += wide ? 2 : 1)
        name += String.fromCharCode(wide ? t.getUint16(i) : t.getUint8(i));
      if (name.trim()) names.add(name.trim());
    }
    return [...names];
  } catch {
    return [];
  }
}

/** Whether a font file is the family by one of its own names. Its weight and style stay what the file says. */
export async function fileIsFamily(file: Blob, family: string): Promise<boolean> {
  const wanted = bare(family);
  return wanted !== '' && (await fontFileNames(file)).some((n) => bare(n) === wanted);
}

/** What the page says once a file is on the hub. `family`: the one it was chosen for. */
export function uploadedText(
  file: string,
  added: readonly Pick<Font, 'family' | 'weight' | 'style'>[],
  family?: string,
): { text: string; kind: 'ok' | 'warn' } {
  const face = added[0];
  if (!face) return { text: `Added ${file}.`, kind: 'ok' };
  const text = `Added ${file} as ${face.family} ${face.weight}${face.style === 'italic' ? ' italic' : ''}`;
  if (!family || fontKey(face.family) === fontKey(family)) return { text: `${text}.`, kind: 'ok' };
  return { text: `${text} (the name in the file), so it isn’t used for ${family}.`, kind: 'warn' };
}
