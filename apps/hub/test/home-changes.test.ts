import type { Font, Media, Playlist, Presentation } from '@ordo/domain';
import { HEADER_CHANGE, type Job } from '@ordo/protocol';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { body, buildDeck, para, run, sp } from '../../../packages/pptx-scene/src/test-util.ts';
import { zipParts } from '../../../e2e/pptxdecks.ts';
import { embeddedFontsDeck } from './embeddedDecks.ts';
import { type Client, login, OPERATE_PIN, sleep, song, startHub, type TestHub } from './helpers.ts';

/* What was made or changed on a computer that was away comes to the hub (design/42 step 5, T5.7). */

let hub: TestHub;
let c: Client;
beforeEach(async () => {
  hub = await startHub();
  c = await login(hub.url, OPERATE_PIN);
});
afterEach(() => hub.cleanup());

const as = (change: string) => ({ headers: { [HEADER_CHANGE]: change } });
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const words = (t: string) =>
  sp({ id: 2, x: 914400, y: 914400, cx: 6000000, cy: 1000000, txBody: body(para(run(t))) });
const hashOf = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');

describe('a change sent twice counts once', () => {
  it('a new deck, whatever was done to it at church in between', async () => {
    const mine = { ...song(), rev: 7 };
    const one = await c.json<Presentation>('/presentations?atLeast=7', {
      method: 'POST',
      json: mine,
      ...as('change-1'),
    });
    expect(one).toMatchObject({ id: mine.id, rev: 7 });
    const theirs = await c.json<Presentation>(`/presentations/${mine.id}`, {
      method: 'PUT',
      json: { ...one, title: 'Theirs' },
    });
    expect(theirs.rev).toBe(8);
    const again = await c.json<Presentation>('/presentations?atLeast=7', {
      method: 'POST',
      json: mine,
      ...as('change-1'),
    });
    expect(again).toMatchObject({ title: 'Theirs', rev: 8 });
    expect((await c.json<Presentation[]>('/presentations')).length).toBe(1);
    expect((await c.fetch('/presentations', { method: 'POST', json: mine, ...as('change-2') })).status).toBe(
      409,
    );
  });

  it('a changed deck and a changed playlist', async () => {
    const d = await c.json<Presentation>('/presentations', { method: 'POST', json: song() });
    const put = { method: 'PUT', json: { ...d, title: 'Ours' }, ...as('change-3') };
    const one = await c.json<Presentation>(`/presentations/${d.id}?atLeast=5`, put);
    expect(one).toMatchObject({ title: 'Ours', rev: 5 });
    expect((await c.json<Presentation>(`/presentations/${d.id}?atLeast=5`, put)).rev).toBe(5);

    const items = [{ id: 'i1', kind: 'presentation', presentationId: d.id }];
    const pl = await c.json<{ id: string; rev: number }>('/playlists', {
      method: 'POST',
      json: { id: 'away-playlist', name: 'Saturday', items },
      ...as('change-4'),
    });
    expect(pl.id).toBe('away-playlist');
    const again = await c.json('/playlists', {
      method: 'POST',
      json: { id: 'away-playlist', name: 'Saturday', items },
      ...as('change-4'),
    });
    expect(again).toEqual(pl);
  });

  it('one of a deck or playlist that was deleted here is refused; a new one with its id brings it back', async () => {
    const d = await c.json<Presentation>('/presentations', { method: 'POST', json: song() });
    const pl = await c.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [] },
    });
    for (const at of [`/presentations/${d.id}`, `/playlists/${pl.id}`])
      expect((await c.fetch(at, { method: 'DELETE' })).ok).toBe(true);
    const put = (at: string, json: object, change?: string) =>
      c.fetch(at, { method: 'PUT', json, ...(change ? as(change) : {}) });
    expect((await put(`/presentations/${d.id}`, d, 'change-20')).status).toBe(404);
    expect((await put(`/playlists/${pl.id}`, pl, 'change-21')).status).toBe(404);
    expect((await c.json<Presentation[]>('/presentations')).length).toBe(0);
    const back = await c.fetch('/presentations', { method: 'POST', json: d, ...as('change-22') });
    // Out of the trash, as its next version: what it was before is still in its history.
    expect(back.ok).toBe(true);
    expect((await back.json()).rev).toBe(2);
    expect((await c.json<{ rev: number }[]>(`/presentations/${d.id}/revisions`)).length).toBe(2);
    expect((await c.fetch('/playlists', { method: 'POST', json: pl, ...as('change-23') })).ok).toBe(true);
    expect(await c.json('/trash')).toEqual([]);
    // Somebody's own new item cannot take the id of what is in the trash.
    await c.fetch(`/presentations/${d.id}`, { method: 'DELETE' });
    expect((await c.fetch('/presentations', { method: 'POST', json: d })).status).toBe(409);
  });

  it('a picture that was deleted here comes back when the laptop sends it again', async () => {
    const send = (change: string) => {
      const form = new FormData();
      form.append('id', 'pic-9');
      form.append('name', 'Lake');
      form.append('file', new Blob([png], { type: 'image/png' }), 'Lake.png');
      return c.fetch('/media', { method: 'POST', body: form, ...as(change) });
    };
    expect((await send('change-31')).ok).toBe(true);
    await expect.poll(async () => (await c.json<Media>('/media/pic-9')).state).toBe('ready');
    expect((await c.fetch('/media/pic-9', { method: 'DELETE' })).ok).toBe(true);
    // It is there again; the laptop reads it and goes on.
    expect((await send('change-32')).status).toBe(409);
    expect((await c.fetch('/media/pic-9')).ok).toBe(true);
  });

  it('a picture, with the id it was used by', async () => {
    const send = () => {
      const form = new FormData();
      form.append('id', 'pic-1');
      form.append('name', 'Lake');
      form.append('file', new Blob([png], { type: 'image/png' }), 'Lake.png');
      return c.json<Media | Media[]>('/media', { method: 'POST', body: form, ...as('change-5') });
    };
    expect([await send()].flat()[0]!.id).toBe('pic-1');
    expect([await send()].flat()[0]!.id).toBe('pic-1');
    expect((await c.json<Media[]>('/media')).length).toBe(1);
  });
});

