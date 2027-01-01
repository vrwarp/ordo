/**
 * What the slide list, the Lyric Script, the Speaker Notes view and the canvas's menu do with slides and sections
 * (slideActions.ts): one rule wherever it is started, one undo step each, and the slide open afterwards.
 */
import { parseLyrics, type Presentation, type Slide, songFromParsed, titleSectionId } from '@ordo/domain';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/components/Confirm.tsx', () => ({ confirmDialog: vi.fn(async () => true) }));

import { confirmDialog } from '../src/components/Confirm.tsx';
import { starterDeck } from '../src/decks/starters.ts';
import { useToasts } from '../src/state/toasts.ts';
import { filteredRows } from '../src/views/editor/DeckNotesEditor.tsx';
import {
  openPresentation,
  panelForSelection,
  selectSlide,
  undo,
  useEditor,
} from '../src/views/editor/editorStore.ts';
import { duplicateSection, mergeDrops, mergeWithNext, setTitleSlide } from '../src/views/editor/ops.ts';
import { hasOwnBackgrounds } from '../src/views/editor/ops/slides.ts';
import {
  addSectionAction,
  addSlideAction,
  deleteSectionAction,
  deleteSlideAction,
  duplicateSlideAction,
} from '../src/views/editor/slideActions.ts';

const song = (): Presentation => ({
  ...songFromParsed(parseLyrics('Verse 1\na\nb\nc\nd\n\nChorus\ne\nf'), { linesPerSlide: 2 }),
  id: 'song',
});
const draft = () => useEditor.getState().draft!;
const slides = (p = draft()) => p.sections.flatMap((s) => s.slides.map((x) => x.id));
const lastToast = () => useToasts.getState().list.at(-1)?.text;

beforeEach(() => {
  useToasts.setState({ list: [] });
  openPresentation(song());
});

describe('slides', () => {
  it('opens a new slide and a copy', () => {
    const sec = draft().sections[0]!.id;
    const made = addSlideAction(sec, slides()[0]!);
    expect(slides()[1]).toBe(made);
    expect(useEditor.getState().slideId).toBe(made);
    const copy = duplicateSlideAction(slides()[0]!);
    expect(slides()[1]).toBe(copy);
    expect(useEditor.getState().slideId).toBe(copy);
    undo();
    undo();
    expect(slides()).toHaveLength(3);
  });

  it('opens the next slide after a delete, leaves another open slide open, and keeps the last slide', () => {
    const [a, b, c] = slides() as [string, string, string];
    selectSlide(b);
    expect(deleteSlideAction(b)).toBe(true);
    expect(useEditor.getState().slideId).toBe(c);
    expect(deleteSlideAction(a)).toBe(true);
    expect(useEditor.getState().slideId).toBe(c);
    expect(deleteSlideAction(c)).toBe(false);
    expect(slides()).toEqual([c]);
    expect(lastToast()).toBe('A presentation keeps at least one slide.');
  });

  it('keeps the words and the notes of both slides in a merge, and names what is lost', () => {
    const p = song();
    const [a, b] = p.sections[0]!.slides as [Slide, Slide];
    const withNotes: Presentation = {
      ...p,
      sections: p.sections.map((s, i) =>
        i
          ? s
          : {
              ...s,
              slides: [
                { ...a, notes: 'First' },
                { ...b, notes: 'Second' },
              ],
            },
      ),
    };
    expect(mergeWithNext(withNotes, a.id).sections[0]!.slides.map((s) => s.notes)).toEqual(['First\nSecond']);
    expect(mergeDrops(a, b)).toEqual([]);
    expect(mergeDrops(a, { ...b, backgroundMediaId: 'bg', audio: { mediaId: 'm' } })).toEqual([
      'background',
      'sound',
    ]);
  });
});

