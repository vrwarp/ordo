/**
 * The B4 song tools are one undo step each (plan §6 "B4 songs (S)" deepen, correctness; spec-b4-songs §3.1, §4.1):
 * an action is undone whole by one Undo, and two actions are never folded into one step, however quickly they
 * follow each other. Also the object-id audit of plan §4.2 fix 3 for the undo history: the steps of a split reveal
 * share object ids, so an edit coalesced "per object" must still be per slide.
 */
import { DEFAULT_LYRIC_STYLE, type Presentation, type Slide, type TextObject } from '@ordo/domain';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type DraftStoreBackend,
  journalFlushNow,
  journalReadAll,
  setDraftJournalBackendForTests,
} from '../src/state/draftJournal.ts';
import { emptyLibrary } from '../src/core/libraryStore.ts';
import { useLibrary } from '../src/state/library.ts';
import { typeText } from '../src/views/editor/actions.ts';
import {
  openPresentation,
  resetEditorSessionsForTests,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { getSlide } from '../src/views/editor/ops.ts';
import {
  convertToSlidesAction,
  convertToSongAction,
  reflowAction,
  showAllLinesAction,
  splitRevealAction,
  translationAction,
} from '../src/views/editor/songActions.ts';

const box = (y: number) => ({ x: 0, y, w: 800, h: 300, rotation: 0 });
const text = (id: string, t: string, extra: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box: box(0),
  text: t,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...extra,
});
const slide = (id: string, words: string, more: TextObject[] = []): Slide =>
  ({ id, objects: [text('lyr', words), ...more], lyricObjectId: 'lyr' }) as Slide;

function deck(kind: Presentation['kind'] = 'slides'): Presentation {
  return {
    id: 'p1',
    rev: 1,
    title: 'Deck',
    kind,
    meta: { tags: [] },
    sections: [
      {
        id: 'sec',
        label: 'Main',
        short: 'M',
        slides: [
          slide('a', 'Verse 1\nOne\nTwo\nThree'),
          slide('b', 'Chorus\nFour\nFive', [
            text('en', 'Hello', { box: box(300), origin: { role: 'body' } as never }),
            text('ko', 'Annyeong', { box: box(600), origin: { role: 'text' } as never }),
          ]),
        ],
      },
    ],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
  } as unknown as Presentation;
}

const draft = () => useEditor.getState().draft!;
const slideIds = () => draft().sections.flatMap((s) => s.slides.map((x) => x.id));

beforeEach(() => {
  resetEditorSessionsForTests();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T02:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  resetEditorSessionsForTests();
});

describe('each song tool is one undo step', () => {
  it('Split reveal, then at once Show all lines: two steps', () => {
    openPresentation(deck());
    const before = draft();
    splitRevealAction('a');
    const split = draft();
    expect(slideIds()).toHaveLength(5);
    showAllLinesAction('a');
    expect(draft()).not.toBe(split);
    undo();
    expect(draft()).toBe(split);
    undo();
    expect(draft()).toBe(before);
  });

  it('two Split reveals on two slides at once: two steps', () => {
    openPresentation(deck());
    const before = draft();
    splitRevealAction('a');
    const first = draft();
    splitRevealAction('b');
    undo();
    expect(draft()).toBe(first);
    undo();
    expect(draft()).toBe(before);
  });

  it('Convert to song, then at once Treat as slides: two steps', () => {
    openPresentation(deck());
    const before = draft();
    convertToSongAction();
    const song = draft();
    expect(song.kind).toBe('song');
    convertToSlidesAction();
    expect(draft().kind).toBe('slides');
    undo();
    expect(draft()).toBe(song);
    undo();
    expect(draft()).toBe(before);
  });

  it('the translation mark on two slides at once: two steps', () => {
    const p = deck();
    p.sections[0]!.slides[0]!.objects.push(
      text('tr', 'Hola', { box: box(300), origin: { role: 'text' } as never }),
    );
    openPresentation(p);
    const before = draft();
    translationAction('a', 'tr');
    const one = draft();
    translationAction('b', 'ko');
    undo();
    expect(draft()).toBe(one);
    undo();
    expect(draft()).toBe(before);
  });

  it('Re-flow is one step, and returns how many sections it kept', () => {
    const p = deck('song');
    // A second section whose slides share their look: re-flowed. The first one's second slide has boxes of its
    // own: kept as it is.
    p.sections.push({
      id: 'sec2',
      label: 'Two',
      short: 'T',
      slides: [slide('c', 'Six\nSeven'), slide('d', 'Eight')],
    });
    openPresentation(p);
    const before = draft();
    expect(reflowAction(1)).toBe(1);
    expect(draft().sections[1]!.slides.map((s) => (s.objects[0] as TextObject).text)).toEqual([
      'Six',
      'Seven',
      'Eight',
    ]);
    undo();
    expect(draft()).toBe(before);
  });
});

