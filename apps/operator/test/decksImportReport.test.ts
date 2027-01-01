import type { Job } from '@ordo/protocol';
import { describe, expect, it } from 'vitest';
import { readNativeResult } from '../src/lib/pptxImport.ts';
import { finishedLine, importReport, openedAlone, worthALook } from '../src/decks/importReport.ts';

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

  it('is over once its only deck is open, and stays with several files or another deck', () => {
    const only = importReport([started[0]!], { a: job('a', 'done', { presentationId: 'p1', slides: 3 }) });
    expect(openedAlone(only, 1, 'p1')).toBe(true);
    expect(openedAlone(only, 1, undefined)).toBe(false);
    expect(openedAlone(only, 1, 'p2')).toBe(false);
    expect(openedAlone(only, 2, 'p1')).toBe(false);
    const failed = importReport([started[0]!], { a: job('a', 'failed') });
    expect(openedAlone(failed, 1, 'p1')).toBe(false);
  });

  it('says what a closed box came to', () => {
    const { done } = importReport(started, { a: job('a', 'done', { presentationId: 'p1', slides: 3 }) });
    expect(finishedLine(done, 1)).toBe('Imported “a”.');
    expect(finishedLine(done, 4)).toBe('Imported 1 of 4 decks.');
    expect(finishedLine([], 1)).toBe('Import complete.');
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
    expect(say({ picture: 1 })).toEqual(['1 slide came in as an image, so the text can’t be edited.']);
    expect(say({ picture: 2, libreoffice: false })).toEqual(['2 slides kept only text.']);
    const drawing = 'Some images are still being rendered. You can open the deck now.';
    expect(say({ pending: 3 }, { drawing: job('lo', 'running') })).toEqual([drawing]);
    expect(say({ pending: 3 }, { drawing: job('lo', 'done', { failed: 0 }) })).toEqual([]);
    expect(say({ pending: 3 }, { drawing: job('lo', 'failed') })).toEqual([
      'Something is missing on 3 slides.',
    ]);
    expect(worthALook(undefined, { ...none, asPictures: true })).toEqual([
      'The slides were imported as images, so their text can’t be edited.',
    ]);
  });
});
