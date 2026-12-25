import type { Job } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { finishedLine, importReport } from '../src/decks/importReport.ts';

const job = (id: string, state: Job['state'], result?: unknown) => ({ id, state, result }) as unknown as Job;
const started = ['a', 'b', 'c', 'd'].map((id) => ({ id, title: `${id}.pptx` }));

describe('the imports of a drop (design/31 W12)', () => {
  it('counts what is over: with a deck, failed, or done without one', () => {
    const jobs = {
      a: job('a', 'done', { presentationId: 'p1', slides: 3 }),
      b: job('b', 'failed'),
      c: job('c', 'done', {}),
      d: job('d', 'running'),
    };
    const r = importReport(started, jobs);
    expect(r.ended).toBe(3);
    expect(r.done.map((d) => d.title)).toEqual(['a']);
    expect(r.failed).toEqual(['b.pptx']);
    expect(importReport(started, {}).ended).toBe(0);
  });

  it('says what a closed box came to', () => {
    const { done } = importReport(started, { a: job('a', 'done', { presentationId: 'p1', slides: 3 }) });
    expect(finishedLine(done, 1)).toBe('“a” is imported.');
    expect(finishedLine(done, 4)).toBe('1 of 4 decks are imported.');
    expect(finishedLine([], 1)).toBe('The import is done.');
  });
});
