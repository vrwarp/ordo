import { describe, expect, it } from 'vitest';
import { Editing, type EditingReq, LOCK_GRACE_MS, OFFLINE_MS } from '../src/editing.ts';

function deck() {
  let now = 1_000_000;
  const e = new Editing(() => now);
  const as =
    (client: string, name: string) =>
    (r: Partial<EditingReq> = {}) =>
      e.handle('d', { client, name, holds: null, ...r });
  return { maria: as('m', 'Maria'), sam: as('s', 'Sam'), pass: (ms: number) => (now += ms) };
}

describe('slide locks (design/31 W4)', () => {
  it('the first to edit holds the slide; another is refused and sees who', () => {
    const { maria, sam } = deck();
    expect(maria({ holds: 's2' }).holds).toBe('s2');
    const r = sam({ holds: 's2' });
    expect(r.holds).toBeNull();
    expect(r.others).toEqual([{ client: 'm', name: 'Maria', slideId: 's2' }]);
    // Another slide is free.
    expect(sam({ holds: 's3' }).holds).toBe('s3');
    // Moving on frees it.
    maria({ holds: 's1' });
    expect(sam({ holds: 's2' }).holds).toBe('s2');
  });

  it('take over works at once; the holder hears who took it, and the taker waits for their last words', () => {
    const { maria, sam } = deck();
    maria({ holds: 's2' });
    const took = sam({ holds: 's2', take: true });
    expect(took).toMatchObject({ holds: 's2', settling: true });
    expect(maria({ holds: 's2' })).toMatchObject({ holds: null, lost: { slideId: 's2', by: 'Sam' } });
    // Maria's page saves, then speaks again without the slide.
    expect(sam({ holds: 's2' }).settling).toBe(true);
    maria({ holds: null });
    expect(sam({ holds: 's2' }).settling).toBeUndefined();
  });

  it('ask, hand over and decline', () => {
    const { maria, sam } = deck();
    maria({ holds: 's2' });
    sam({ ask: 's2' });
    expect(maria({ holds: 's2' }).asks).toEqual([{ client: 's', name: 'Sam' }]);
    maria({ holds: 's2', decline: 's' });
    expect(sam({ ask: 's2' }).declined).toBe(true);
    // Asked again later, and handed over.
    sam({});
    sam({ ask: 's2' });
    expect(maria({ holds: null, handTo: 's' }).holds).toBeNull();
    expect(sam({ ask: 's2' }).holds).toBe('s2');
    expect(sam({ holds: 's2' }).holds).toBe('s2');
  });

  it('a holder who goes quiet keeps the slide for a minute, shown as offline', () => {
    const { maria, sam, pass } = deck();
    maria({ holds: 's2' });
    pass(OFFLINE_MS + 1);
    expect(sam({ holds: 's2' })).toMatchObject({ holds: null, others: [{ name: 'Maria', offline: true }] });
    pass(LOCK_GRACE_MS - OFFLINE_MS - 2);
    expect(sam({ holds: 's2' }).holds).toBeNull();
    // Back within the minute: still hers.
    expect(maria({ holds: 's2' }).holds).toBe('s2');
    pass(LOCK_GRACE_MS + 1);
    expect(sam({ holds: 's2' }).holds).toBe('s2');
  });

  it('leaving frees the slide', () => {
    const { maria, sam } = deck();
    maria({ holds: 's2' });
    maria({ leave: true });
    expect(sam({ holds: 's2' })).toMatchObject({ holds: 's2', others: [] });
  });

  it('a reloaded page frees the slide of the page it replaced, whose goodbye was lost', () => {
    const { maria, sam } = deck();
    maria({ holds: 's2' });
    expect(sam({}).others).toMatchObject([{ client: 'm', slideId: 's2' }]);
    expect(sam({ holds: 's2', was: 'm' })).toMatchObject({ holds: 's2', others: [] });
    // Never itself.
    expect(sam({ holds: 's2', was: 's' }).holds).toBe('s2');
  });
});
