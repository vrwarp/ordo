/** The cover over somebody's page while something on it is in full screen (components/useWall.ts). */
import { describe, expect, it, vi } from 'vitest';
import { endFullScreen } from '../src/components/useWall.ts';

/** As much of a document as full screen needs. `slow`: leaving it takes until `leave` is called. */
function page() {
  const heard = new Set<() => void>();
  const element = (inside: unknown[] = []) => ({
    contains: (n: unknown) => inside.includes(n),
    style: {
      visibility: '',
      removeProperty(this: { visibility: string }) {
        this.visibility = '';
      },
    },
  });
  const doc = {
    fullscreenElement: null as ReturnType<typeof element> | null,
    exitFullscreen: vi.fn(async () => undefined),
    addEventListener: (_t: string, fn: () => void) => void heard.add(fn),
    removeEventListener: (_t: string, fn: () => void) => void heard.delete(fn),
  };
  const go = (el: ReturnType<typeof element> | null) => {
    doc.fullscreenElement = el;
    for (const fn of heard) fn();
  };
  return { doc, element, go, heard };
}

describe('the cover and full screen', () => {
  const wall = {} as Node;
  it('ends the full screen of what is behind it, and hides that until it has ended', () => {
    const { doc, element, go, heard } = page();
    const editor = element();
    doc.fullscreenElement = editor;
    const off = endFullScreen(wall, doc as unknown as Document);
    expect(doc.exitFullscreen).toHaveBeenCalledTimes(1);
    expect(editor.style.visibility).toBe('hidden');
    go(null);
    expect(editor.style.visibility).toBe('');
    // A key or a button behind the cover that asks for it again gets nowhere either.
    go(editor);
    expect(doc.exitFullscreen).toHaveBeenCalledTimes(2);
    expect(editor.style.visibility).toBe('hidden');
    off();
    expect(editor.style.visibility).toBe('');
    expect(heard.size).toBe(0);
  });

  it('leaves a page alone that is in full screen as a whole: the cover is part of it', () => {
    const { doc, element } = page();
    const root = element([wall]);
    doc.fullscreenElement = root;
    endFullScreen(wall, doc as unknown as Document);
    expect(doc.exitFullscreen).not.toHaveBeenCalled();
    expect(root.style.visibility).toBe('');
  });
});
