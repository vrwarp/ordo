import { describe, expect, it } from 'vitest';
import type { BandLive } from './bandLive.ts';
import { BandRoom, BandWord } from './bandRoom.ts';

const word = (dev: string, c: number, w: object): BandWord =>
  BandWord.parse({ id: `${dev}${c}`, dev, by: dev, c, ...w });
const service = (over: Partial<BandLive> = {}): BandLive => ({
  from: 'service',
  plan: 'sunday',
  items: [{ id: 'i1', title: 'It Is Well', song: 's1' }],
  ...over,
});
/** Every order of a list. */
const orders = <T>(xs: T[]): T[][] =>
  xs.length < 2 ? [xs] : xs.flatMap((x, i) => orders(xs.filter((_, j) => j !== i)).map((r) => [x, ...r]));

describe('the words of the band', () => {
  const leading = [
    word('grace', 1, { k: 'lead', plan: 'sunday', run: 'r1' }),
    word('grace', 2, { k: 'go', run: 'r1', item: 'i1', at: 2, section: 'c' }),
    word('ben', 3, { k: 'lead', plan: 'sunday', run: 'r1' }),
    word('grace', 4, { k: 'go', run: 'r1', item: 'i1', at: 5 }),
    word('leah', 5, { k: 'change', run: 'r1', item: 'i1', change: { key: 'A' } }),
  ];

  it('mean the same in whatever order they come, and twice is once', () => {
    const say = (ws: BandWord[]) => {
      const r = new BandRoom();
      for (const w of [...ws, ...ws]) r.hear([w], 10);
      return r.now(10);
    };
    const first = say(leading);
    for (const o of orders(leading)) expect(say(o)).toEqual(first);
    // Ben took over: what Grace pressed after that moves nobody, and what she had last shown stays.
    expect(first.live).toMatchObject({
      from: 'lead',
      lead: { by: 'ben' },
      pos: { at: 2 },
      changed: { i1: { key: 'A' } },
      said: { by: 'leah', what: 'key' },
    });
  });

  it('are passed on once', () => {
    const r = new BandRoom();
    expect(r.hear(leading)).toHaveLength(5);
    expect(r.hear(leading)).toHaveLength(0);
  });

  it('are all known to whoever comes later', () => {
    const [a, b] = [new BandRoom(), new BandRoom()];
    a.hear(leading, 10);
    b.hear(a.all(), 10);
    expect(b.now(10)).toEqual(a.now(10));
  });

  it('change a running service for everyone at once, until the service says it itself', () => {
    const r = new BandRoom();
    r.hear([word('hub', 1, { k: 'live', seq: 5, live: service() })]);
    r.hear([word('leah', 2, { k: 'change', run: 'sunday', item: 'i1', change: { key: 'A' } })]);
    expect(r.now().live.changed).toEqual({ i1: { key: 'A' } });
    expect(r.open('sunday')).toHaveLength(1);
    r.hear([word('hub', 3, { k: 'took', of: 'leah2' })]);
    expect(r.now().live.changed).toBeUndefined();
    expect(r.now().live.said).toMatchObject({ by: 'leah', what: 'key' });
  });

  it('say when the computer that runs the service is not heard, though others are', () => {
    const r = new BandRoom();
    r.hear([word('booth', 1, { k: 'here' }), word('booth', 2, { k: 'live', seq: 1, live: service() })], 1000);
    r.hear([word('leah', 3, { k: 'here' })], 1000);
    expect(r.now(4000).far).toBeUndefined();
    r.hear([word('leah', 4, { k: 'here' })], 12_000);
    expect(r.now(12_000).far).toBe(true);
    r.hear([word('booth', 5, { k: 'here' })], 13_000);
    expect(r.now(13_000).far).toBeUndefined();
    // The hub says that itself.
    r.hear([word('hub', 9, { k: 'live', seq: 9, live: service() })], 13_000);
    expect(r.now(99_000).far).toBeUndefined();
  });

  it('follow whoever counted further, and a computer that took over later', () => {
    const r = new BandRoom();
    const at = (seq: number, item: string) =>
      ({ k: 'live', seq, live: service({ pos: { item, at: 0, n: seq } }) }) as const;
    r.hear([word('booth', 1000, at(8, 'b')), word('hub', 1500, at(7, 'a'))]);
    expect(r.now().live.pos?.item).toBe('b');
    r.hear([word('spare', 9000, at(2, 'c'))]);
    expect(r.now().live.pos?.item).toBe('c');
  });

  it('say that whoever leads is away, and keep the band where it is', () => {
    const r = new BandRoom();
    r.hear(leading.slice(0, 2), 0);
    r.hear([word('grace', 3, { k: 'here' })], 0);
    expect(r.now(5000).live.lead?.away).toBeUndefined();
    expect(r.now(10_000).live).toMatchObject({ lead: { away: true }, pos: { at: 2 } });
  });

  it('name the next song until it begins, and a leader beside the booth', () => {
    const r = new BandRoom();
    r.hear([...leading, word('grace', 6, { k: 'next', next: { song: 's1', title: 'It Is Well' } })], 6);
    expect(r.now(6).live.next).toMatchObject({ song: 's1', by: 'grace' });
    r.hear([word('hub', 7, { k: 'live', seq: 1, live: service({ pos: { item: 'i1', at: -1, n: 1 } }) })], 6);
    expect(r.now(6).live.next).toBeUndefined();
    expect(r.now(6).live.from).toBe('service');
    expect(r.now(6).led?.lead?.by).toBe('ben');
    r.hear([word('leah', 8, { k: 'stop', run: 'r1' })]);
    expect(r.now(6).led).toBeUndefined();
  });

  it('say which device spoke: two people can have one name, and with a PIN alone nobody has any', () => {
    const r = new BandRoom();
    const by = 'Somebody';
    r.hear([word('hub', 1, { k: 'live', seq: 1, live: service() })]);
    r.hear([word('ipad1', 2, { k: 'next', next: { song: 's9', title: 'Doxology' }, by })]);
    r.hear([word('ipad2', 3, { k: 'change', run: 'sunday', item: 'i1', change: { key: 'A' }, by })]);
    expect(r.now(3).live).toMatchObject({ next: { by, dev: 'ipad1' }, said: { by, dev: 'ipad2' } });
  });

  it('go on after what was heard, even by a clock that is behind', () => {
    const r = new BandRoom();
    r.hear([word('ahead', 9000, { k: 'here' })]);
    expect(r.tick(10)).toBe(9001);
    expect(r.tick(10)).toBe(9002);
  });

  it('do not make somebody be there who only was', () => {
    const r = new BandRoom();
    r.hear([word('ben', 100_000, { k: 'here' })], 100_000);
    r.hear([word('leah', 40_000, { k: 'here' })], 100_001);
    expect(r.crew.get('leah')?.heard).toBe(40_001);
    r.hear([word('leah', 100_100, { k: 'here' })], 100_100);
    expect(r.crew.get('leah')?.heard).toBe(100_100);
  });

  it('do not make somebody be there who left before this device came in', () => {
    const r = new BandRoom();
    r.hear([word('leah', 40_000, { k: 'here' }), word('ben', 100_000, { k: 'here' })], 100_000);
    expect(r.crew.get('leah')?.heard).toBe(40_000);
    expect(r.crew.get('ben')?.heard).toBe(100_000);
  });

  it('keeps the next song to the service it was sent in', () => {
    const r = new BandRoom();
    const next = { song: 's9', title: 'Doxology' };
    r.hear([word('hub', 1, { k: 'live', seq: 1, live: service() })]);
    r.hear([word('grace', 2, { k: 'next', next, run: service().plan })]);
    expect(r.now(3).live.next).toMatchObject(next);
    r.hear([word('hub', 4, { k: 'live', seq: 2, live: service({ plan: 'another' }) })]);
    expect(r.now(5).live.next).toBeUndefined();
  });
});
