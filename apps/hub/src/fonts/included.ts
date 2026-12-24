/**
 * The font files that come with the hub for the matches Google Fonts has no font for (`FontMatchFace.included`,
 * `@ordo/domain` standins.ts): apps/hub/assets/match-fonts, unmodified, each with its licence (NOTICE.md there,
 * LICENSES.md here). build.mjs copies the folder next to the bundle, so the image and the demo's VM, which take the hub's
 * dist whole, have it too. A file is only read when someone asks for its match; nothing registers them at start.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FontMatchFace } from '@ordo/domain';

/** The file of each included face, by family and weight. */
export const INCLUDED_FILES: Readonly<Record<string, string>> = {
  'TeX Gyre Adventor 400': 'tex-gyre-adventor/texgyreadventor-regular.otf',
  'TeX Gyre Adventor 700': 'tex-gyre-adventor/texgyreadventor-bold.otf',
  'Selawik 400': 'selawik/selawk.ttf',
  'Selawik 600': 'selawik/selawksb.ttf',
  'Bebas Neue Book 400': 'bebas-neue-book/BebasNeue-Book.otf',
};

/** Where the files are: `match-fonts` next to the bundle, or the source tree's folder (dev and tests). */
export function includedFontsDir(): string {
  const here = import.meta.url;
  return fileURLToPath(new URL(here.endsWith('.ts') ? '../../assets/match-fonts' : './match-fonts', here));
}

/** The bytes of an included face; an error in plain words when this installation lacks its file. */
export async function readIncluded(
  face: Pick<FontMatchFace, 'family' | 'faceWeight'>,
  dir: string,
): Promise<Uint8Array> {
  const name = `${face.family} ${face.faceWeight}`;
  const file = INCLUDED_FILES[name];
  try {
    if (file) return new Uint8Array(await readFile(join(dir, file)));
  } catch {
    // said below
  }
  throw new Error(`The font file of ${name} is missing from this installation of ordo. Reinstall ordo.`);
}
