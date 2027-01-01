/** design/39 §6, step 1: a service runs on the versions it went live with, whatever is done to the library meanwhile. */
import { readFileSync } from 'node:fs';
import type { Media, Playlist, Presentation, TextObject } from '@ordo/domain';
import { newId } from '@ordo/domain';
import type { LeftOutRes, LiveSummaryRes } from '@ordo/protocol';
import { afterEach, describe, expect, it } from 'vitest';
import { FORGOTTEN_MS, readServiceCopy, RECORD_KEPT_MS } from '../src/services.ts';
import { fixtures } from './fixtures.ts';
import { type Client, login, OPERATE_PIN, song, startHub, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});

const event = (op: Client, json: object) => op.json('/live/events', { method: 'POST', json });
const end = (op: Client) => event(op, { k: 'endService', at: Date.now() });
const words = (p: Presentation) => p.sections[0]!.slides[0]!.objects[0] as TextObject;

async function setup() {
  hub = await startHub();
  const op = await login(hub.url, OPERATE_PIN);
  const fd = new FormData();
  fd.append('file', new Blob([readFileSync(fixtures.png(hub.dir))]), 'back.png');
  const media = await op.json<Media>('/media', { method: 'POST', body: fd });
  await expect.poll(() => hub!.lib.media.must(media.id).state, { timeout: 30_000 }).toBe('ready');
  const p = await op.json<Presentation>('/presentations', { method: 'POST', json: song('Grace') });
  const pl = await op.json<Playlist>('/playlists', {
    method: 'POST',
    json: {
      name: 'Sunday',
      items: [
        { id: newId(), kind: 'presentation', presentationId: p.id },
        { id: newId(), kind: 'media', mediaId: media.id },
      ],
    },
  });
  await event(op, { k: 'goLive', playlistId: pl.id });
  const started = async () => (await op.json<LiveSummaryRes>('/live/summary')).started!.id!;
  return { op, media, p, pl, started };
}

describe('a service and the library', () => {
  it('keeps every file it shows while all of it is deleted, and can be read again afterwards', async () => {
    const { op, media, p, pl, started } = await setup();
    const id = await started();
    const file = hub!.live.state.resolved!.media[media.id]!.original.hash;
    const shown = JSON.parse(JSON.stringify(hub!.live.state.resolved));
    for (const path of [`/playlists/${pl.id}`, `/presentations/${p.id}`, `/media/${media.id}`])
      expect((await op.fetch(`${path}?force=1`, { method: 'DELETE' })).status).toBe(204);
    await hub!.collector.run?.();
    expect((await op.fetch(`/files/${file}`)).status).toBe(200);
    await end(op);
    await hub!.lib.services.ended(id, 5000);
    for (const r of await op.json<{ id: string }[]>('/trash'))
      await op.fetch(`/trash/${r.id}`, { method: 'DELETE' });
    expect((await op.fetch(`/files/${file}`)).status).toBe(200);
    expect(hub!.lib.services.get(id)).toMatchObject({ name: 'Sunday', playlistId: pl.id });
    // Written while nothing waits for it (`keepServiceCopy`).
    await expect.poll(() => readServiceCopy(hub!.dir, id), { timeout: 15_000 }).toEqual(shown);

    // A year later the record goes, and its files with it.
    const gone = await hub!.lib.services.expire(hub!.dir, Date.now() + RECORD_KEPT_MS + 1000);
    expect(gone).toContain(file);
    expect(hub!.lib.services.get(id)).toBeUndefined();
    await expect(readServiceCopy(hub!.dir, id)).resolves.toBeUndefined();
  });

  it('keeps the version its fixes are compared with, however often the deck is saved', async () => {
    const { op, p, started } = await setup();
    const slide = p.sections[0]!.slides[0]!;
    const fix = { presentationId: p.id, slideId: slide.id, objectId: words(p).id, text: 'Fixed live' };
    await event(op, { k: 'slide.editText', ...fix });
    // Sixty versions, older than a month: more than the history keeps.
    let now = p;
    for (let i = 0; i < 60; i++)
      now = hub!.lib.savePresentation({ ...now, title: `Grace ${i}` }, { expectedRev: now.rev });
    hub!.db.prepare(`UPDATE presentation_revisions SET saved_at = '2020-01-01T00:00:00.000Z'`).run();
    hub!.lib.pruneRevisions(p.id);
    expect(hub!.lib.revision(p.id, p.rev).rev).toBe(p.rev);
    expect(() => hub!.lib.revision(p.id, p.rev + 1)).toThrow();
    const id = await started();
    await end(op);
    expect(await op.json<LeftOutRes>(`/services/${id}/left-out`)).toEqual({ done: true, leftOut: [] });
    const saved = hub!.lib.presentations.must(p.id);
    expect([saved.title, words(saved).text]).toEqual(['Grace 59', 'Fixed live']);
    // Let go with the end of the service.
    hub!.lib.pruneRevisions(p.id);
    expect(() => hub!.lib.revision(p.id, p.rev)).toThrow();
  });

  it('says which words fixed live were left out, because somebody changed the same ones', async () => {
    const { op, p, started } = await setup();
    const slide = p.sections[0]!.slides[0]!;
    const fix = { presentationId: p.id, slideId: slide.id, objectId: words(p).id, text: 'Fixed live' };
    await event(op, { k: 'slide.editText', ...fix });
    const theirs = structuredClone(p);
    words(theirs).text = 'Changed at home';
    await op.json(`/presentations/${p.id}`, { method: 'PUT', json: theirs });
    const id = await started();
    await end(op);
    expect(await op.json<LeftOutRes>(`/services/${id}/left-out`)).toEqual({
      done: true,
      leftOut: [{ deckId: p.id, title: 'Grace', texts: ['Fixed live'] }],
    });
    expect(words(hub!.lib.presentations.must(p.id)).text).toBe('Changed at home');
  });

  it('a look saved during a service waits until it is shown', async () => {
    const { op } = await setup();
    const looks = await op.json<{ id: string; name: string }[]>('/settings/looks');
    const newer = looks.map((l, i) => (i ? l : { ...l, name: 'Newer' }));
    await op.json('/settings/looks', { method: 'PUT', json: newer });
    const inService = () => hub!.live.state.resolved!.looks.map((l) => l.name);
    expect(inService()).toEqual(looks.map((l) => l.name));
    await event(op, { k: 'looks.show', looks: [newer[0]] });
    expect(inService()).toEqual(newer.map((l) => l.name));
  });

  it('one that was forgotten does not hold up the housekeeping', async () => {
    await setup();
    const { services } = hub!.lib;
    expect(services.recent()).toBe(true);
    expect(services.recent(Date.now() + FORGOTTEN_MS + 1000)).toBe(false);
  });
});
