/**
 * Deck templates on the hub (design/50, prd/18): the mark and the origin are the hub's, who has a new one, what the church's
 * default does, and what of a private deck a template must not show.
 */
import { newId, type Presentation, templateFrom } from '@ordo/domain';
import type { LibrarySnapshot, SharesRes } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountsHub, addPerson, addTeam, type PersonClient, pinIn, placeOf } from './accounts-helpers.ts';
import { type Client, login, OPERATE_PIN, song, startHub, type TestHub } from './helpers.ts';

const deck = (title: string, o: Record<string, unknown> = {}) => ({ ...song(title), kind: 'slides', ...o });
const make = (c: Client, json: unknown, query = '') =>
  c.json<Presentation>(`/presentations${query}`, { method: 'POST', json });
const save = (c: Client, p: Presentation) =>
  c.json<Presentation>(`/presentations/${p.id}`, { method: 'PUT', json: p });
const status = async (c: Client, path: string, init?: Parameters<Client['fetch']>[1]) =>
  (await c.fetch(path, init)).status;
const templateOf = (p: Presentation, o: { notes?: boolean; hidden?: boolean } = {}) =>
  templateFrom(p, { id: newId(), title: p.title, ...o }, newId);
const accessOf = async (c: Client, id: string) =>
  (await c.json<LibrarySnapshot>('/library/snapshot')).access!.presentations[id];

