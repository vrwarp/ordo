import { describe, expect, it } from 'vitest';
import { numberKey } from '../src/lib/slideNumber.ts';

/** Types `keys` in a show of `count` slides: what each one did. */
function type(keys: string[], count = 40) {
  let typed = '';
  return keys.map((k) => {
    const r = numberKey(typed, k, count);
    typed = r.typed;
    return r;
  });
}

describe('a number, then Enter', () => {
  it('goes to that slide and forgets the number', () => {
    expect(type(['1', '2', 'Enter']).at(-1)).toEqual({ typed: '', go: 12, taken: true });
  });
  it('leaves Enter alone when nothing was typed', () => {
    expect(type(['Enter'])[0]).toEqual({ typed: '', taken: false });
    expect(type(['3', 'Enter', 'Enter']).at(-1)).toEqual({ typed: '', taken: false });
  });
  it('is forgotten by a key that turns the slides, which still turns them', () => {
    expect(type(['3', 'PageDown']).at(-1)).toEqual({ typed: '', taken: false });
  });
  it('is put right with Backspace, which goes no slide back until it is empty', () => {
    expect(type(['1', '2', 'Backspace', 'Enter']).at(-1)?.go).toBe(1);
    expect(type(['1', 'Backspace', 'Backspace']).map((r) => r.taken)).toEqual([true, true, false]);
  });
  it('is given up with Escape', () => {
    expect(type(['7', 'Escape']).at(-1)).toEqual({ typed: '', taken: true });
    expect(type(['Escape'])[0]!.taken).toBe(false);
  });
  it('stays when no slide has it', () => {
    expect(type(['4', '1', 'Enter']).at(-1)).toEqual({ typed: '41', taken: true });
    expect(type(['4', '0', 'Enter']).at(-1)?.go).toBe(40);
  });
  it('does not start with 0, and is four digits at most', () => {
    expect(type(['0', 'Enter']).at(-1)?.taken).toBe(false);
    expect(type(['1', '2', '3', '4', '5']).at(-1)?.typed).toBe('1234');
  });
});
