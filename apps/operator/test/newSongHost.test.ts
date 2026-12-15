/**
 * The New song dialog from the page registry (views/library/NewSongHost.tsx, pages.ts newSong; B2 Q99.a): the
 * button starts the chunk's load; the dialog shows once it has loaded; a failed load shows the page's error
 * (never a silent close) and Try again loads it again. Chunks are injected (pages.ts `chunk`).
 */
import { describe, expect, it } from 'vitest';
import { chunk } from '../src/pages.ts';
import { newSongView, warmNewSong } from '../src/views/library/NewSongHost.tsx';

const Dialog = () => null;

describe('the New song host', () => {
  it('the button starts an idle load once; the dialog shows when it has loaded', async () => {
    let loads = 0;
    const c = chunk('./views/library/NewSongDialog.tsx', async () => {
      loads++;
      return Dialog;
    });
    expect(newSongView(c.state())).toBe('loading');
    warmNewSong(c);
    warmNewSong(c); // hover, then click: one fetch
    expect(c.state().status).toBe('loading');
    expect(newSongView(c.state())).toBe('loading');
    await c.load();
    expect(loads).toBe(1);
    expect(newSongView(c.state())).toBe('dialog');
    expect(c.get()).toBe(Dialog);
    warmNewSong(c); // loaded: nothing more
    expect(loads).toBe(1);
  });

  it('a failed load is an error, not a silent close; it waits for Try again rather than refetching', async () => {
    let loads = 0;
    const c = chunk('./views/library/NewSongDialog.tsx', async () => {
      loads++;
      throw new Error('connection reset');
    });
    warmNewSong(c);
    await c.load().catch(() => undefined);
    expect(newSongView(c.state())).toBe('error');
    const before = loads;
    warmNewSong(c); // a failed chunk is not started again by a hover or click (Try again does that)
    expect(loads).toBe(before);
    expect(newSongView(c.state())).toBe('error');
  });
});
