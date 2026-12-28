/**
 * What a chosen font file says it is, for an upload started from one family's 'Upload' (the Fonts page). The hub files
 * a font under its family name, which is not always the name a presentation asks for: BebasNeue-Book.otf is family
 * 'Bebas Neue', full name 'Bebas Neue Book'. The file is asked before the upload names a family; a file that is
 * another font keeps its own name, and the message says so.
 */
import type { Font } from '@ordo/domain';
import { fileTables } from '@ordo/importers/fonts/face.ts';
import { fontKey } from './fontMatches.ts';

/** Family, full name, PostScript name, typographic family. */
const NAME_IDS: ReadonlySet<number> = new Set([1, 4, 6, 16]);
const MAX_NAME_RECORDS = 10_000;

/** 'TeX Gyre Adventor', 'TeXGyreAdventor' and 'texgyre-adventor' are one name. */
const bare = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Every name a font file gives itself, in all its languages; none when it cannot be read. */
export async function fontFileNames(file: Blob): Promise<string[]> {
  try {
    const table = (await fileTables(file, ['name']))?.get('name');
    if (!table) return [];
    const t = new DataView(table.buffer, table.byteOffset, table.byteLength);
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
