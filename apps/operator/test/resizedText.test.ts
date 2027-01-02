import type { TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { resizedText, textCache } from '../src/views/editor/canvas/text.ts';

const box = { x: 100, y: 50, w: 600, h: 200, rotation: 30 };
const text = () => ({ id: 't', type: 'text', text: 'Words to wrap', box }) as unknown as TextObject;

describe('a text box while its handles are dragged', () => {
  it('is laid out in the box it will be stored with, at its own text size', () => {
    const o = text();
    expect(resizedText(o, 0.5, 1.2504)).toEqual({ ...o, box: { ...box, w: 300, h: 250 } });
    expect(resizedText(o, 0.001, 1).box.w).toBe(8);
  });

  it('is itself when only turned or moved, whatever the rounding', () => {
    const o = text();
    expect(resizedText(o, 1, 1)).toBe(o);
    expect(resizedText(o, 1 + 1e-12, 1 - 1e-12)).toBe(o);
  });

  it('is the same object for the same size, and keeps one canvas from size to size', () => {
    const o = text();
    const a = resizedText(o, 0.5, 1);
    expect(resizedText(o, 0.5, 1)).toBe(a);
    const canvas = {} as HTMLCanvasElement;
    textCache.set(a, { key: 'a', canvas, density: 1, margins: { l: 0, t: 0, r: 0, b: 0 } });
    const b = resizedText(o, 0.6, 1);
    expect(textCache.get(b)).toMatchObject({ key: '', canvas });
    expect(textCache.get(o)).toBeUndefined();
  });
});
