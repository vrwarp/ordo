/**
 * A person's changes that are not in the deck yet (design/28 §17.4, ADR 0030): kept for them alone on every device, put
 * in by Done and by nothing else, and what becomes of them when the deck or the access to it goes.
 */
import { cpSync } from 'node:fs';
import { newId, type Presentation } from '@ordo/domain';
import type {
  DeckDraftPut,
  DeckDraftRes,
  DeckDraftSaved,
  DraftRow,
  PlaylistCheckRes,
  RevisionInfo,
} from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { restoreBackup } from '../src/backup.ts';
import { DRAFT_DAYS, DRAFTS_PER_PERSON, Drafts, ownWords, slidesChanged } from '../src/drafts.ts';
import { accountsHub, addPerson, type PersonClient, pinIn, signIn } from './accounts-helpers.ts';
import { type Client, client, login, OPERATE_PIN, startHub, tempDir, type TestHub } from './helpers.ts';
import { refusal } from './phones-helpers.ts';
import { bigSlide, fullOf, uploadSlideFile } from './prerender-helpers.ts';
import { deckOf, newPicture, sendMedia } from './private-world.ts';

let hub: TestHub;
let maria: PersonClient;
let phone: Client;
let emil: PersonClient;
beforeAll(async () => {
  hub = await accountsHub();
  maria = addPerson(hub, { name: 'Maria' });
  phone = signIn(hub, maria.id, 'decks', 'light');
  emil = addPerson(hub, { name: 'Emil', booth: 'run' });
});
afterAll(async () => {
  await hub.cleanup();
});

const make = (c: Client, p: Presentation = deckOf('A deck')) =>
  c.json<Presentation>('/presentations', { method: 'POST', json: p });
const words = (p: Presentation, text: string, more: object = {}): Presentation => ({
  ...p,
  sections: p.sections.map((sec) => ({
    ...sec,
    slides: sec.slides.map((s, i) =>
      i
        ? s
        : {
            ...s,
            ...more,
            objects: s.objects.map((o) => (o.type === 'text' ? { ...o, text, runs: undefined } : o)),
          },
    ),
  })),
});
const put = (c: Client, deck: string, d: Partial<DeckDraftPut> & { draft: Presentation }) =>
  c.fetch(`/presentations/${deck}/draft`, {
    method: 'PUT',
    json: { baseRev: d.draft.rev, draftRev: 0, ...d },
  });
const keep = async (c: Client, deck: string, d: Partial<DeckDraftPut> & { draft: Presentation }) => {
  const r = await put(c, deck, d);
  expect(r.status).toBe(200);
  return (await r.json()) as DeckDraftSaved;
};
const draftOf = async (c: Client, deck: string) =>
  (await c.json<DeckDraftRes>(`/presentations/${deck}/draft`)).draft;
const listed = async (c: Client, deck: string) =>
  (await c.json<DraftRow[]>('/drafts')).find((d) => d.presentationId === deck);
const share = (c: Client, deck: string, w: object, can: 'view' | 'edit' | null) =>
  c.json(`/presentations/${deck}/shares`, { method: 'PUT', json: { with: w, can } });
const withUser = (p: PersonClient) => ({ kind: 'user', id: p.id });
const textOf = (p: Presentation) => {
  const o = p.sections[0]!.slides[0]!.objects[0]!;
  return o.type === 'text' ? o.text : undefined;
};

