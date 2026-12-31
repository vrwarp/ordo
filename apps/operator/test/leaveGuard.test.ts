import { describe, expect, it, vi } from 'vitest';
import { asksBeforeLeaving, type Leaving, reloadKnowingly, takeKnowing } from '../src/lib/leaveGuard.ts';

/*
 * Booth asked before it was left only for unsaved work: a tab closed by mistake in the middle of a service went without
 * a word, and with it the keys, the Stream Deck and the way to the output windows. Now a live service is a reason too.
 */

const quiet: Leaving = { bypass: false, pending: false, live: false, knowingly: false };

describe('asksBeforeLeaving', () => {
  it('lets a page go that has nothing unsaved and runs no service', () => {
    expect(asksBeforeLeaving(quiet)).toBe(false);
  });

  it('asks while a service is live on a page that runs it, with nothing unsaved', () => {
    expect(asksBeforeLeaving({ ...quiet, live: true })).toBe(true);
  });

  it('asks for unsaved work as before', () => {
    expect(asksBeforeLeaving({ ...quiet, pending: true })).toBe(true);
    expect(asksBeforeLeaving({ ...quiet, pending: true, live: true })).toBe(true);
  });

  it('never asks when the page starts again by itself or someone signs out: nobody may be there to answer', () => {
    expect(asksBeforeLeaving({ ...quiet, bypass: true, live: true })).toBe(false);
    expect(asksBeforeLeaving({ ...quiet, bypass: true, pending: true })).toBe(false);
  });

  it('does not ask again for the service at a reload the page offered itself, but still for unsaved work', () => {
    expect(asksBeforeLeaving({ ...quiet, live: true, knowingly: true })).toBe(false);
    expect(asksBeforeLeaving({ ...quiet, live: true, knowingly: true, pending: true })).toBe(true);
  });
});

describe('reloadKnowingly', () => {
  it('holds for the reload it starts, and for that one only', () => {
    expect(takeKnowing()).toBe(false);
    const reload = vi.fn(() => {
      // the browser asks the page as the reload begins
      expect(takeKnowing()).toBe(true);
    });
    reloadKnowingly(reload);
    expect(reload).toHaveBeenCalledTimes(1);
    // the reload was cancelled (unsaved work, and the person stayed): closing the tab later is asked about again
    expect(takeKnowing()).toBe(false);
  });
});
