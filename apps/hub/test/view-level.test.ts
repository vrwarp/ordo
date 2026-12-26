/**
 * Booth: view (design/28 §17.10, ADR 0031): a musician reads the plans, the words and the slides, on any device, and can
 * change nothing; the notes and comments of a deck that they see only because Booth has it are not for them.
 */
import { newId, type Playlist, type Presentation } from '@ordo/domain';
import type { AuthMeRes, LibrarySnapshot } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levelOf, onlyLooks, sharesBy, type Viewer, worksInBooth } from '../src/access.ts';
import { AudienceFrames, audienceOf } from '../src/audience.ts';
import { accountsHub, addPerson, type PersonClient, signIn } from './accounts-helpers.ts';
import type { Client, TestHub } from './helpers.ts';
import { deckOf } from './private-world.ts';

const NOTE = 'Pause here and look at the Millers';
const TIP = 'Capo on two';
let hub: TestHub;
let tom: PersonClient;
/** The musician, in Booth and in Decks. */
let sam: PersonClient;
let samDecks: Client;
let sermon: Presentation;
let song: Presentation;
let plan: Playlist;

const text = async (c: Client, path: string) => (await c.fetch(path)).text();
const make = (c: Client, kind: 'slides' | 'song', title: string, notes: string) => {
  const d = deckOf(title) as unknown as Presentation;
  const sections = d.sections.map((s) => ({ ...s, slides: s.slides.map((x) => ({ ...x, notes })) }));
  return c.json<Presentation>('/presentations', { method: 'POST', json: { ...d, kind, sections } });
};
beforeAll(async () => {
  hub = await accountsHub();
  tom = addPerson(hub, { name: 'Tom', booth: 'run', app: 'booth' });
  sam = addPerson(hub, { name: 'Sam', booth: 'view', app: 'booth' });
  samDecks = signIn(hub, sam.id, 'decks');
  sermon = await make(tom, 'slides', 'Sermon', NOTE);
  song = await make(tom, 'song', 'Amazing Grace', TIP);
  plan = await tom.json<Playlist>('/playlists', {
    method: 'POST',
    json: {
      name: 'Sunday',
      items: [sermon, song].map((p) => ({ id: newId(), kind: 'presentation', presentationId: p.id })),
    },
  });
  await tom.json(`/presentations/${sermon.id}/comments`, {
    method: 'POST',
    json: { slideId: sermon.sections[0]!.slides[0]!.id, text: 'Is this too personal?', name: 'Tom' },
  });
});
afterAll(async () => {
  await hub.cleanup();
});

