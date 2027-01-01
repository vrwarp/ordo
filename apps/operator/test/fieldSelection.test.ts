import { afterEach, describe, expect, it, vi } from 'vitest';
import { restoreFieldSelection, scrollForLine, TEXT_FIELD_ID } from '../src/views/editor/fieldSelection.ts';

/** A stand-in for the Object panel's text field: its value and the range last set on it. */
class FakeField {
  value: string;
  range: [number, number] | undefined;
  constructor(value: string) {
    this.value = value;
  }
  setSelectionRange(start: number, end: number): void {
    this.range = [start, end];
  }
}

describe('restoreFieldSelection (the range after an undo, a redo, a cut or a paste)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sets the range in the same call, never a frame later', () => {
    const field = new FakeField('Potluck lunch after the service');
    const ids: string[] = [];
    vi.stubGlobal('document', {
      getElementById: (id: string) => {
        ids.push(id);
        return field;
      },
    });
    const frames = vi.fn();
    vi.stubGlobal('requestAnimationFrame', frames);
    expect(restoreFieldSelection({ start: 0, end: 7 })).toEqual({ start: 0, end: 7 });
    expect(field.range).toEqual([0, 7]);
    expect(ids).toEqual([TEXT_FIELD_ID]);
    expect(frames).not.toHaveBeenCalled();
    // A selection made right after it is the one the field keeps (nothing pending can overwrite it).
    field.setSelectionRange(3, 3);
    expect(field.range).toEqual([3, 3]);
  });

  it('cuts the range to the new text', () => {
    const field = new FakeField('Potluck');
    vi.stubGlobal('document', { getElementById: () => field });
    expect(restoreFieldSelection({ start: 4, end: 30 })).toEqual({ start: 4, end: 7 });
    expect(field.range).toEqual([4, 7]);
    expect(restoreFieldSelection({ start: -3, end: 2 })).toEqual({ start: 0, end: 2 });
  });

  it('does nothing without the field (another panel is open, or no DOM)', () => {
    vi.stubGlobal('document', { getElementById: () => null });
    expect(restoreFieldSelection({ start: 0, end: 1 })).toBeUndefined();
    vi.stubGlobal('document', undefined);
    expect(restoreFieldSelection({ start: 0, end: 1 })).toBeUndefined();
  });
});

describe('scrollForLine (the line of a caret that was set, in a field of a few lines)', () => {
  const line = (n: number) => ({ top: 6 + (n - 1) * 22, height: 22 });

  it('leaves a field that shows the line where it is', () => {
    expect(scrollForLine(line(1), { scrollTop: 0, clientHeight: 46 })).toBe(0);
    expect(scrollForLine(line(3), { scrollTop: 40, clientHeight: 46 })).toBe(40);
  });

  it('brings a line below or above to the middle, whole', () => {
    for (const [n, scrollTop] of [
      [6, 0],
      [5, 20],
      [2, 110],
    ] as const) {
      const at = scrollForLine(line(n), { scrollTop, clientHeight: 46 });
      expect(at).toBe(line(n).top - 12);
      expect(line(n).top).toBeGreaterThanOrEqual(at);
      expect(line(n).top + 22).toBeLessThanOrEqual(at + 46);
    }
  });

  it('does not scroll past the first line', () => {
    expect(scrollForLine(line(1), { scrollTop: 90, clientHeight: 100 })).toBe(0);
  });
});
