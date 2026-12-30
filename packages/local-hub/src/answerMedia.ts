/** Media and stored files. */
import { CountdownSpec, GeneratedSpec, isSvgMime, type Media } from '@ordo/domain';
import {
  deleteFile,
  env,
  fail,
  json,
  library,
  noContent,
  notInDemo,
  nowIso,
  putFile,
  save,
  sha256,
  type Ask,
  type LibraryAsk,
  type Res,
  upsert,
} from './env.ts';
import { mediaFromBlob, mimeOfHash, withRaster } from './mediaFiles.ts';

/** Files: the visitor's own (IndexedDB), else the sample service's (on the site). */
export async function answerFiles({ seg }: Ask): Promise<Res | undefined> {
  if (seg[0] === 'files' && seg[1]) {
    // As the hub serves them (design/21): a sandboxed document that loads nothing, and an SVG downloads
    // when opened as a page, so a visitor's SVG never runs script on the demo's origin.
    const safe = (type: string): Record<string, string> => ({
      'content-type': type,
      'content-security-policy': "default-src 'none'; sandbox",
      'x-content-type-options': 'nosniff',
      ...(isSvgMime(type) ? { 'content-disposition': 'attachment' } : {}),
    });
    const own = await env.getFile(seg[1]);
    if (own) return new Response(own, { headers: safe(own.type || 'application/octet-stream') });
    const site = await fetch(env.site(`demo/files/${seg[1]}`));
    if (!site.ok) return site;
    // The site serves the sample's files without an extension: their type is the library's.
    const type = mimeOfHash(await library(), seg[1]) ?? site.headers.get('content-type');
    return new Response(site.body, {
      status: site.status,
      headers: safe(type ?? 'application/octet-stream'),
    });
  }
  return undefined;
}

/** Media. */
export async function answerMedia({ m, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'media') {
    if (m === 'GET' && !seg[1]) return json(l.media);
    if (m === 'GET') {
      const x = l.media.find((y) => y.id === seg[1]);
      return x ? json(x) : fail(404, 'not_found', 'No such media');
    }
    if (m === 'POST' && !seg[1]) {
      const form = await req.formData();
      const files = form.getAll('file').filter((f): f is File => f instanceof File);
      if (!files.length) return fail(400, 'bad_request', 'No file in the upload');
      const rasters = form.getAll('raster').filter((f): f is File => f instanceof File);
      if (rasters.length && (rasters.length > 1 || files.length > 1))
        return fail(400, 'bad_request', 'A still picture comes with exactly one file');
      const posters = form.getAll('poster').filter((f): f is File => f instanceof File);
      const posInt = (k: string): number | undefined => {
        const v = Number(form.get(k));
        return Number.isFinite(v) && v > 0 ? Math.round(v) : undefined;
      };
      const formWidth = files.length === 1 ? posInt('width') : undefined;
      const formHeight = files.length === 1 ? posInt('height') : undefined;
      const formDurationMs = files.length === 1 ? posInt('durationMs') : undefined;
      const isBackground = form.get('isBackground') === 'true' || form.get('isBackground') === '1';
      const recipe = form.get('generated');
      const generated = typeof recipe === 'string' ? GeneratedSpec.parse(JSON.parse(recipe)) : undefined;
      const timer = form.get('countdown');
      const countdown = typeof timer === 'string' ? CountdownSpec.parse(JSON.parse(timer)) : undefined;
      const out: Media[] = [];
      let media = l.media;
      for (const f of files) {
        let item = await mediaFromBlob(f, f.name, {
          isBackground,
          ...(generated ? { generated } : {}),
          ...(countdown ? { countdown } : {}),
        });
        const title = files.length === 1 && String(form.get('name') ?? '').trim();
        if (title) item = { ...item, name: title.slice(0, 200) };
        if (rasters[0]) {
          try {
            item = await withRaster(item, f, rasters[0]);
          } catch (e) {
            return fail(400, 'bad_raster', `${f.name}: ${(e as Error).message}`);
          }
        }
        if (item.kind === 'video') {
          if (posters[0] && files.length === 1 && posters[0].size > 0) {
            const pMime = posters[0].type || 'image/jpeg';
            const pHash = await sha256(posters[0]);
            await putFile(pHash, new Blob([posters[0]], { type: pMime }));
            item = {
              ...item,
              poster: { hash: pHash, bytes: posters[0].size, mime: pMime, path: `files/${pHash}` },
            };
          }
          if (formWidth && !item.width) item = { ...item, width: formWidth };
          if (formHeight && !item.height) item = { ...item, height: formHeight };
          if (formDurationMs && !item.durationMs) item = { ...item, durationMs: formDurationMs };
        }
        const same = media.find((x) => x.original.hash === item.original.hash);
        if (same) {
          if (
            (!same.poster && item.poster) ||
            (!same.width && item.width) ||
            (!same.height && item.height) ||
            (!same.durationMs && item.durationMs)
          ) {
            const patched: Media = {
              ...same,
              poster: same.poster ?? item.poster,
              width: same.width ?? item.width,
              height: same.height ?? item.height,
              durationMs: same.durationMs ?? item.durationMs,
              rev: same.rev + 1,
              updatedAt: nowIso(),
            };
            media = upsert(media, patched);
            out.push(patched);
          } else {
            out.push(same);
          }
        } else {
          media = [...media, item];
          out.push(item);
        }
      }
      await save({ ...l, media });
      return json(out.length === 1 ? out[0] : out, 201);
    }
    if (m === 'PUT' && seg[1]) {
      const patch = (await req.json()) as Partial<Media>;
      const prev = l.media.find((x) => x.id === seg[1]);
      if (!prev) return fail(404, 'not_found', 'No such media');
      const next: Media = {
        ...prev,
        ...patch,
        id: prev.id,
        original: prev.original,
        rev: prev.rev + 1,
        updatedAt: nowIso(),
      };
      await save({ ...l, media: upsert(l.media, next) });
      return json(next);
    }
    if (m === 'DELETE' && seg[1]) {
      const x = l.media.find((y) => y.id === seg[1]);
      if (!x) return fail(404, 'not_found', 'No such media');
      const media = l.media.filter((y) => y.id !== x.id);
      await save({ ...l, media });
      // The visitor's own file goes too, unless another item still uses it (the sample's live on the site).
      for (const h of new Set([x.original.hash, x.delivery?.hash, x.poster?.hash])) {
        if (!h || env.isSeed(h)) continue;
        if (media.some((y) => y.original.hash === h || y.delivery?.hash === h || y.poster?.hash === h))
          continue;
        await deleteFile(h);
      }
      return noContent();
    }
    if (m === 'POST' && seg[2] === 'retry') return notInDemo('Retrying media processing');
    if (seg[1] === 'uploads') return notInDemo('Resumable uploads');
  }
  return undefined;
}
