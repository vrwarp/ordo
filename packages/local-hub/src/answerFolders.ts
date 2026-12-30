/** Folders of decks, and of playlists. */
import { newId } from '@ordo/domain';
import { withFolder, withoutFolder } from './pro7.ts';
import { fail, json, noContent, save, type LibraryAsk, type Res, upsert } from './env.ts';

/** Folders of playlists. */
export async function answerPlaylistFolders({ m, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'playlist-folders') {
    const folders = l.playlistFolders ?? [];
    if (m === 'GET') return json(folders);
    if (seg[1] && !folders.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such folder');
    if (m === 'DELETE' && seg[1]) {
      await save({ ...l, ...withoutFolder(l, seg[1]) });
      return noContent();
    }
    const body = (await req.json()) as { id?: string; name?: string; parentId?: string };
    const name = String(body.name ?? '')
      .trim()
      .slice(0, 200);
    if (!name) return fail(400, 'bad_request', 'name: required');
    const f = {
      id: seg[1] ?? body.id ?? newId(),
      name,
      ...(body.parentId ? { parentId: body.parentId } : {}),
    };
    const next = withFolder(folders, f);
    if (typeof next === 'string') return fail(409, 'conflict', next);
    await save({ ...l, playlistFolders: next });
    return json(f, m === 'POST' ? 201 : 200);
  }
  return undefined;
}

/** Folders of decks. */
export async function answerFolders({ m, path, seg, req, l }: LibraryAsk): Promise<Res | undefined> {
  if (seg[0] === 'folders') {
    if (m === 'GET') return json(l.folders);
    if (m === 'DELETE' && seg[1]) {
      if (!l.folders.some((x) => x.id === seg[1])) return fail(404, 'not_found', 'No such folder');
      await save({ ...l, folders: l.folders.filter((x) => x.id !== seg[1]) });
      return noContent();
    }
    if (m !== 'POST' && m !== 'PUT') return fail(404, 'not_found', `${m} ${path} is not part of the demo`);
    const body = (await req.json()) as { id?: string; name: string; parentId?: string };
    const f = {
      id: seg[1] ?? body.id ?? newId(),
      name: String(body.name ?? 'Folder').slice(0, 200),
      parentId: body.parentId,
    };
    await save({ ...l, folders: upsert(l.folders, f) });
    return json(f, m === 'POST' ? 201 : 200);
  }
  return undefined;
}