describe('a draft', () => {
  it('waits for its person on every device, leaves the deck as it is, and goes in with Done', async () => {
    const d = await make(maria);
    const one = await keep(phone, d.id, { draft: words(d, 'From the phone'), slideId: 's1' });
    expect(one.draftRev).toBe(1);
    expect(textOf(await maria.json(`/presentations/${d.id}`))).toBe('Words');
    const seen = (await draftOf(maria, d.id))!;
    expect(seen).toMatchObject({ draftRev: 1, baseRev: d.rev, slideId: 's1' });
    expect([textOf(seen.base), textOf(seen.draft)]).toEqual(['Words', 'From the phone']);
    expect(await listed(maria, d.id)).toMatchObject({ title: 'A deck', slides: 1, draftRev: 1 });

    const two = await keep(phone, d.id, { draft: words(d, 'Again'), draftRev: 1 });
    const saved = await maria.json<Presentation>(`/presentations/${d.id}?draft=${two.draftRev}`, {
      method: 'PUT',
      json: words(d, 'Again'),
    });
    expect(textOf(saved)).toBe('Again');
    expect(await draftOf(phone, d.id)).toBeUndefined();
    expect(await listed(phone, d.id)).toBeUndefined();
  });

  it('is nobody else’s: not a fellow editor’s, not an admin’s, not Booth’s', async () => {
    const d = await make(maria);
    await share(maria, d.id, withUser(emil), 'edit');
    await share(maria, d.id, { kind: 'booth' }, 'edit');
    await keep(phone, d.id, { draft: words(d, 'Sanddornzeile') });
    const admin = addPerson(hub, { name: 'Ada', admin: true, booth: 'run' });
    for (const c of [emil, admin, await pinIn(hub, 'booth')]) {
      expect(await draftOf(c, d.id)).toBeUndefined();
      expect(await listed(c, d.id)).toBeUndefined();
      expect((await c.fetch(`/presentations/${d.id}/draft`, { method: 'DELETE' })).status).toBe(204);
      const everything = await Promise.all(
        ['/library/snapshot', `/presentations/${d.id}`, `/presentations/${d.id}/revisions`].map((u) =>
          c.fetch(u).then((r) => r.text()),
        ),
      );
      expect(everything.join()).not.toContain('Sanddornzeile');
    }
    expect(await draftOf(maria, d.id)).toBeDefined();
  });

  it('of another device in between is not written over', async () => {
    const d = await make(maria);
    await keep(phone, d.id, { draft: words(d, 'One') });
    await keep(maria, d.id, { draft: words(d, 'Two'), draftRev: 1 });
    const r = await put(phone, d.id, { draft: words(d, 'Three'), draftRev: 1 });
    expect(r.status).toBe(409);
    expect(await refusal(r)).toMatchObject({ code: 'draft_changed', draftRev: 2 });
    // putting in or dropping the older one leaves the newer
    await phone.json(`/presentations/${d.id}?draft=1`, { method: 'PUT', json: words(d, 'One') });
    await phone.fetch(`/presentations/${d.id}/draft?rev=1`, { method: 'DELETE' });
    expect(textOf((await draftOf(maria, d.id))!.draft)).toBe('Two');
    await phone.fetch(`/presentations/${d.id}/draft`, { method: 'DELETE' });
    expect(await draftOf(maria, d.id)).toBeUndefined();
  });

  it('keeps the version it was made from, whatever happens to the history, and else asks for it', async () => {
    const d = await make(maria);
    await keep(phone, d.id, { draft: words(d, 'Mine') });
    await maria.json(`/presentations/${d.id}`, { method: 'PUT', json: words(d, 'Theirs') });
    hub.lib.db
      .prepare(`DELETE FROM presentation_revisions WHERE presentation_id = ? AND rev = ?`)
      .run(d.id, d.rev);
    await keep(phone, d.id, { draft: words(d, 'Mine too'), draftRev: 1 });
    expect(textOf((await draftOf(maria, d.id))!.base)).toBe('Words');
    await phone.fetch(`/presentations/${d.id}/draft`, { method: 'DELETE' });
    const r = await put(phone, d.id, { draft: words(d, 'Mine'), baseRev: d.rev });
    expect([r.status, (await refusal(r)).code]).toEqual([409, 'draft_base']);
    await keep(phone, d.id, { draft: words(d, 'Mine'), baseRev: d.rev, base: d });
    // Done against the version it was made from is the ordinary conflict: the page keeps both
    const done = await phone.fetch(`/presentations/${d.id}?draft=1`, {
      method: 'PUT',
      json: words(d, 'Mine'),
    });
    expect(done.status).toBe(409);
    expect(await draftOf(phone, d.id)).toBeDefined();
  });

  it('holds only what a save by the same person could', async () => {
    const d = await make(maria);
    const hers = await sendMedia(maria, newPicture(), 'hers.png');
    await share(maria, d.id, withUser(emil), 'view');
    expect((await put(emil, d.id, { draft: words(d, 'x') })).status).toBe(403);
    await share(maria, d.id, withUser(emil), 'edit');
    const taken = await put(emil, d.id, { draft: words(d, 'x', { backgroundMediaId: hers.id }) });
    expect([taken.status, (await refusal(taken)).code]).toEqual([403, 'not_yours_to_use']);
    const timed = await put(phone, d.id, { draft: words(d, 'x', { durationMs: 5000 }) });
    expect([timed.status, (await refusal(timed)).code]).toEqual([403, 'cap']);
    expect((await put(phone, d.id, { draft: { ...d, sections: 'x' } as never })).status).toBe(400);
  });

  it('stays on the phone without a person: a PIN, a hub without accounts', async () => {
    const pin = await pinIn(hub, 'decks');
    const d = await make(pin);
    expect(await pin.json('/drafts')).toEqual([]);
    expect(await pin.json(`/presentations/${d.id}/draft`)).toEqual({});
    const r = await put(pin, d.id, { draft: words(d, 'x') });
    expect([r.status, (await refusal(r)).code]).toEqual([403, 'draft_nobody']);

    const plain = await startHub();
    const c = client(plain.url, (await login(plain.url, OPERATE_PIN)).cookie);
    const p = await make(c);
    expect((await put(c, p.id, { draft: p })).status).toBe(403);
    expect(await c.json(`/presentations/${p.id}/draft`)).toEqual({});
  });
});

