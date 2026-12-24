import { describe, expect, it, vi } from 'vitest';
import type { Output } from '@ordo/domain';
import {
  matchScreen,
  placementUpdates,
  planLaunch,
  popupsAllowed,
  type ScreenInfo,
  windowFeatures,
} from '../src/lib/screens.ts';

const primary: ScreenInfo = {
  label: 'Dell U2720',
  left: 0,
  top: 0,
  width: 2560,
  height: 1440,
  isPrimary: true,
};
const proj: ScreenInfo = { label: 'EPSON PJ', left: 2560, top: 0, width: 1920, height: 1080 };
const tv: ScreenInfo = { label: 'SAMSUNG', left: 4480, top: 0, width: 1920, height: 1080 };
const tv2: ScreenInfo = { label: 'SAMSUNG', left: 6400, top: 0, width: 1920, height: 1080 };

function out(id: string, screen?: Output['screen'], enabled = true): Output {
  return {
    id,
    name: id,
    kind: 'output',
    hostIndex: 1,
    lookId: 'look-main',
    enabled,
    audioMaster: false,
    screen,
  };
}

describe('screen matching', () => {
  it('matches by label first', () => {
    expect(
      matchScreen({ label: 'EPSON PJ', left: 0, top: 0, width: 1, height: 1 }, [primary, proj])?.by,
    ).toBe('label');
  });
  it('disambiguates duplicate labels by position', () => {
    const m = matchScreen({ label: 'SAMSUNG', left: 6400, top: 0, width: 1920, height: 1080 }, [tv, tv2]);
    expect(m?.screen).toBe(tv2);
  });
  it('falls back to position when the label changed', () => {
    const m = matchScreen({ label: 'old name', left: 2560, top: 0, width: 1920, height: 1080 }, [
      primary,
      proj,
    ]);
    expect(m).toEqual({ screen: proj, by: 'position' });
  });
  it('returns null when nothing matches', () => {
    expect(matchScreen({ label: 'gone', left: 9999, top: 0, width: 1, height: 1 }, [primary])).toBeNull();
    expect(matchScreen(undefined, [primary])).toBeNull();
  });
  it('plans every enabled output, never reusing a screen, unmatched on primary', () => {
    const outputs = [
      out('a', { label: 'SAMSUNG', left: 4480, top: 0, width: 1920, height: 1080 }),
      out('b', { label: 'SAMSUNG', left: 6400, top: 0, width: 1920, height: 1080 }),
      out('c', { label: 'missing', left: 1, top: 1, width: 1, height: 1 }),
      out('d', undefined, false),
    ];
    const plan = planLaunch(outputs, [primary, proj, tv, tv2]);
    expect(plan.map((p) => [p.output.id, p.screen.left, p.matched])).toEqual([
      ['a', 4480, 'label'],
      ['b', 6400, 'label'],
      ['c', 0, null],
    ]);
  });
  it('places unmatched outputs on the only screen as matched, so no dialog and the screen is saved (item 9)', () => {
    const outputs = [out('a'), out('b', { label: 'gone', left: 9999, top: 0, width: 1, height: 1 })];
    const plan = planLaunch(outputs, [primary]);
    expect(plan.map((p) => [p.output.id, p.matched])).toEqual([
      ['a', 'only'],
      ['b', 'only'],
    ]);
    expect(plan.filter((p) => !p.matched)).toHaveLength(0);
    const upd = placementUpdates(plan);
    expect(upd.map((o) => [o.id, o.screen?.label])).toEqual([
      ['a', 'Dell U2720'],
      ['b', 'Dell U2720'],
    ]);
    // Next launch: the first matches by label, the second shares the only screen; nothing to save.
    const again = planLaunch(upd, [primary]);
    expect(again.map((p) => p.matched)).toEqual(['label', 'only']);
    expect(placementUpdates(again)).toEqual([]);
  });
  it('still asks on a multi-screen PC and does not save a guess', () => {
    const plan = planLaunch([out('a')], [primary, proj]);
    expect(plan[0]?.matched).toBeNull();
    expect(placementUpdates(plan)).toEqual([]);
  });
  it('reports placements to save back', () => {
    const outputs = [out('a', { label: 'old', left: 2560, top: 0, width: 1920, height: 1080 })];
    const upd = placementUpdates(planLaunch(outputs, [primary, proj]));
    expect(upd[0]?.screen?.label).toBe('EPSON PJ');
    expect(windowFeatures(proj)).toBe('popup,fullscreen,left=2560,top=0,width=1920,height=1080');
  });
});

describe('pop-up test', () => {
  /** A browser that lets one click open at most `limit` windows. */
  function browser(limit: number) {
    const wins: { name: string; closed: boolean; close: () => void }[] = [];
    const open = (name: string) => {
      if (wins.length >= limit) return null;
      const w = {
        name,
        closed: false,
        close: () => {
          w.closed = true;
        },
      };
      wins.push(w);
      return w;
    };
    return { wins, open };
  }

  it('is allowed when one click may open several windows, and closes them after the click', () => {
    vi.useFakeTimers();
    try {
      const b = browser(5);
      expect(popupsAllowed(b.open)).toBe(true);
      // Two windows of different names: the same name would reuse the first and prove nothing.
      expect(new Set(b.wins.map((w) => w.name)).size).toBe(2);
      expect(b.wins.some((w) => w.closed)).toBe(false);
      vi.runAllTimers();
      expect(b.wins.every((w) => w.closed)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is blocked when the browser opens only the first window of a click, as Chrome does by default', () => {
    vi.useFakeTimers();
    try {
      const b = browser(1);
      expect(popupsAllowed(b.open)).toBe(false);
      vi.runAllTimers();
      expect(b.wins).toHaveLength(1);
      expect(b.wins[0]?.closed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('is blocked when no window opens or open throws', () => {
    expect(popupsAllowed(browser(0).open)).toBe(false);
    expect(
      popupsAllowed(() => {
        throw new Error('blocked');
      }),
    ).toBe(false);
  });
});
