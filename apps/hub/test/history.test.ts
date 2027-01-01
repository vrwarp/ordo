/** design/39 step 3: what was run, what was deleted, and what was set on a media item before. */
import { readFileSync } from 'node:fs';
import { type Media, newId, type Playlist, type Presentation } from '@ordo/domain';
import type {
  LiveSummaryRes,
  MediaSettings,
  PastService,
  PlaylistRestoreRes,
  RevisionInfo,
  Settings,
  TrashRow,
} from '@ordo/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { Trash } from '../src/trash.ts';
import { fixtures } from './fixtures.ts';
import { type Client, login, OPERATE_PIN, song, startHub, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

async function setup() {
  hub = await startHub();
  const op = await login(hub.url, OPERATE_PIN);
  const fd = new FormData();
  fd.append('file', new Blob([readFileSync(fixtures.png(hub.dir))]), 'back.png');
  const media = await op.json<Media>('/media', { method: 'POST', body: fd });
  await expect.poll(() => hub!.lib.media.must(media.id).state, { timeout: 30_000 }).toBe('ready');
  const p = await op.json<Presentation>('/presentations', { method: 'POST', json: song('Grace') });
  const other = await op.json<Presentation>('/presentations', { method: 'POST', json: song('Same') });
  const pl = await op.json<Playlist>('/playlists', {
    method: 'POST',
    json: {
      name: 'Sunday',
      items: [
        { id: newId(), kind: 'presentation', presentationId: p.id },
        { id: newId(), kind: 'presentation', presentationId: other.id },
        { id: newId(), kind: 'media', mediaId: media.id },
      ],
    },
  });
  return { op, media: hub.lib.media.must(media.id), p, other, pl };
}
const del = async (op: Client, path: string) =>
  expect((await op.fetch(`${path}?force=1`, { method: 'DELETE' })).status).toBe(204);
const trash = (op: Client) => op.json<TrashRow[]>('/trash');
const event = (op: Client, json: object) => op.json('/live/events', { method: 'POST', json });

describe('the trash of Booth, without accounts', () => {
  it('has the playlist, the deck and the file that were deleted, and gives them back as they were', async () => {
    const { op, media, p, pl } = await setup();
    await op.json(`/playlists/${pl.id}`, { method: 'PUT', json: { ...pl, name: 'Sunday 9:30' } });
    const before = {
      playlist: await op.json(`/playlists/${pl.id}`),
      versions: await op.json<RevisionInfo[]>(`/playlists/${pl.id}/revisions`),
      deck: await op.json(`/presentations/${p.id}`),
      deckVersions: await op.json(`/presentations/${p.id}/revisions`),
      media: await op.json(`/media/${media.id}`),
    };
    expect(before.versions.length).toBeGreaterThan(1);
    for (const path of [`/playlists/${pl.id}`, `/presentations/${p.id}`, `/media/${media.id}`])
      await del(op, path);
    const rows = await trash(op);
    expect(rows.map((r) => [r.kind, r.name, r.placeName, r.decks]).sort()).toEqual([
      ['media', media.name, 'Booth', 0],
      ['playlist', 'Sunday 9:30', 'Booth', 0],
      ['presentation', 'Grace', 'Booth', 1],
    ]);
    // Nothing takes its file meanwhile.
    await hub!.collector.run?.();
    expect((await op.fetch(`/files/${media.original.hash}`)).status).toBe(200);
    for (const r of rows) await op.json(`/trash/${r.id}/restore`, { method: 'POST' });
    expect({
      playlist: await op.json(`/playlists/${pl.id}`),
      versions: await op.json(`/playlists/${pl.id}/revisions`),
      deck: await op.json(`/presentations/${p.id}`),
      deckVersions: await op.json(`/presentations/${p.id}/revisions`),
      media: await op.json(`/media/${media.id}`),
    }).toEqual(before);
    expect(await trash(op)).toEqual([]);
    expect(hub!.db.prepare(`SELECT COUNT(*) AS n FROM pinned_files`).get()).toEqual({ n: 0 });
  });

  it('lets the file go when it is deleted for good, or after thirty days', async () => {
    const { op, media, pl } = await setup();
    await del(op, `/playlists/${pl.id}`);
    await del(op, `/media/${media.id}`);
    const at = async () => (await op.fetch(`/files/${media.original.hash}`)).status;
    const row = (await trash(op)).find((r) => r.kind === 'media')!;
    await op.fetch(`/trash/${row.id}`, { method: 'DELETE' });
    expect(await at()).toBe(404);
    const bin = new Trash({ ...hub!, live: { known: () => true, mode: () => 'idle' } } as never);
    expect(await bin.expire()).toBe(0);
    expect(await bin.expire(Date.now() + 31 * 86_400_000)).toBe(1);
    expect(await trash(op)).toEqual([]);
  });

  it('keeps a file that another item has as well', async () => {
    const { op, media } = await setup();
    hub!.lib.media.insert({ ...media, id: 'twin' });
    await del(op, `/media/${media.id}`);
    await op.fetch(`/trash/${(await trash(op))[0]!.id}`, { method: 'DELETE' });
    expect((await op.fetch(`/files/${media.original.hash}`)).status).toBe(200);
  });
});

describe('the services that were run', () => {
  async function ran() {
    const s = await setup();
    await event(s.op, { k: 'goLive', playlistId: s.pl.id });
    const { id } = (await s.op.json<LiveSummaryRes>('/live/summary')).started!;
    await event(s.op, { k: 'endService', at: Date.now() });
    await hub!.lib.services.ended(id!, 5000);
    // It is written beside the running hub, and nobody waits for it.
    await expect
      .poll(async () => (await s.op.fetch(`/services/${id}`)).status, { timeout: 30_000 })
      .toBe(200);
    // Two months later: one song was changed, the file deleted for good, the playlist too.
    const text = JSON.stringify(await s.op.json(`/presentations/${s.p.id}`));
    await s.op.json(`/presentations/${s.p.id}`, {
      method: 'PUT',
      json: { ...JSON.parse(text), title: 'Grace, new words' },
    });
    await del(s.op, `/playlists/${s.pl.id}`);
    await del(s.op, `/media/${s.media.id}`);
    for (const r of await trash(s.op)) await s.op.fetch(`/trash/${r.id}`, { method: 'DELETE' });
    return { ...s, id: id! };
  }

  it('are listed, and each can be read as it was', async () => {
    const { op, id, p } = await ran();
    const [s] = await op.json<PastService[]>('/services');
    expect(s).toMatchObject({ id, name: 'Sunday', decks: 2, endedAt: expect.any(Number) });
    expect(s).not.toHaveProperty('room');
    const copy = await op.json<{ presentations: Record<string, Presentation> }>(`/services/${id}`);
    expect(copy.presentations[p.id]!.title).toBe('Grace');
    expect((await op.fetch('/services/none')).status).toBe(404);
  });

  it('show a picture that was deleted for good since', async () => {
    const { op, media } = await ran();
    expect((await op.fetch(`/media/${media.id}`)).status).toBe(404);
    expect((await op.fetch(`/files/${media.original.hash}`)).status).toBe(200);
  });
  it('make a playlist with the slides as they were, which goes live', async () => {
    const { op, id, p, other, media } = await ran();
    const { playlist, leftOut } = await op.json<PlaylistRestoreRes>(`/services/${id}/playlist`, {
      method: 'POST',
      json: { asItWas: true },
    });
    expect(leftOut).toBe(0);
    expect(playlist.name).toMatch(/^Sunday \(\d{4}-\d\d-\d\d\)$/);
    const [first, second, third] = playlist.items as unknown as { presentationId: string; mediaId: string }[];
    // The one that was changed is there twice now; the one that was not is itself.
    expect(first!.presentationId).not.toBe(p.id);
    expect((await op.json<Presentation>(`/presentations/${first!.presentationId}`)).title).toMatch(
      /^Grace \(as on \d+ \w+ \d{4}\)$/,
    );
    expect(second!.presentationId).toBe(other.id);
    expect(third!.mediaId).toBe(media.id);
    await event(op, { k: 'goLive', playlistId: playlist.id });
    expect(hub!.live.state.mode).toBe('live');
  });

  it('or one with the decks of today, without what is gone', async () => {
    const { op, id, p } = await ran();
    const r = await op.json<PlaylistRestoreRes>(`/services/${id}/playlist`, {
      method: 'POST',
      json: { asItWas: false },
    });
    expect(r.leftOut).toBe(1);
    expect(r.playlist.items).toHaveLength(2);
    expect(r.playlist.items[0]).toMatchObject({ presentationId: p.id });
  });

  it('whose sections do not keep the countdown of that day', async () => {
    const { op, pl } = await setup();
    const head = { id: 'head', kind: 'header', title: 'Before', part: { typeId: 'part-before' } } as const;
    await op.json(`/playlists/${pl.id}`, {
      method: 'PUT',
      json: { ...pl, serviceTime: '01:52', items: [head, ...pl.items] },
    });
    await event(op, { k: 'goLive', playlistId: pl.id });
    expect(hub!.live.state.resolved!.playlist.items[0]).toHaveProperty('actions');
    const { id } = (await op.json<LiveSummaryRes>('/live/summary')).started!;
    await event(op, { k: 'endService', at: Date.now() });
    await hub!.lib.services.ended(id!, 5000);
    await expect.poll(async () => (await op.fetch(`/services/${id}`)).status, { timeout: 30_000 }).toBe(200);
    for (const asItWas of [true, false]) {
      const r = await op.json<PlaylistRestoreRes>(`/services/${id}/playlist`, {
        method: 'POST',
        json: { asItWas },
      });
      expect(r.playlist.items[0]).toEqual({ ...head, id: expect.any(String) });
    }
  });
});

describe('versions', () => {
  it('of what is set on a media item, with what each changed', async () => {
    const { op, media } = await setup();
    const put = (json: object) => op.json<Media>(`/media/${media.id}`, { method: 'PUT', json });
    await put({ name: 'Sea' });
    await put({ name: 'Sea', tags: ['calm'], loop: true });
    await put({ name: 'Sea' }); // nothing new
    const list = await op.json<RevisionInfo[]>(`/media/${media.id}/revisions`);
    expect(list.map((r) => r.title)).toEqual(['Tags, Loop', 'Name', '']);
    const first = await op.json<MediaSettings>(`/media/${media.id}/revisions/${list[2]!.rev}`);
    expect(first).toMatchObject({ name: media.name, tags: media.tags, loop: media.loop });
    // They come back with it from the trash.
    await del(op, `/media/${media.id}`);
    await op.json(`/trash/${(await trash(op))[0]!.id}/restore`, { method: 'POST' });
    expect(await op.json(`/media/${media.id}/revisions`)).toEqual(list);
  });

  it('say which booth saved them, where the church has more than one', async () => {
    const { op, p } = await setup();
    const save = async () => {
      const d = await op.json<Presentation>(`/presentations/${p.id}`);
      await op.json(`/presentations/${p.id}`, { method: 'PUT', json: d });
      return (await op.json<RevisionInfo[]>(`/presentations/${p.id}/revisions`))[0]!.savedBy;
    };
    expect(await save()).toMatch(/^operate@/);
    hub!.lib.putRooms([
      { id: 'main', name: 'English', shares: [], usual: 'shared' },
      { id: 'hall', name: 'Chinese', shares: [], usual: 'shared' },
    ]);
    expect(await save()).toMatch(/^English \(operate@/);
    expect((await op.json<Settings>('/settings')).rooms).toHaveLength(2);
  });
});
