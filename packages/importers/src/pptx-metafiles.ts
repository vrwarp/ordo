/**
 * Windows metafiles of an import drawn by ordo (`METAFILE_ON`, design/27 "Metafiles drawn by ordo"), the import core's
 * one rule for the hub and the client: which files of a deck are read (`metafilesToDraw`), so both answer alike, and
 * the library's faces their words are outlined with (`outlineSourceOf`).
 */
import { METAFILE_ON } from '@ordo/domain/pptxWeb016.ts';
import {
  METAFILE_LIMITS,
  type MetafilePicture,
  outlineFace,
  type OutlineFace,
  type OutlineSource,
} from '@ordo/pptx-scene/metafile/index.ts';
import { DRAWN_METAFILES, extensionOf, type PictureHeader } from '@ordo/pptx-scene/picture.ts';
import type { SceneScan } from './pptx-scan.ts';

/** The metafiles one import reads, and how long it may take over them: the rest wait for LibreOffice, as before. */
export const METAFILE_DECK_LIMITS = { files: 200, bytes: 256 * 1024 * 1024, ms: 60_000 } as const;

/**
 * The metafile parts of a deck to read, in the order its slides first show them, within the limits by the sizes the
 * file declares (`sizeOf`). One left out for its size leaves room for those after it.
 */
export function metafilesToDraw(
  scan: Pick<SceneScan, 'metafiles'>,
  sizeOf: (part: string) => number | undefined,
  on: boolean = METAFILE_ON,
): string[] {
  if (!on) return [];
  const out: string[] = [];
  let bytes = 0;
  for (const part of new Set(scan.metafiles.flatMap(([, parts]) => parts))) {
    if (out.length >= METAFILE_DECK_LIMITS.files) break;
    const size = sizeOf(part);
    if (!DRAWN_METAFILES.has(extensionOf(part)) || size === undefined) continue;
    if (size > METAFILE_LIMITS.bytes || bytes + size > METAFILE_DECK_LIMITS.bytes) continue;
    bytes += size;
    out.push(part);
  }
  return out;
}

/** What the converter is told of a converted metafile (`ParseOptions.pictureSize`), alike on the hub and the client. */
export function metafileHeader(p: Pick<MetafilePicture, 'mime' | 'width' | 'height'>): PictureHeader {
  return { w: p.width, h: p.height, alpha: p.mime !== 'image/jpeg' };
}

/** A face the outlines may come from; `bytes` is asked once, when a picture's words first need the face. */
export type OutlineFile = {
  family: string;
  weight: number;
  italic: boolean;
  bytes: () => Uint8Array | undefined;
};

/** The largest face files read, and their number, for one picture. */
const FACE_BYTES = 32 * 1024 * 1024;
const FACES_READ = 24;

/** The faces of a list by family, the nearest weight and slant first; a file without outlines is passed over. */
export function outlineSourceOf(faces: readonly OutlineFile[]): OutlineSource {
  const byFamily = new Map<string, OutlineFile[]>();
  for (const f of faces) {
    const k = f.family.trim().toLowerCase();
    const list = byFamily.get(k);
    if (list) list.push(f);
    else byFamily.set(k, [f]);
  }
  const read = new Map<OutlineFile, OutlineFace | undefined>();
  const faceOf = (f: OutlineFile) => {
    if (!read.has(f)) {
      let v: OutlineFace | undefined;
      if (read.size < FACES_READ)
        try {
          const b = f.bytes();
          if (b && b.length <= FACE_BYTES) v = outlineFace(b);
        } catch {
          v = undefined; // a file that cannot be read is no face
        }
      read.set(f, v);
    }
    return read.get(f);
  };
  const asked = new Map<string, OutlineFace | undefined>();
  return (family, bold, italic) => {
    const k = family.trim().toLowerCase();
    const key = `${k}\0${bold}\0${italic}`;
    if (asked.has(key)) return asked.get(key);
    const far = (f: OutlineFile) =>
      Math.abs(f.weight - (bold ? 700 : 400)) + (f.italic === italic ? 0 : 1_000);
    let v: OutlineFace | undefined;
    for (const f of [...(byFamily.get(k) ?? [])].sort((a, b) => far(a) - far(b))) if ((v = faceOf(f))) break;
    asked.set(key, v);
    return v;
  };
}