describe('deck templates', () => {
  let h: TestHub;
  let nina: PersonClient;
  let maria: PersonClient;
  let omar: PersonClient;
  let ruth: PersonClient;
  let youth: string;
  beforeAll(async () => {
    h = await accountsHub();
    youth = addTeam(h, 'Youth');
    nina = addPerson(h, { name: 'Nina' });
    maria = addPerson(h, { name: 'Maria' });
    omar = addPerson(h, { name: 'Omar', teams: [youth] });
    ruth = addPerson(h, { name: 'Ruth', admin: true });
  });
  afterAll(() => h.close());
  const defaults = (c: Client, json: unknown) => c.fetch('/new-items', { method: 'PUT', json });

  it('is everyone’s to use and to change, and a deck made from it is its maker’s and knows where it came from', async () => {
    const src = await make(nina, deck('Romans'));
    const t = await make(nina, templateOf(src), `?copyOf=${src.id}`);
    expect(t.meta.template).toBe(true);
    expect(t.meta.fromTemplate).toBeUndefined();
    expect(await accessOf(maria, t.id)).toMatchObject({ can: 'edit', everyone: 'edit' });
    expect(await status(maria, `/presentations/${src.id}`)).toBe(404);

    const { template: _t, ...meta } = t.meta;
    const d = await make(maria, { ...t, id: newId(), title: 'Romans (Jan 10)', meta }, `?copyOf=${t.id}`);
    expect(d.meta.template).toBeUndefined();
    expect(d.meta.fromTemplate).toEqual({ id: t.id, rev: t.rev });
    expect(await status(omar, `/presentations/${d.id}`)).toBe(404);

    // A copy of the deck has the same origin, a template made from it none.
    const copy = await make(maria, { ...d, id: newId() }, `?copyOf=${d.id}`);
    expect(copy.meta.fromTemplate).toEqual(d.meta.fromTemplate);
    const again = await make(maria, templateOf(d), `?copyOf=${d.id}`);
    expect(again.meta.fromTemplate).toBeUndefined();
  });

  it('keeps the mark and the origin through a save without them and an older version put back', async () => {
    const t = await make(nina, templateOf(await make(nina, deck('Kept'))));
    const { template: _t, ...meta } = t.meta;
    const saved = await save(omar, { ...t, title: 'Changed', meta });
    expect(saved).toMatchObject({ title: 'Changed', meta: { template: true } });
    const back = await nina.json<Presentation>(`/presentations/${t.id}/restore/1`, { method: 'POST' });
    expect(back).toMatchObject({ title: 'Kept', meta: { template: true } });
    // Nobody makes a template, or an origin, by saving a deck.
    const d = await make(nina, deck('A deck'));
    const forged = await save(nina, {
      ...d,
      meta: { ...d.meta, template: true, fromTemplate: { id: t.id, rev: 1 } },
    });
    expect(forged.meta.template).toBeUndefined();
    expect(forged.meta.fromTemplate).toBeUndefined();
    const claimed = await make(
      nina,
      deck('Claimed', { meta: { tags: [], fromTemplate: { id: 'x', rev: 1 } } }),
    );
    expect(claimed.meta.fromTemplate).toBeUndefined();
    // A song is no template, whichever comes first.
    expect(
      await status(nina, `/presentations/${t.id}`, { method: 'PUT', json: { ...back, kind: 'song' } }),
    ).toBe(400);
  });

  it('is for whom its maker says: everyone to use, a team, or nobody else', async () => {
    const src = await make(omar, deck('For some'));
    const view = await make(omar, templateOf(src), '?for=view');
    expect(await accessOf(maria, view.id)).toMatchObject({ can: 'view' });
    const mine = await make(omar, templateOf(src), '?for=mine');
    expect(await status(maria, `/presentations/${mine.id}`)).toBe(404);
    const team = await make(omar, templateOf(src), `?place=${youth}`);
    expect(await status(maria, `/presentations/${team.id}`)).toBe(404);
    expect((await accessOf(omar, team.id))!.owner).toMatchObject({ name: 'Youth' });
    expect(await status(omar, '/presentations?for=all', { method: 'POST', json: templateOf(src) })).toBe(400);
    // Whoever may only use it makes one of their own from it.
    const { template: _t, ...meta } = view.meta;
    const d = await make(maria, { ...view, id: newId(), meta }, `?copyOf=${view.id}`);
    expect(d.meta.fromTemplate!.id).toBe(view.id);
  });

  it('shows nobody the notes, the hidden slides, the comments or the file of the private deck it is from', async () => {
    const p = deck('Christmas Eve') as unknown as Presentation;
    const [one] = p.sections[0]!.slides;
    const file = 'f'.repeat(64);
    p.sections[0]!.slides = [
      { ...one!, notes: 'NOTE-SECRET' },
      { ...one!, id: newId(), hidden: true, label: 'PHONES-SECRET' },
    ];
    const src = await make(nina, p);
    const withFile: Presentation = {
      ...src,
      source: { kind: 'pptx', fileId: file },
      sections: src.sections.map((s) => ({
        ...s,
        slides: s.slides.map((x, index) => ({
          ...x,
          pptx: { fileId: file, index, class: 'native' as const, version: 1, artText: 'ART-SECRET' },
        })),
      })),
    };
    const t = await make(nina, templateOf(withFile), `?copyOf=${src.id}`);
    const all = async (c: Client) =>
      JSON.stringify([
        await c.json(`/presentations/${t.id}`),
        await c.json(`/presentations/${t.id}/revisions`),
        await c.json(`/presentations/${t.id}/revisions/1`),
        await c.json(`/presentations/${t.id}/comments`),
        await c.json('/library/snapshot'),
      ]);
    const seen = await all(omar);
    for (const s of ['SECRET', file, src.id]) expect(seen).not.toContain(s);
    // Asked for, they come along.
    const kept = templateOf(withFile, { notes: true, hidden: true });
    expect(JSON.stringify(kept)).toContain('NOTE-SECRET');
    expect(JSON.stringify(kept)).toContain('PHONES-SECRET');
    expect(JSON.stringify(kept)).not.toContain(file);
  });

  it('takes the church’s default for what is made after it, never for a copy, and only from an admin', async () => {
    const before = await make(nina, templateOf(await make(nina, deck('Before'))));
    const was = await nina.json<SharesRes>(`/presentations/${before.id}/shares`);
    for (const c of [nina, await pinIn(h, 'booth')])
      expect(
        await status(c, '/new-items', { method: 'PUT', json: { templates: 'mine', decks: 'edit' } }),
      ).toBe(403);
    const pin = await pinIn(h, 'booth');
    expect(
      await status(pin, '/settings/newItems', { method: 'PUT', json: { templates: 'mine', decks: 'edit' } }),
    ).toBe(403);
    // Ruth has no Booth, and may all the same.
    expect((await defaults(ruth, { templates: 'view', decks: 'edit' })).status).toBe(200);
    expect(await nina.json<SharesRes>(`/presentations/${before.id}/shares`)).toEqual(was);
    const t = await make(nina, templateOf(await make(nina, deck('After', { archived: true }))));
    expect(await accessOf(maria, t.id)).toMatchObject({ can: 'view' });
    const open = await make(nina, deck('Open'));
    expect(await accessOf(maria, open.id)).toMatchObject({ can: 'edit' });
    const copy = await make(nina, { ...open, id: newId() }, `?copyOf=${open.id}`);
    expect(await status(maria, `/presentations/${copy.id}`)).toBe(404);
    const ours = await make(omar, deck('Youth’s'), `?place=${youth}`);
    expect(await status(maria, `/presentations/${ours.id}`)).toBe(404);
    const aside = await make(nina, deck('Only read', { archived: true }));
    expect(await status(maria, `/presentations/${aside.id}`)).toBe(404);
    const log = placeOf(h).db.prepare(`SELECT about FROM access_log WHERE what = 'new_items'`).all();
    expect(log).toEqual([{ about: 'new templates: everyone can view; new decks: everyone can edit' }]);
    await defaults(ruth, { templates: 'edit', decks: 'mine' });
  });

  it('goes into the trash by its maker only, and decks made from it stay whole', async () => {
    const t = await make(nina, templateOf(await make(nina, deck('Over'))));
    const { template: _t, ...meta } = t.meta;
    const d = await make(maria, { ...t, id: newId(), meta }, `?copyOf=${t.id}`);
    expect(await status(omar, `/presentations/${t.id}`, { method: 'DELETE' })).toBe(403);
    expect(await status(nina, `/presentations/${t.id}`, { method: 'DELETE' })).toBe(204);
    expect(await status(maria, `/presentations/${t.id}`)).toBe(404);
    expect((await maria.json<Presentation>(`/presentations/${d.id}`)).sections).toEqual(t.sections);
  });
});

it('a hub without accounts has templates too, for everyone', async () => {
  const h = await startHub();
  try {
    const c = await login(h.url, OPERATE_PIN);
    const t = await make(c, templateOf(await make(c, deck('Plain'))), '?for=mine');
    const { template: _t, ...meta } = t.meta;
    const d = await make(c, { ...t, id: newId(), meta }, `?copyOf=${t.id}`);
    expect(d.meta.fromTemplate).toEqual({ id: t.id, rev: 1 });
  } finally {
    await h.close();
  }
});
