import { describe, expect, it } from 'vitest';
import { showEnds } from './show-mode.ts';

describe('what ends a show in its own window', () => {
  it.each([
    ['its show ended', { id: 'show-1' }, true],
    ['another show ended', { id: 'show-2' }, false],
    ['who opened it signed out', { who: 'maria' }, true],
    ['somebody else signed out', { who: 'ben' }, false],
    ['somebody else signed in', { notWho: 'ben' }, true],
    ['a PIN was typed', { notWho: '' }, true],
    ['she signed in again', { notWho: 'maria' }, false],
    ['something that is not for it', 'maria', false],
  ])('%s', (_what, m, ends) => expect(showEnds(m, 'show-1', 'maria')).toBe(ends));

  it('one that a PIN began ends only by its name', () => {
    expect(showEnds({ who: 'maria' }, 'show-1', '')).toBe(false);
    expect(showEnds({ notWho: 'maria' }, 'show-1', '')).toBe(false);
    expect(showEnds({ id: 'show-1' }, 'show-1', '')).toBe(true);
  });
});
