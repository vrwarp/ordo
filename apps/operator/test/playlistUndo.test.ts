import type { Playlist, PlaylistItem } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { PlaylistUndo, undoKey } from '../src/lib/playlistUndo.ts';

const item = (id: string, title = id) => ({ id, kind: 'header', title }) as PlaylistItem;
const plan = (ids: string, name = 'Sunday', rev = 1) =>
  ({ id: 'p', name, rev, items: [...ids].map((id) => item(id)) }) as Playlist;
const ids = (p: Playlist | undefined) => p?.items.map((it) => it.id).join('');

describe('PlaylistUndo', () => {
  it('takes back and does again a move, an addition and a removal', () => {
    for (const [before, after] of [
      ['abc', 'bca'],
      ['abc', 'abxc'],
      ['abc', 'ac'],
    ] as const) {
      const h = new PlaylistUndo();
      h.push(plan(before), plan(after));
      expect(ids(h.undo(plan(after)))).toBe(before);
      expect(ids(h.redo(plan(before)))).toBe(after);
      expect(ids(h.undo(plan(after)))).toBe(before);
      expect(h.undo(plan(before))).toBeUndefined();
    }
  });

  it('leaves what another computer changed since', () => {
    const h = new PlaylistUndo();
    h.push(plan('abc'), plan('bca'));
    const back = h.undo(plan('bcax', 'Easter', 7));
    expect(ids(back)?.replace('x', '')).toBe('abc');
    expect(ids(back)).toContain('x');
    expect(back).toMatchObject({ name: 'Easter', rev: 7 });
  });

  it('takes one field typed in as one step, and two moves as two', () => {
    const h = new PlaylistUndo();
    h.push(plan('ab', ''), plan('ab', 'S'), 'name', 0);
    h.push(plan('ab', 'S'), plan('ab', 'Su'), 'name', 100);
    expect(h.undo(plan('ab', 'Su'))?.name).toBe('');
    h.push(plan('abc'), plan('bac'), undefined, 200);
    h.push(plan('bac'), plan('bca'), undefined, 201);
    expect(h.redo(plan('bca'))).toBeUndefined();
    expect(ids(h.undo(plan('bca')))).toBe('bac');
    expect(ids(h.undo(plan('bac')))).toBe('abc');
  });

  it('keeps no step for a change that changed nothing', () => {
    const h = new PlaylistUndo();
    h.push(plan('abc'), plan('abc', 'Sunday', 2));
    expect(h.undo(plan('abc'))).toBeUndefined();
  });
});

it('knows the keys', () => {
  const key = (k: string, o = {}) =>
    undoKey({
      key: k,
      code: '',
      keyCode: 0,
      ctrlKey: true,
      metaKey: false,
      shiftKey: false,
      altKey: false,
      ...o,
    });
  expect(key('z')).toBe('undo');
  expect(key('z', { ctrlKey: false, metaKey: true })).toBe('undo');
  expect(key('Z', { shiftKey: true })).toBe('redo');
  expect(key('y')).toBe('redo');
  expect(key('z', { ctrlKey: false })).toBeUndefined();
  expect(key('z', { altKey: true })).toBeUndefined();
});
