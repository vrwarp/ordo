/** A show belongs to whoever runs it (services/show.ts, design/34 §3.3): its window goes with them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Controller } from '../src/services/controller.ts';

const who = vi.hoisted(() => ({ scope: 'maria', end: undefined as (() => Promise<void>) | undefined }));
vi.mock('../src/state/session.ts', () => ({
  pageScope: () => who.scope,
  setShowEnd: (fn: (() => Promise<void>) | undefined) => {
    who.end = fn;
  },
}));
const forgotten = vi.hoisted(() => ({ ids: [] as string[], closed: [] as boolean[], over: [] as string[] }));
/** What the other tabs know of the shows of this one: id to scope, and what was so at each change. */
const known = vi.hoisted(() => ({ now: new Map<string, string>(), log: [] as string[] }));
vi.mock('../src/state/copies.ts', () => ({
  SHOW_MARK: 'ordo.show',
  tellShows: () => undefined,
  forgetShow: async (id: string) => {
    forgotten.ids.push(id);
    forgotten.closed.push(audience.closed);
  },
  holdShow: (id: string, scope: string) => void known.now.set(id, scope),
  letShowGo: async (id: string) => {
    known.log.push(`${audience.closed ? 'closed' : 'open'}, ${known.now.size} held`);
    known.now.delete(id);
  },
  showOver: async (scope: string) => void forgotten.over.push(`${scope}, ${known.now.size} held`),
}));
const { endShow, present, reopen, resumeShow, useShow } = await import('../src/services/show.ts');

const kept = new Map<string, string>();
const window_ = () => {
  const w = {
    closed: false,
    location: { href: 'http://decks.localhost/output/' },
    close: () => void (w.closed = true),
  };
  return w;
};
let audience = window_();
const ctl = {
  role: 'edit',
  core: { attachWindow: vi.fn(), detachWindow: vi.fn() },
  startShow: vi.fn(),
  endShow: vi.fn(),
} as unknown as Controller;

beforeEach(() => {
  kept.clear();
  who.scope = 'maria';
  who.end = undefined;
  known.now.clear();
  known.log.length = forgotten.over.length = 0;
  audience = window_();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  });
  vi.stubGlobal('location', {
    origin: 'http://decks.localhost',
    href: 'http://decks.localhost/',
    hostname: 'decks.localhost',
    search: '',
    pathname: '/',
  });
  vi.stubGlobal('window', { screen: { width: 1280, height: 720 }, open: () => audience });
});
afterEach(() => {
  endShow(ctl);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
/** What a reload leaves of the page: the mark, and the window. */
const reloaded = () => {
  who.end = undefined;
  useShow.setState({ deckId: undefined, where: undefined, windowClosed: false, startedAt: undefined });
};

describe('a show', () => {
  it('knows when it began, also after a reload and when its window is opened again', () => {
    vi.useFakeTimers({ now: 5000 });
    present(ctl, 'd1', undefined, 'window');
    vi.setSystemTime(65_000);
    reloaded();
    resumeShow(ctl);
    expect(useShow.getState().startedAt).toBe(5000);
    reopen(ctl, [{ label: 'A', left: 0, top: 0, width: 1280, height: 720 }]);
    reloaded();
    resumeShow(ctl);
    expect(useShow.getState().startedAt).toBe(5000);
    endShow(ctl);
    expect(useShow.getState().startedAt).toBeUndefined();
    vi.useRealTimers();
  });
  it('ends with signing out, and its window closes', async () => {
    present(ctl, 'd1', undefined, 'window');
    expect(useShow.getState().deckId).toBe('d1');
    await who.end!();
    expect(ctl.endShow).toHaveBeenCalled();
    expect(audience.closed).toBe(true);
    expect(kept.size).toBe(0);
    expect(who.end).toBeUndefined();
  });
  it('goes on after a reload for who ran it, and still ends with signing out', () => {
    present(ctl, 'd1', undefined, 'window');
    reloaded();
    resumeShow(ctl);
    expect(useShow.getState()).toMatchObject({ deckId: 'd1', windowClosed: false });
    expect(who.end).toBeDefined();
  });
  it('leaves nothing of its window on the computer, also what the window wrote last', async () => {
    vi.useFakeTimers();
    present(ctl, 'd1', undefined, 'window');
    const id = (JSON.parse(kept.get('ordo.show')!) as { id: string }).id;
    audience.close = () => void setTimeout(() => (audience.closed = true), 300);
    forgotten.ids.length = forgotten.closed.length = 0;
    endShow(ctl);
    await vi.advanceTimersByTimeAsync(3000);
    vi.useRealTimers();
    expect(forgotten.ids).toEqual([id, id]);
    expect(forgotten.closed).toEqual([true, true]);
  });
  it('is over when somebody else is here after the reload: the window closes', async () => {
    present(ctl, 'd1', undefined, 'window');
    reloaded();
    who.scope = 'ben';
    resumeShow(ctl);
    await vi.waitFor(() => expect(audience.closed).toBe(true));
    expect(useShow.getState().deckId).toBeUndefined();
    expect(kept.size).toBe(0);
  });
  it('is known to the other tabs, with whose it is, until its window is gone; then what was kept for it goes', async () => {
    present(ctl, 'd1', undefined, 'window');
    expect([...known.now.values()]).toEqual(['maria']);
    audience.close = () => void setTimeout(() => (audience.closed = true), 120);
    const ended = who.end!();
    await new Promise((r) => setTimeout(r, 40));
    expect(known.now.size).toBe(1);
    await ended;
    // Whoever signs out deletes the copies right after this.
    expect(known.now.size).toBe(0);
    expect(known.log).toEqual(['closed, 1 held']);
    await vi.waitFor(() => expect(forgotten.over).toEqual(['maria, 0 held']));
  });
  it('is held again after a reload, and without a break when its window is opened again', async () => {
    present(ctl, 'd1', undefined, 'window');
    known.now.clear();
    reloaded();
    resumeShow(ctl);
    const [first] = known.now.keys();
    expect(first).toBeDefined();
    reopen(ctl, [{ label: 'A', left: 0, top: 0, width: 1280, height: 720 }]);
    expect(known.log).toEqual(['open, 2 held']);
    expect([...known.now]).toEqual([[expect.not.stringMatching(`^${first}$`), 'maria']]);
  });
  it('of somebody who has gone is let go, and forgotten with what its window wrote', async () => {
    present(ctl, 'd1', undefined, 'window');
    const [id] = known.now.keys();
    reloaded();
    who.scope = 'ben';
    forgotten.ids.length = 0;
    resumeShow(ctl);
    await vi.waitFor(() => expect(forgotten.over).toEqual(['maria, 0 held']));
    expect(forgotten.ids).toEqual([id]);
    expect(known.log).toEqual(['closed, 1 held']);
  });
  it('on this screen is over after a reload, which took its slides along: it is ended and forgotten', async () => {
    kept.set('ordo.show', JSON.stringify({ id: 'show-1', deckId: 'd1', where: 'here', scope: 'maria' }));
    forgotten.ids.length = 0;
    const open = vi.fn();
    vi.stubGlobal('window', { screen: { width: 1280, height: 720 }, open });
    resumeShow(ctl);
    expect(useShow.getState().deckId).toBeUndefined();
    expect(ctl.endShow).toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(kept.size).toBe(0);
    await vi.waitFor(() => expect(forgotten.over).toEqual(['maria, 0 held']));
    expect(forgotten.ids).toEqual(['show-1']);
  });
});
