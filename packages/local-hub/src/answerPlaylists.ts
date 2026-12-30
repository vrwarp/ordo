/** Playlists. */
import { newId, type Playlist, Playlist as PlaylistSchema } from '@ordo/domain';
import { fail, json, noContent, nowIso, save, type LibraryAsk, type Res, upsert } from './env.ts';

/** Playlists. */
export async function answerPlaylists({ m, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'playlists') {
    if (m === 'GET' && !seg[1]) return json(l.playlists);
    if (m === 'GET') {
      const p = l.playlists.find((x) => x.id === seg[1]);
      return p ? json(p) : fail(404, 'not_found', 'No such playlist');
    }
    if (m === 'POST' || m === 'PUT') {
      const body = (await req.json()) as Playlist;
      const id = seg[1] ?? body.id ?? newId();
      const prev = l.playlists.find((x) => x.id === id);
      if (seg[2] === 'folder') {
        const { folderId } = body as { folderId?: string | null };
        if (!prev) return fail(404, 'not_found', 'No such playlist');
        if (folderId && !l.playlistFolders?.some((f) => f.id === folderId))
          return fail(404, 'not_found', 'No such folder');
        const filed = { ...prev, folderId: folderId ?? undefined };
        await save({ ...l, playlists: upsert(l.playlists, filed) });
        return json(filed);
      }
      // Where it is filed is not a part of what is saved, as on the hub.
      const p = PlaylistSchema.parse({
        ...body,
        folderId: prev?.folderId,
        id,
        rev: (prev?.rev ?? 0) + 1,
        updatedAt: nowIso(),
      });
      await save({ ...l, playlists: upsert(l.playlists, p) });
      return json(p, m === 'POST' ? 201 : 200);
    }
    if (m === 'DELETE' && seg[1]) {
      if (!l.playlists.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such playlist');
      await save({ ...l, playlists: l.playlists.filter((x) => x.id !== seg[1]) });
      return noContent();
    }
  }
  return undefined;
}