describe('Re-flow and the hidden slides of a service (deepen round 2, s-1)', () => {
  afterEach(() => useLibrary.setState({ data: emptyLibrary() }));
  it('a section a service of the library hides a slide of is kept as it is', () => {
    const p = deck('song');
    p.sections.push({
      id: 'sec2',
      label: 'Two',
      short: 'T',
      slides: [slide('c', 'Six\nSeven'), slide('d', 'Eight')],
    });
    useLibrary.setState({
      data: {
        ...emptyLibrary(),
        playlists: [
          {
            id: 'pl',
            rev: 1,
            name: 'Sunday',
            items: [{ id: 'i', kind: 'presentation', presentationId: 'p1', hiddenSlides: ['d'] }],
          },
        ],
      } as never,
    });
    openPresentation(p);
    expect(reflowAction(1)).toBe(2);
    expect(draft().sections[1]!.slides.map((s) => s.id)).toEqual(['c', 'd']);
  });
});

describe('Split reveal and the hidden slides of a service (safety-r2-splitreveal-hiddenslides)', () => {
  afterEach(() => useLibrary.setState({ data: emptyLibrary() }));
  it('a slide a service hides is not split (its new steps would show in that service); another slide is', () => {
    useLibrary.setState({
      data: {
        ...emptyLibrary(),
        playlists: [
          {
            id: 'pl',
            rev: 1,
            name: 'Sunday',
            items: [{ id: 'i', kind: 'presentation', presentationId: 'p1', hiddenSlides: ['a'] }],
          },
        ],
      } as never,
    });
    openPresentation(deck());
    const before = draft();
    expect(splitRevealAction('a')).toBe(false);
    expect(draft()).toBe(before);
    expect(splitRevealAction('b')).toBe(true);
    expect(slideIds()).toHaveLength(4);
  });
});

describe('the undo history and object ids shared by reveal steps (plan §4.2 fix 3)', () => {
  it('typing on one step and then on the next is two steps, though the object id is the same', () => {
    openPresentation(deck());
    splitRevealAction('a');
    const [s0, s1] = slideIds();
    selectSlide(s0);
    typeText('lyr', 'Verse 1\nOne!\nTwo\nThree');
    const typed = draft();
    selectSlide(s1);
    typeText('lyr', 'Verse 1\nOne\nTwo?\nThree');
    expect((getSlide(draft(), s1!)!.objects[0] as TextObject).text).toContain('Two?');
    // The edit went to the open slide only, though both hold an object 'lyr'.
    expect(getSlide(draft(), s0!)).toBe(getSlide(typed, s0!));
    undo();
    // Only the second slide's typing is taken back.
    expect(draft()).toBe(typed);
    expect((getSlide(draft(), s0!)!.objects[0] as TextObject).text).toContain('One!');
  });

  it('typing on one slide still coalesces into one step', () => {
    openPresentation(deck());
    const before = draft();
    selectSlide('a');
    typeText('lyr', 'Verse 1\nOne\nTwo\nThree!');
    typeText('lyr', 'Verse 1\nOne\nTwo\nThree!!');
    undo();
    expect(draft()).toBe(before);
  });
});

describe('the draft journal keeps reveal steps apart (plan §4.2 fix 3)', () => {
  it('a draft with an edited step is journaled whole: each step its own slide, the edit on its slide only', async () => {
    const data = new Map<string, unknown>();
    const backend: DraftStoreBackend = {
      get: async <T>(k: string) => (data.has(k) ? (structuredClone(data.get(k)) as T) : undefined),
      set: async (k: string, v: unknown) => {
        data.set(k, structuredClone(v));
      },
    };
    const marks = new Map<string, string>();
    setDraftJournalBackendForTests(backend, {
      getItem: (k) => marks.get(k) ?? null,
      setItem: (k, v) => void marks.set(k, v),
      removeItem: (k) => void marks.delete(k),
    });
    try {
      openPresentation(deck());
      splitRevealAction('a');
      const [s0, s1] = slideIds();
      selectSlide(s1);
      typeText('lyr', 'Verse 1\nOne\nTwo?\nThree');
      await journalFlushNow();
      const entry = (await journalReadAll()).find((x) => x.key === 'pres:p1')?.entry;
      expect(entry?.kind).toBe('presentation');
      if (entry?.kind !== 'presentation') return;
      expect(entry.draft).toEqual(draft());
      expect(entry.slideId).toBe(s1);
      const lyr = (id: string) => getSlide(entry.draft, id)!.objects[0] as TextObject;
      expect(lyr(s1!).text).toContain('Two?');
      expect(lyr(s0!).text).not.toContain('Two?');
      expect(lyr(s0!).id).toBe(lyr(s1!).id);
    } finally {
      setDraftJournalBackendForTests();
    }
  });
});
