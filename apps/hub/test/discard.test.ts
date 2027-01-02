/** A deck left as it was made goes to the trash, and only then (design/50 §4.1). */
import { newId, type Presentation } from '@ordo/domain';
import type { DiscardRes, TrashRow } from '@ordo/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { accountsHub, addPerson, type PersonClient } from './accounts-helpers.ts';
import { song, type TestHub } from './helpers.ts';

describe('a deck that was started and left', () => {
  let h: TestHub;
  let maria: PersonClient;
  let omar: PersonClient;
  beforeAll(async () => {
    h = await accountsHub();
    maria = addPerson(h, { name: 'Maria' });
    omar = addPerson(h, { name: 'Omar' });
  });
  afterAll(() => h.close());
  const make = () =>
    maria.json<Presentation>('/presentations', {
      method: 'POST',
      json: { ...song('Untitled deck'), id: newId(), kind: 'slides' },
    });
  const discard = (id: string, client = 'page') =>
    maria.json<DiscardRes>(`/presentations/${id}/discard`, { method: 'POST', json: { client } });
  const there = async (id: string) => (await maria.fetch(`/presentations/${id}`)).status === 200;

  it('goes to the trash, and can be put back', async () => {
    const d = await make();
    const r = await discard(d.id);
    expect(r.kept).toBe(false);
    expect(await there(d.id)).toBe(false);
    expect((await maria.json<TrashRow[]>('/trash')).map((t) => t.id)).toContain(r.trash);
    await maria.json(`/trash/${r.trash}/restore`, { method: 'POST' });
    expect(await there(d.id)).toBe(true);
  });

  it('stays once it was saved, commented on, linked to, or while it is open somewhere else', async () => {
    const saved = await make();
    await maria.json(`/presentations/${saved.id}`, { method: 'PUT', json: { ...saved, title: 'Mine' } });
    const said = await make();
    await maria.json(`/presentations/${said.id}/comments`, {
      method: 'POST',
      json: { slideId: said.sections[0]!.slides[0]!.id, text: 'Hello', name: 'Maria' },
    });
    const linked = await make();
    await maria.json(`/presentations/${linked.id}/links`, {
      method: 'POST',
      json: { can: 'view', notes: false, days: 7 },
    });
    const open = await make();
    await maria.json(`/presentations/${open.id}/editing`, {
      method: 'POST',
      json: { client: 'tablet', name: 'Maria', holds: null },
    });
    for (const d of [saved, said, linked, open]) {
      expect(await discard(d.id)).toEqual({ kept: true });
      expect(await there(d.id)).toBe(true);
    }
    // The page that asks does not count as somewhere else.
    expect((await discard(open.id, 'tablet')).kept).toBe(false);
  });

  it('is not for somebody else to throw away', async () => {
    const d = await make();
    await maria.json(`/presentations/${d.id}/shares`, {
      method: 'PUT',
      json: { with: { kind: 'everyone' }, can: 'edit' },
    });
    const r = await omar.fetch(`/presentations/${d.id}/discard`, { method: 'POST', json: { client: 'x' } });
    expect(r.status).toBe(403);
    expect(await there(d.id)).toBe(true);
  });
});
