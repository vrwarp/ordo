/** 0.16.0 SO-3: the keyboard driver's fallback hook (hot keys): only for keys the keymap does not map. */
import { DEFAULT_KEYMAP } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { KeyboardDriver } from './index.ts';

class FakeTarget extends EventTarget {}
function press(
  t: EventTarget,
  code: string,
  target: unknown = { tagName: 'DIV', isContentEditable: false, closest: () => null },
) {
  const e = new Event('keydown', { cancelable: true });
  Object.assign(e, {
    code,
    key: '',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    repeat: false,
    isComposing: false,
  });
  Object.defineProperty(e, 'target', { value: target });
  t.dispatchEvent(e);
  return e;
}

describe('KeyboardDriver fallback', () => {
  it('a mapped key wins over the fallback; an unmapped one asks it', () => {
    const got: unknown[] = [];
    const asked: string[] = [];
    const d = new KeyboardDriver(DEFAULT_KEYMAP, (a) => got.push(a), {
      fallback: (combo) => {
        asked.push(combo);
        return combo === 'Q' ? { id: 'goToSlideItem', arg: 2 } : null;
      },
    });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    press(t, 'Space');
    expect(press(t, 'KeyQ').defaultPrevented).toBe(true);
    expect(press(t, 'KeyW').defaultPrevented).toBe(false);
    expect(got).toEqual([{ id: 'next' }, { id: 'goToSlideItem', arg: 2 }]);
    expect(asked).toEqual(['Q', 'W']);
  });
  it('text inputs and a blocked (modal) state never reach the fallback', () => {
    const asked: string[] = [];
    let blocked = false;
    const d = new KeyboardDriver(DEFAULT_KEYMAP, () => {}, {
      blocked: () => blocked,
      fallback: (c) => {
        asked.push(c);
        return { id: 'logo' };
      },
    });
    const t = new FakeTarget();
    d.attach(t as unknown as Window);
    press(t, 'KeyQ', { tagName: 'INPUT', isContentEditable: false, closest: () => null });
    blocked = true;
    press(t, 'KeyQ');
    expect(asked).toEqual([]);
  });
});
