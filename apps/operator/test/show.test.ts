/** A show belongs to whoever runs it (services/show.ts, design/32 §3.3): its window goes with them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Controller } from '../src/services/controller.ts';

const who = vi.hoisted(() => ({ scope: 'maria', end: undefined as (() => Promise<void>) | undefined }));
vi.mock('../src/state/session.ts', () => ({
  SHOW_MARK: 'ordo.show',
  scopeNow: () => who.scope,
  setShowEnd: (fn: (() => Promise<void>) | undefined) => {
    who.end = fn;
  },
}));
const forgotten = vi.hoisted(() => ({ ids: [] as string[], closed: [] as boolean[] }));
vi.mock('../src/state/copies.ts', () => ({
  forgetShow: async (id: string) => {
    forgotten.ids.push(id);
    forgotten.closed.push(audience.closed);
  },
}));
const { endShow, present, resumeShow, useShow } = await import('../src/services/show.ts');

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
  useShow.setState({ deckId: undefined, where: undefined, windowClosed: false });
};

describe('a show', () => {
  it('ends with signing out, and its window closes', async () => {
    present(ctl, 'd1');
    expect(useShow.getState().deckId).toBe('d1');
    await who.end!();
    expect(ctl.endShow).toHaveBeenCalled();
    expect(audience.closed).toBe(true);
    expect(kept.size).toBe(0);
    expect(who.end).toBeUndefined();
  });
  it('goes on after a reload for who ran it, and still ends with signing out', () => {
    present(ctl, 'd1');
    reloaded();
    resumeShow(ctl);
    expect(useShow.getState()).toMatchObject({ deckId: 'd1', windowClosed: false });
    expect(who.end).toBeDefined();
  });
  it('leaves nothing of its window on the computer, also what the window wrote last', async () => {
    vi.useFakeTimers();
    present(ctl, 'd1');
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
    present(ctl, 'd1');
    reloaded();
    who.scope = 'ben';
    resumeShow(ctl);
    await vi.waitFor(() => expect(audience.closed).toBe(true));
    expect(useShow.getState().deckId).toBeUndefined();
    expect(kept.size).toBe(0);
  });
});
