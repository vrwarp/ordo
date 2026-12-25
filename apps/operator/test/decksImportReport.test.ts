import type { Job } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { readNativeResult } from '../src/lib/pptxImport.ts';
import { finishedLine, importReport, worthALook } from '../src/decks/importReport.ts';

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

  it('says in plain words what to look at, and nothing for a deck that came over whole', () => {
    const base = { presentationId: 'p', slides: 42, native: 42 };
    const none = { asPictures: false, differ: 0, missing: 0 };
    const say = (r: object, more: object = {}) =>
      worthALook(readNativeResult({ ...base, ...r }), { ...none, ...more });
    expect(say({})).toEqual([]);
    expect(say({ missingFonts: ['Bebas'] }, { differ: 1 })).toEqual([
      '1 slide and some fonts may look a little different.',
    ]);
    expect(say({ missingFonts: ['Bebas'] })).toEqual(['Some fonts may look a little different.']);
    expect(say({}, { missing: 2 })).toEqual(['Something is missing on 2 slides.']);
    expect(say({ picture: 1 })).toEqual(['1 slide came in as a picture, so the words cannot be edited.']);
    expect(say({ picture: 2, libreoffice: false })).toEqual(['2 slides kept only the words.']);
    const drawing = 'Some pictures are still being drawn. You can open the deck now.';
    expect(say({ pending: 3 }, { drawing: job('lo', 'running') })).toEqual([drawing]);
    expect(say({ pending: 3 }, { drawing: job('lo', 'done', { failed: 0 }) })).toEqual([]);
    expect(say({ pending: 3 }, { drawing: job('lo', 'failed') })).toEqual([
      'Something is missing on 3 slides.',
    ]);
    expect(worthALook(undefined, { ...none, asPictures: true })).toEqual([
      'The slides came in as pictures, so their words cannot be edited.',
    ]);
  });
});
