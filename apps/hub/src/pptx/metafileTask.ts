/**
 * Worker side of the `pptx-metafile` pool task (design/27 "Metafiles drawn by ordo"): one metafile part of a deck, spilled
 * to disk, as the picture ordo draws of it (`@ordo/pptx-scene` `convertMetafile`), written beside it. A file ordo does
 * not know whole answers why, and stays LibreOffice's.
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { type OutlineFile, outlineSourceOf } from '@ordo/importers/pptx-metafiles.ts';
import { convertMetafile, METAFILE_LIMITS } from '@ordo/pptx-scene/metafile/index.ts';
import type { MetafileTaskInput, MetafileTaskOutput } from './shared.ts';

export async function metafileTask(input: MetafileTaskInput): Promise<MetafileTaskOutput> {
  if (statSync(input.file).size > METAFILE_LIMITS.bytes) return { unsupported: 'limit:bytes' };
  // A font match's slice holds a few of its letters, packed: never one to outline from.
  const faces: OutlineFile[] = input.fonts
    .filter(([, , , , range]) => range === undefined)
    .map(([family, weight, italic, file]) => ({ family, weight, italic, bytes: () => readFileSync(file) }));
  const got = await convertMetafile(new Uint8Array(readFileSync(input.file)), outlineSourceOf(faces));
  if ('unsupported' in got) return got;
  const { kind, mime, width, height, bytes } = got.picture;
  writeFileSync(input.out, bytes);
  return { kind, mime, width, height };
}