describe('a draft whose deck its person has no more', () => {
  it('gives back their own lines and nothing of the deck, and is whole again with the access', async () => {
    const d = await make(maria, deckOf('Hagebuttendeck', { text: 'Schlehenzeile' }));
    await share(maria, d.id, withUser(emil), 'edit');
    await keep(emil, d.id, { draft: words(d, 'Schlehenzeile\nEmil wrote this') });
    await share(maria, d.id, withUser(emil), 'view');
    expect(textOf((await draftOf(emil, d.id))!.draft)).toContain('Emil');
    await share(maria, d.id, withUser(emil), null);
    expect((await emil.fetch(`/presentations/${d.id}/draft`)).status).toBe(404);
    const row = await listed(emil, d.id);
    expect(row).toMatchObject({ lost: true, words: ['Emil wrote this'] });
    expect(JSON.stringify(row)).not.toMatch(/Hagebutten|Schlehen/);
    await share(maria, d.id, withUser(emil), 'edit');
    expect(await listed(emil, d.id)).toMatchObject({ title: 'Hagebuttendeck' });
    await share(maria, d.id, withUser(emil), null);
    expect((await emil.fetch(`/presentations/${d.id}/draft`, { method: 'DELETE' })).status).toBe(204);
    expect(await listed(emil, d.id)).toBeUndefined();
  });

  it('waits out the trash, and is whole when the deck is restored', async () => {
    const deck = await make(maria);
    await keep(phone, deck.id, { draft: words(deck, 'Written before the trash') });
    await maria.json(`/presentations/${deck.id}`, { method: 'DELETE' });
    expect(await listed(phone, deck.id)).toMatchObject({ lost: true, words: ['Written before the trash'] });
    const row = (await maria.json<{ id: string; item: string }[]>('/trash')).find((t) => t.item === deck.id)!;
    await maria.json(`/trash/${row.id}/restore`, { method: 'POST' });
    expect(await listed(phone, deck.id)).not.toHaveProperty('lost');
    expect(textOf((await draftOf(phone, deck.id))!.draft)).toBe('Written before the trash');
  });

  it('and one of a deleted deck', async () => {
    const d = await make(maria);
    await keep(phone, d.id, { draft: words(d, 'Kept') });
    await maria.fetch(`/presentations/${d.id}`, { method: 'DELETE' });
    expect(await listed(phone, d.id)).toMatchObject({ lost: true, words: ['Kept'] });
  });
});

