import { describe, expect, it } from 'vitest';
import { readHeadings } from '../src/media/paper.ts';

const line = (y: number, text: string) =>
  `<line xMin="42" yMin="${y}" xMax="300" yMax="${y + 9}">${text
    .split(' ')
    .map((w) => `<word>${w}</word>`)
    .join('\n')}</line>`;
const page = (...lines: string[]) => `<page width="612" height="1000">${lines.join('')}</page>`;

describe('what a chart PDF says about itself', () => {
  it('takes the key of the sheet and not the original one', () => {
    const top = [line(38, 'Amazing Grace'), line(60, '(original key: G)')];
    expect(readHeadings(page(...top, line(72, 'Key - A | Tempo - 81 | Time - 4/4'))).key).toBe('A');
    expect(readHeadings(page(...top)).key).toBeUndefined();
  });
  it('finds a heading with two names', () => {
    expect(readHeadings(page(line(100, 'TURNAROUND / OUTRO'), line(200, 'BRIDGE'))).found).toEqual([
      { text: 'TURNAROUND / OUTRO', page: 0, y: 0.1 },
      { text: 'BRIDGE', page: 0, y: 0.2 },
    ]);
  });
});