describe('sections', () => {
  it('numbers a verse, gives every section its own code and puts it last in the default arrangement', () => {
    addSectionAction('Verse');
    addSectionAction('Chorus');
    expect(draft().sections.map((s) => `${s.label} ${s.short}`)).toEqual([
      'Verse 1 V1',
      'Chorus C',
      'Verse 2 V2',
      'Chorus 2 C2',
    ]);
    expect(draft().arrangements[0]!.sectionIds).toEqual(draft().sections.map((s) => s.id));
    expect(useEditor.getState().slideId).toBe(draft().sections[3]!.slides[0]!.id);
  });

  it('begins a deck’s section with a slide in the look of the deck, by its Section layout', () => {
    const first = starterDeck('blank').slides[0]!;
    const deck: Presentation = {
      id: 'deck',
      title: 'Deck',
      kind: 'slides',
      meta: { tags: [] },
      sections: [{ id: 'one', label: 'Slides', short: 'S', slides: [first] }],
      arrangements: [],
      audio: [],
    } as unknown as Presentation;
    openPresentation(deck);
    addSectionAction('Second part', true);
    const made = draft().sections[1]!.slides[0]!;
    expect(useEditor.getState().slideId).toBe(made.id);
    expect(made.layout).toBe('section');
    // Its background is that of the slide before it, and its title waits for words.
    expect(made.objects[0]).toEqual({ ...first.objects[0]!, id: made.objects[0]!.id });
    expect(made.objects.some((o) => o.type === 'text' && o.text === '' && o.origin?.ph === 'title')).toBe(
      true,
    );
    // Booth's own slides are on black, and a new section of it stays so.
    openPresentation({ ...deck, id: 'booth' });
    addSectionAction('Second part');
    expect(draft().sections[1]!.slides[0]!.objects).toEqual([]);
  });

  it('repeats the one Blank of a song in its arrangement', () => {
    addSectionAction('Blank');
    const blank = draft().sections.at(-1)!;
    addSectionAction('Blank');
    expect(draft().sections).toHaveLength(3);
    expect(draft().arrangements[0]!.sectionIds.slice(-2)).toEqual([blank.id, blank.id]);
    expect(lastToast()).toBe('Added Blank at the end of the arrangement.');
  });

  it('copies a section after the original, in the arrangement too, with a code of its own', () => {
    const p = song();
    const copied = duplicateSection(p, p.sections[1]!.id);
    expect(copied.sections.map((s) => s.label)).toEqual(['Verse 1', 'Chorus', 'Chorus copy']);
    expect(copied.sections.map((s) => s.short)).toEqual(['V1', 'C', 'C2']);
    expect(copied.arrangements[0]!.sectionIds).toEqual(copied.sections.map((s) => s.id));
  });

  it('asks before it deletes a section, and keeps the last slides', async () => {
    const [verse, chorus] = draft().sections as [Presentation['sections'][0], Presentation['sections'][0]];
    selectSlide(verse.slides[0]!.id);
    await deleteSectionAction(verse.id);
    expect(vi.mocked(confirmDialog).mock.lastCall?.[1]).toBe(
      'Delete “Verse 1” and its 2 slides? It is removed from every arrangement.',
    );
    expect(draft().sections.map((s) => s.id)).toEqual([chorus.id]);
    expect(useEditor.getState().slideId).toBe(chorus.slides[0]!.id);
    await deleteSectionAction(chorus.id);
    expect(draft().sections).toHaveLength(1);
    expect(lastToast()).toBe('A presentation keeps at least one slide.');
  });
});

describe('the editor around them', () => {
  it('comes back to the panel that was open when the selection ends', () => {
    expect(panelForSelection('presentation', undefined, true)).toEqual({
      tab: 'object',
      back: 'presentation',
    });
    expect(panelForSelection('object', 'presentation', false)).toEqual({ tab: 'presentation' });
    // Nothing to come back to, or another panel picked by hand meanwhile: it stays.
    expect(panelForSelection('object', undefined, false)).toEqual({ tab: 'object' });
    expect(panelForSelection('slide', 'presentation', false)).toEqual({ tab: 'slide' });
  });

  it('puts the title step first in every arrangement, once, and takes it out again', () => {
    const p = song();
    const id = titleSectionId(p.id);
    const on = setTitleSlide(p, true);
    expect(on.arrangements[0]!.sectionIds).toEqual([id, ...p.arrangements[0]!.sectionIds]);
    expect(setTitleSlide(on, true).arrangements).toEqual(on.arrangements);
    const off = setTitleSlide(on, false);
    expect(off.arrangements).toEqual(p.arrangements);
    expect(off.meta.titleSlide).toBeUndefined();
  });

  it('keeps a slide being written in the filtered notes list', () => {
    const rows = [
      { slide: { id: 'a', objects: [], notes: 'Hello' } },
      { slide: { id: 'b', objects: [] } },
      { slide: { id: 'c', objects: [], notes: 'H' } },
    ];
    const ids = (filter: 'all' | 'withNotes' | 'missing', written: string[] = []) =>
      filteredRows(rows, filter, new Set(written)).map((r) => r.slide.id);
    expect(ids('all')).toEqual(['a', 'b', 'c']);
    expect(ids('withNotes')).toEqual(['a', 'c']);
    expect(ids('missing')).toEqual(['b']);
    // The first letter typed in a note under 'Missing' leaves the field where it is.
    expect(ids('missing', ['c'])).toEqual(['b', 'c']);
  });

  it('knows whether a slide has a background of its own', () => {
    const p = { ...song(), backgroundMediaId: 'all' };
    expect(hasOwnBackgrounds(p)).toBe(false);
    const own = structuredClone(p);
    own.sections[0]!.slides[0]!.backgroundMediaId = 'own';
    expect(hasOwnBackgrounds(own)).toBe(true);
  });
});
