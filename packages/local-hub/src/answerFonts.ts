/** Fonts. */
import type { Font } from '@ordo/domain';
import { faceOfFile } from '@ordo/importers/fonts/face.ts';
import {
  deleteFile,
  env,
  fail,
  json,
  noContent,
  notInDemo,
  save,
  type LibraryAsk,
  type Res,
  upsert,
} from './env.ts';
import { storedFont } from './importDocument.ts';

/** Fonts. */
export async function answerFonts({ m, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'fonts') {
    if (m === 'GET' && !seg[1]) return json(l.fonts as Font[]);
    if (seg[1] === 'google' && seg[2] === 'search') return json([]);
    if (m === 'DELETE' && seg[1]) {
      const f = (l.fonts as Font[]).find((x) => x.id === seg[1]);
      if (!f) return fail(404, 'not_found', 'No such font');
      await save({ ...l, fonts: l.fonts.filter((x) => x.id !== seg[1]) });
      if (!env.isSeed(f.file.hash)) await deleteFile(f.file.hash);
      return noContent();
    }
    if (env.away && m === 'POST' && seg[1] === 'upload') {
      const form = await req.formData();
      const f = form.get('file');
      if (!(f instanceof File)) return fail(400, 'bad_request', 'No font file in the upload');
      const face = await faceOfFile(f, f.name);
      if (!face) return fail(415, 'unsupported_font', `${f.name}: not a TTF, OTF, WOFF or WOFF2 font`);
      const asked = form.get('family');
      const family = (typeof asked === 'string' && asked.trim()) || face.family;
      const font = await storedFont(l.fonts as Font[], f, {
        family,
        weight: face.weight,
        style: face.style,
      });
      await save({ ...l, fonts: upsert(l.fonts as Font[], font) });
      return json([font], 201);
    }
    return notInDemo('Adding fonts');
  }
  return undefined;
}