describe('someone who only looks at Booth', () => {
  it('keeps nothing of Booth as a team: no making, moving, deleting or restoring there', async () => {
    const status = async (c: Client, path: string, init?: Parameters<Client['fetch']>[1]) =>
      (await c.fetch(path, init)).status;
    const extra = await make(tom, 'slides', 'Notices', NOTE);
    expect((await samDecks.fetch(`/presentations/${extra.id}`)).status).toBe(200);
    const mine = await samDecks.json<Presentation>('/presentations', {
      method: 'POST',
      json: deckOf('Mine') as unknown as Presentation,
    });
    const body = { method: 'POST', json: deckOf('For Booth') as unknown as Presentation };
    expect(await status(samDecks, '/presentations?place=booth', body)).toBe(403);
    const into = { method: 'POST', json: { place: 'booth' } };
    expect(await status(samDecks, `/presentations/${mine.id}/move`, into)).toBe(403);
    expect(
      await status(samDecks, `/presentations/${extra.id}/move`, { method: 'POST', json: { place: 'mine' } }),
    ).toBe(403);
    expect(await status(samDecks, `/presentations/${extra.id}`, { method: 'DELETE' })).toBe(403);
    // Tom deletes it: it is in Booth's trash, which is not Sam's to see or to bring back.
    expect(
      await status(signIn(hub, tom.id, 'decks'), `/presentations/${extra.id}`, { method: 'DELETE' }),
    ).toBe(204);
    const trash = await signIn(hub, tom.id, 'decks').json<{ id: string; item: string }[]>('/trash');
    const row = trash.find((t) => t.item === extra.id)!;
    expect(await samDecks.json<{ item: string }[]>('/trash')).toEqual([]);
    expect(await status(samDecks, `/trash/${row.id}/restore`, { method: 'POST' })).toBe(404);
    const who = await samDecks.json<{ members: { name: string; can: string }[] }>('/teams/booth');
    expect(who.members.find((m) => m.name === 'Sam')?.can).toBe('view');
  });

  it('is told so, whatever cap their sign-in asked for', async () => {
    expect(await sam.json<AuthMeRes>('/auth/me')).toMatchObject({
      role: 'edit',
      cap: 'view',
      person: { booth: 'view' },
    });
    expect((await samDecks.json<AuthMeRes>('/auth/me')).cap).toBeUndefined();
    expect((await samDecks.json<AuthMeRes>('/auth/me')).role).toBeNull();
  });

  it('reads plans, songs and slides, and not what is written beside a deck', async () => {
    for (const c of [sam, samDecks]) {
      const all = await text(c, '/library/snapshot');
      expect(all).toContain('Amazing Grace');
      expect(all).toContain('Sermon');
      expect(all).not.toContain(NOTE);
      expect(await text(c, '/presentations')).not.toContain(NOTE);
      expect(await text(c, `/presentations/${sermon.id}`)).not.toContain(NOTE);
      expect(await c.json(`/presentations/${sermon.id}/comments`)).toEqual([]);
    }
    const snap = await sam.json<LibrarySnapshot>('/library/snapshot');
    expect(snap.playlists.map((p) => p.id)).toContain(plan.id);
    expect(snap.access?.presentations[sermon.id]?.can).toBe('view');
    // What is beside a song is for who plays it.
    expect(JSON.stringify(snap)).toContain(TIP);
    const since = await text(sam, `/library/snapshot?since=${snap.seq - 1}`);
    expect(since).not.toContain(NOTE);
    // The one who runs services has it all.
    expect(await text(tom, '/library/snapshot')).toContain(NOTE);
  });

  it('changes nothing of Booth’s, from either app', async () => {
    const asks: [string, string, unknown][] = [
      ['PUT', `/presentations/${song.id}`, { ...song, title: 'Mine' }],
      ['PUT', `/presentations/${sermon.id}`, { ...sermon, title: 'Mine' }],
      ['DELETE', `/presentations/${song.id}`, undefined],
      ['PUT', `/playlists/${plan.id}`, { ...plan, name: 'Mine' }],
      ['POST', '/playlists', { name: 'Mine', items: [] }],
      ['POST', `/playlists/${plan.id}/copy`, { name: 'Mine' }],
      ['POST', '/presentations', { ...deckOf('Mine'), kind: 'song' }],
      [
        'POST',
        `/presentations/${sermon.id}/comments`,
        { slideId: sermon.sections[0]!.slides[0]!.id, text: 'Mine', name: 'Sam' },
      ],
      ['POST', '/live/events', { event: { k: 'goLive', playlistId: plan.id } }],
    ];
    for (const c of [sam, samDecks])
      for (const [method, path, json] of asks) {
        const res = await c.fetch(path, { method, ...(json ? { json } : {}) } as never);
        expect([403, 404], `${method} ${path}: ${res.status}`).toContain(res.status);
      }
    expect(await text(tom, '/library/snapshot')).not.toContain('Mine');
  });

  it('makes decks of their own in Decks all the same, and keeps their notes', async () => {
    const own = await make(samDecks, 'slides', 'Band intro', 'Say hello');
    expect(own.sections[0]!.slides[0]!.notes).toBe('Say hello');
    expect(await text(samDecks, '/library/snapshot')).toContain('Say hello');
    // Theirs, not the church's: Booth does not have it.
    expect(await text(tom, '/library/snapshot')).not.toContain('Band intro');
  });

  it('hears of a change without its notes, and others with them', () => {
    const grants = hub.lib.access.grants('presentation', sermon.id);
    const entity = hub.lib.presentations.must(sermon.id);
    const frames = new AudienceFrames([
      { kind: 'presentation', id: sermon.id, rev: 2, entity, grants, seq: 1 } as never,
    ]);
    const v = (booth: 'view' | 'prepare'): Viewer => ({
      kind: 'person',
      id: newId(),
      decks: true,
      booth,
      admin: false,
      teams: [],
    });
    const heard = (x: Viewer) => String(frames.for(audienceOf(x, 'booth', false)));
    expect(heard(v('view'))).toContain('Sermon');
    expect(heard(v('view'))).not.toContain(NOTE);
    expect(heard(v('prepare'))).toContain(NOTE);
  });

  it('by the rule: what somebody shares with them beside Booth is as it was shared', () => {
    const v: Viewer = { kind: 'person', id: 'sam', decks: true, booth: 'view', admin: false, teams: [] };
    expect(worksInBooth(v)).toBe(false);
    expect(levelOf(v, { booth: 'edit' })).toBe('view');
    expect(onlyLooks(v, { booth: 'edit' })).toBe(true);
    expect(sharesBy(v, { booth: 'edit' })).toBeUndefined();
    const lent = { owner: 'maria', booth: 'edit', users: { sam: 'view' } } as const;
    expect(onlyLooks(v, lent)).toBe(false);
    expect(levelOf(v, { ...lent, users: { sam: 'edit' } })).toBe('edit');
  });
});