describe('Booth before Go live', () => {
  it('hears whose changes wait, never which deck or what', async () => {
    const d = await make(maria, deckOf('Hagebuttendeck'));
    const booth = await pinIn(hub, 'booth');
    await share(maria, d.id, { kind: 'booth' }, 'view');
    const itemId = newId();
    const list = await booth.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: itemId, kind: 'presentation', presentationId: d.id }] },
    });
    const ask = (c: Client) => c.json<PlaylistCheckRes>(`/playlists/${list.id}/check`);
    expect(await ask(booth)).toEqual({ missing: [] });
    await keep(phone, d.id, { draft: words(d, 'Late') });
    expect(await ask(booth)).toEqual({ missing: [], drafts: [{ itemId, name: 'Maria' }] });
    // a deck taken out of Booth says that, and nothing of a draft
    await share(maria, d.id, { kind: 'booth' }, null);
    const out = await ask(booth);
    expect(out.drafts).toBeUndefined();
    expect(out.missing).toHaveLength(1);
  });

  it('hears of a deck a phone changed in the last day, by whom, and nothing of what a computer saved', async () => {
    const d = await make(maria);
    const booth = await pinIn(hub, 'booth');
    await share(maria, d.id, { kind: 'booth' }, 'view');
    const itemId = newId();
    const list = await booth.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: itemId, kind: 'presentation', presentationId: d.id }] },
    });
    const late = async () => (await booth.json<PlaylistCheckRes>(`/playlists/${list.id}/check`)).late;
    const save = (c: Client, p: Presentation, text: string) =>
      c.json<Presentation>(`/presentations/${d.id}`, {
        method: 'PUT',
        json: { ...words(p, text), rev: p.rev },
      });
    const one = await save(maria, d, 'At her desk');
    expect(await late()).toBeUndefined();
    const two = await save(phone, one, 'On the bus');
    const at = two.updatedAt!;
    expect(await late()).toEqual([{ itemId, at, name: 'Maria' }]);
    await save(maria, two, 'At her desk again');
    expect(await late()).toEqual([{ itemId, at, name: 'Maria' }]);
    const history = await maria.json<RevisionInfo[]>(`/presentations/${d.id}/revisions`);
    expect(history.slice(0, 3).map((r) => r.savedBy)).toEqual(['Maria', 'Maria, phone', 'Maria']);
    hub.lib.db
      .prepare(
        `UPDATE revision_summaries SET saved_at = '2026-01-01T00:00:00.000Z' WHERE presentation_id = ?`,
      )
      .run(d.id);
    expect(await late()).toBeUndefined();
  });

  it('says so to the person themselves, and not of somebody who can no longer put it in', async () => {
    const d = await make(maria);
    await share(maria, d.id, { kind: 'booth' }, 'view');
    await share(maria, d.id, withUser(emil), 'edit');
    const itemId = newId();
    const list = await emil.json<{ id: string }>('/playlists', {
      method: 'POST',
      json: { name: 'Sunday', items: [{ id: itemId, kind: 'presentation', presentationId: d.id }] },
    });
    await keep(emil, d.id, { draft: words(d, 'x') });
    const ask = () => emil.json<PlaylistCheckRes>(`/playlists/${list.id}/check`);
    expect((await ask()).drafts).toEqual([{ itemId, name: 'Emil', mine: true }]);
    await share(maria, d.id, withUser(emil), 'view');
    expect((await ask()).drafts).toBeUndefined();
  });
});