it('the files of a deck: only what the hub has not, and nothing but what a deck holds', async () => {
  const deck = zipParts(buildDeck({ slides: [{}] }));
  const none = hashOf(Buffer.from('never sent'));
  const have = (hashes: string[]) => c.json('/files/have', { method: 'POST', json: { hashes } });
  expect(await have([hashOf(deck), none])).toEqual({ have: [] });
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(deck)]), hashOf(deck));
  await c.json('/files/kept', { method: 'POST', body: form });
  expect(await have([hashOf(deck), none])).toEqual({ have: [hashOf(deck)] });
  const other = new FormData();
  other.append('file', new Blob(['<script>1</script>']), 'x');
  expect((await c.fetch('/files/kept', { method: 'POST', body: other })).status).toBe(415);
});

it('the hub’s own drawing of a deck that came from away leaves an edited slide alone', async () => {
  // A deck as the hub itself imports it, so the slides are what an import makes.
  const file = zipParts(buildDeck({ slides: [{ shapes: words('One') }, { shapes: words('Two') }] }));
  const form = new FormData();
  form.append('renderer', 'native');
  form.append('file', new Blob([new Uint8Array(file)]), 'Talk.pptx');
  let job = await c.json<Job>('/import/document', { method: 'POST', body: form });
  for (let i = 0; i < 200 && !['done', 'error'].includes(job.state); i++) {
    await sleep(50);
    job = await c.json<Job>(`/jobs/${job.id}`);
  }
  expect(job.state).toBe('done');
  const [made] = await c.json<Presentation[]>('/presentations');
  const slides = made!.sections.flatMap((s) => s.slides);
  expect(slides.length).toBe(2);
  // Away, a picture could not be drawn on both; the second was then changed by hand.
  const away: Presentation = structuredClone({ ...made!, id: 'away-deck', rev: 3 });
  const [a, b] = away.sections.flatMap((s) => s.slides);
  a!.pptx = { ...a!.pptx!, missing: ['chart'] };
  b!.pptx = { ...b!.pptx!, missing: ['chart'] };
  b!.objects = [];
  await c.json('/presentations?atLeast=3', { method: 'POST', json: away, ...as('change-9') });
  const missing = async () =>
    (await c.json<Presentation>('/presentations/away-deck')).sections
      .flatMap((s) => s.slides)
      .map((s) => !!s.pptx?.missing);
  for (let i = 0; i < 200 && (await missing())[0]; i++) await sleep(50);
  expect(await missing()).toEqual([false, true]);
});

it('the fonts in the PowerPoint of a deck that came from away', async () => {
  const face = {
    typeface: 'Retreat Script',
    slot: 'regular' as const,
    part: 'ppt/fonts/font1.fntdata',
    bytes: new Uint8Array(await readFile('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')),
  };
  const file = zipParts(embeddedFontsDeck([face]));
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(file)]), hashOf(file));
  await c.json('/files/kept', { method: 'POST', body: form });
  const p = song();
  await c.json('/presentations', {
    method: 'POST',
    json: { ...p, source: { kind: 'pptx', fileId: hashOf(file) } },
    ...as('change-30'),
  });
  const own = async () => (await c.json<Font[]>('/fonts')).filter((f) => f.scope === p.id);
  for (let i = 0; i < 200 && !(await own()).length; i++) await sleep(50);
  expect((await own()).map((f) => f.family)).toEqual(['Retreat Script']);
});

it('a service that ran elsewhere is in the list with its own times, once, and never ends one that runs here', async () => {
  const p = await c.json<Presentation>('/presentations', { method: 'POST', json: song() });
  const items = [{ id: 'i1', kind: 'presentation', presentationId: p.id }];
  const pl = await c.json<Playlist>('/playlists', { method: 'POST', json: { name: 'Sunday', items } });
  const run = async () =>
    c.json('/live/events', { method: 'POST', json: { k: 'goLive', playlistId: pl.id } });
  await run();
  type Past = { id: string; name: string; startedAt: number; endedAt?: number };
  const past = () => c.json<Past[]>('/services');
  for (let i = 0; i < 100 && !(await past()).length; i++) await sleep(20);
  const [here] = await past();
  const copy = {
    ...(await c.json<{ state: { resolved: object } }>('/live')).state.resolved,
    presentations: { [p.id]: { ...p, title: 'As it was fixed' } },
  };
  const at = Date.now() - 3 * 3600_000;
  const record = { id: 'held-1', startedAt: at, endedAt: at + 1000, copy };
  for (let i = 0; i < 2; i++)
    expect((await c.fetch('/services', { method: 'POST', json: record })).status).toBe(204);
  expect((await past()).map((s) => [s.id, s.endedAt])).toEqual([
    [here!.id, undefined],
    ['held-1', at + 1000],
  ]);
  expect(JSON.stringify(await c.json('/services/held-1'))).toContain('As it was fixed');
  // One that runs here is this hub's to end.
  await c.fetch('/services', { method: 'POST', json: { ...record, id: here!.id } });
  expect((await past())[0]!.endedAt).toBeUndefined();
}, 20_000);
