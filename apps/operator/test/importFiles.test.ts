import { describe, expect, it } from 'vitest';
import { isProPresenterFile } from '../src/views/library/ImportTab.tsx';

const file = (name: string, bytes: number[] | string) =>
  new File([typeof bytes === 'string' ? bytes : new Uint8Array(bytes)], name);

describe('a ".pro" file dropped on SongSelect', () => {
  it('goes to the ProPresenter import when it is a ProPresenter file, and stays a ChordPro song otherwise', async () => {
    const chords = '{title: Amazing Grace}\n[G]Amazing [C]grace\n';
    expect(await isProPresenterFile(file('Grace.pro', [10, 4, 8, 1, 16, 2, 34, 0, 65]))).toBe(true);
    expect(await isProPresenterFile(file('Grace.pro', chords))).toBe(false);
    expect(await isProPresenterFile(file('Grace.cho', [10, 4, 8, 1, 0]))).toBe(false);
  });
});