describe('what a draft names', () => {
  it('is not collected while it waits, a slide file, its pages and the version it was made from', async () => {
    const full = fullOf(bigSlide('heavy', 300, 'Heavy'));
    await uploadSlideFile(maria, full.pages);
    const base = deckOf('Heavy');
    const d = await make(maria, {
      ...base,
      sections: [{ ...base.sections[0]!, slides: [...base.sections[0]!.slides, full.standIn] }],
    });
    await keep(phone, d.id, { draft: words(d, 'x') });
    hub.lib.presentations.delete(d.id);
    hub.lib.db.prepare(`DELETE FROM presentation_revisions WHERE presentation_id = ?`).run(d.id);
    const names = [full.name, full.pages.pages[0]!.name];
    expect(names.map((n) => hub.lib.refs.referenced(n, { pictures: false }))).toEqual([true, true]);
    await phone.fetch(`/presentations/${d.id}/draft`, { method: 'DELETE' });
    expect(names.map((n) => hub.lib.refs.referenced(n, { pictures: false }))).toEqual([false, false]);
  });

  it('is not deleted from the media without asking, and not at all when somebody else’s draft needs it', async () => {
    const m = await sendMedia(maria, newPicture(), 'mine.png');
    const d = await make(maria, deckOf('Uses it later'));
    await share(maria, d.id, withUser(emil), 'edit');
    await keep(phone, d.id, { draft: words(d, 'x', { backgroundMediaId: m.id }) });
    const r = await maria.fetch(`/media/${m.id}`, { method: 'DELETE' });
    expect(r.status).toBe(409);
    expect(await refusal(r)).toMatchObject({
      code: 'media_in_use',
      presentations: [{ title: 'Uses it later' }],
    });
    expect((await maria.fetch(`/media/${m.id}?force=1`, { method: 'DELETE' })).status).toBe(204);
  });

  it('stays when the deck it came from is deleted for good', async () => {
    const [kept, unused] = [
      await sendMedia(maria, newPicture(), 'kept.png'),
      await sendMedia(maria, newPicture(), 'gone.png'),
    ];
    const from = await make(maria, words(words(deckOf('From'), 'a'), 'a', { backgroundMediaId: kept.id }));
    const other = await make(maria, words(deckOf('Other'), 'b', { backgroundMediaId: unused.id }));
    const to = await make(maria, deckOf('To'));
    await keep(phone, to.id, { draft: words(to, 'x', { backgroundMediaId: kept.id }) });
    for (const d of [from, other]) {
      await maria.json(`/presentations/${d.id}`, { method: 'DELETE' });
      const row = (await maria.json<{ id: string; item: string }[]>('/trash')).find((t) => t.item === d.id)!;
      await maria.json(`/trash/${row.id}`, { method: 'DELETE' });
    }
    expect(hub.lib.media.get(unused.id)).toBeUndefined();
    expect(hub.lib.media.get(kept.id)).toBeDefined();
  });
});

describe('how many and how long', () => {
  it('goes with the person, after its days, and is limited', async () => {
    const frida = addPerson(hub, { name: 'Frida' });
    const pin = await pinIn(hub, 'decks');
    const decks: Presentation[] = [];
    for (let i = 0; i <= DRAFTS_PER_PERSON; i++) decks.push(await make(pin));
    // what a PIN makes in Decks is everyone's
    for (const d of decks.slice(0, -1)) await keep(frida, d.id, { draft: words(d, 'x') });
    const last = decks.at(-1)!;
    const r = await put(frida, last.id, { draft: words(last, 'x') });
    expect([r.status, (await refusal(r)).code]).toEqual([409, 'draft_full']);
    const later = new Drafts(hub.lib, () => Date.now() + (DRAFT_DAYS + 1) * 86_400_000);
    expect(later.waiting(decks[0]!.id)).toEqual([]);
    hub.lib.db.prepare(`DELETE FROM users WHERE id = ?`).run(frida.id);
    const left = hub.lib.db.prepare(`SELECT COUNT(*) AS n FROM deck_drafts WHERE user_id = ?`).get(frida.id);
    expect(left).toEqual({ n: 0 });
    later.prune();
    expect(hub.lib.db.prepare(`SELECT COUNT(*) AS n FROM deck_drafts`).get()).toEqual({ n: 0 });
    expect(hub.lib.db.prepare(`SELECT COUNT(*) AS n FROM draft_refs`).get()).toEqual({ n: 0 });
  });

  it('counts the slides it changes and finds the lines that are new', () => {
    const base = deckOf('A', { text: 'One\nTwo' });
    const s = base.sections[0]!;
    const two = { ...base, sections: [{ ...s, slides: [...s.slides, { ...s.slides[0]!, id: newId() }] }] };
    const turned = { ...two, sections: [{ ...s, slides: [...two.sections[0]!.slides].reverse() }] };
    expect([slidesChanged(base, base), slidesChanged(base, two), slidesChanged(two, turned)]).toEqual([
      0, 1, 1,
    ]);
    expect(ownWords(base, words(base, 'Two\nThree \n\nThree'))).toEqual(['Three']);
  });
});

it('is in the backups, and back with one', async () => {
  const d = await make(maria);
  await keep(phone, d.id, { draft: words(d, 'Backed up') });
  const { file } = await hub.backups.run();
  const copy = tempDir();
  cpSync(hub.dir, copy, { recursive: true });
  await restoreBackup(copy, file, { print: () => undefined });
  const again = await startHub({ dataDir: copy, accounts: { on: true, adminEmails: [] } });
  expect(textOf((await draftOf(signIn(again, maria.id, 'decks'), d.id))!.draft)).toBe('Backed up');
});
