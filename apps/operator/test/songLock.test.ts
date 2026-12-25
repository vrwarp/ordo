// Follow-up locks beside main's songs in a deck (#91): the repeats of a section stay the same, a user lock included,
// and the lock guard holds behind the edit that a repeat takes over.
import { DEFAULT_THEME, parseLyrics, Presentation, type Slide, songFromParsed } from '@ordo/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { useToasts } from '../src/state/toasts.ts';
import { change, openPresentation, selectSlide, useEditor } from '../src/views/editor/editorStore.ts';
import { pasteSlides } from '../src/views/editor/ops/clipboard.ts';
import { followSongs, songAt, songSlides } from '../src/views/editor/ops/deckSongs.ts';
import { DEFAULT_LOOK } from '../src/views/editor/ops/deckLook.ts';
import { layoutSlide } from '../src/views/editor/ops/layouts.ts';
import { LOCK_REFUSAL, lockGuard, songFollowGuard } from '../src/views/editor/ops/userLock.ts';

const ON = { objectLock: true };
const LYRICS = 'Verse 1\nv1 a\nv1 b\n\nChorus\nc a\nc b\n\nVerse 2\nv2 a\nv2 b\n';

function deck(pasted = false): Presentation {
  const song = songFromParsed(parseLyrics(LYRICS), { title: 'Song', theme: DEFAULT_THEME });
  const lib = Presentation.parse({
    ...song,
    rev: 1,
    meta: { tags: [] },
    arrangements: [
      {
        id: 'a',
        name: 'A',
        sectionIds: ['V1', 'C', 'V2', 'C'].map((c) => song.sections.find((s) => s.short === c)!.id),
      },
    ],
  });
  const shell = (slides: Slide[]) =>
    Presentation.parse({
      id: 'deck',
      title: 'Deck',
      kind: 'slides',
      meta: { tags: [], look: DEFAULT_LOOK },
      sections: [
        {
          id: 'sec',
          label: 'Slides',
          short: 'S',
          slides: [{ ...layoutSlide('title', DEFAULT_LOOK, { title: 'Hi' }), id: 'hi' }, ...slides],
        },
      ],
    });
  const look = pasted ? 'deck' : 'song';
  const made = songSlides(lib, shell([]), { look });
  // As the Song dialog adds it: pasted after the open slide, so every slide and object has an id of its own.
  return pasted ? pasteSlides(shell([]), 'hi', made).p : shell(made);
}

const all = (p: Presentation) => p.sections.flatMap((s) => s.slides);
const chorus = (p: Presentation, n: number) =>
  songAt(p, all(p).find((s) => s.song)!.id)!.song.parts.filter((x) => x.code === 'C')[n]!.slides[0]!;
const lyricId = (s: Slide) => s.objects.find((o) => o.type === 'text' && !o.origin?.role)!.id;
const edit = (
  p: Presentation,
  slideId: string,
  f: (o: Slide['objects'][number]) => Slide['objects'][number],
) => ({
  ...p,
  sections: p.sections.map((sec) => ({
    ...sec,
    slides: sec.slides.map((s) =>
      s.id === slideId ? { ...s, objects: s.objects.map((o) => (o.id === lyricId(s) ? f(o) : o)) } : s,
    ),
  })),
});
const lyric = (s: Slide) => (s.objects.find((o) => o.id === lyricId(s)) as { text?: string }).text;
const lockOf = (s: Slide) => (s.objects.find((o) => o.id === lyricId(s)) as { lock?: string }).lock;

describe('a user lock in a song repeated in a deck', () => {
  it('goes to every singing of the section, and locking is no edit the guard refuses', () => {
    const p = deck();
    const first = chorus(p, 0).id;
    const locked = edit(p, first, (o) => ({ ...o, lock: 'all' }) as typeof o);
    const r = followSongs(p, locked, first).p;
    expect(lockOf(chorus(r, 0))).toBe('all');
    expect(lockOf(chorus(r, 1))).toBe('all');
    expect(lockGuard(p, r, undefined, ON)).toBeUndefined();
  });

  it('refuses the words of a locked lyric typed in a repeat, which the other singing would take over', () => {
    const p0 = deck();
    const first = chorus(p0, 0).id;
    const p = followSongs(
      p0,
      edit(p0, first, (o) => ({ ...o, lock: 'all' }) as typeof o),
      first,
    ).p;
    const second = chorus(p, 1).id;
    const typed = edit(p, second, (o) => ({ ...o, text: 'changed' }) as typeof o);
    const r = followSongs(p, typed, second).p;
    expect(lockGuard(p, r, undefined, ON)).toBe(LOCK_REFUSAL);
    expect(lockGuard(p, r, undefined, { objectLock: false })).toBeUndefined();
  });
});

describe('a song pasted into a deck in its look, as the Song dialog adds it', () => {
  beforeEach(() => useToasts.setState({ list: [] }));
  const lockedDeck = () => {
    const p = deck(true);
    const first = chorus(p, 0).id;
    return followSongs(
      p,
      edit(p, first, (o) => ({ ...o, lock: 'all' }) as typeof o),
      first,
    ).p;
  };

  it("takes an edit of one chorus into the other: the repeats' own backgrounds and ids are no lock it breaks", () => {
    const p = deck(true);
    expect(chorus(p, 0).objects[0]!.id).not.toBe(chorus(p, 1).objects[0]!.id);
    openPresentation(p);
    const second = chorus(p, 1).id;
    selectSlide(second);
    change((d) => edit(d, second, (o) => ({ ...o, text: 'we will shout' }) as typeof o), { tools: ON });
    const now = useEditor.getState().draft!;
    expect(useToasts.getState().list).toEqual([]);
    expect(lyric(chorus(now, 0))).toBe('we will shout');
    expect(lyric(chorus(now, 1))).toBe('we will shout');
    expect(useEditor.getState().songEdit).toMatchObject({ part: chorus(now, 1).song!.part });
  });

  it('refuses the words of a locked lyric in either chorus, and checks what the repeat takes', () => {
    const p = lockedDeck();
    expect(lockOf(chorus(p, 0))).toBe('all');
    expect(lockOf(chorus(p, 1))).toBe('all');
    openPresentation(p);
    const second = chorus(p, 1).id;
    selectSlide(second);
    change((d) => edit(d, second, (o) => ({ ...o, text: 'changed' }) as typeof o), { tools: ON });
    expect(useEditor.getState().draft).toBe(p);
    expect(useToasts.getState().list.map((t) => t.text)).toEqual([LOCK_REFUSAL]);
    // The repeat's step alone: a locked lyric there that would change is refused, under the ids it had.
    const first = chorus(p, 0).id;
    const typed = edit(p, first, (o) => ({ ...o, text: 'changed' }) as typeof o);
    const followed = followSongs(p, typed, first).p;
    expect(songFollowGuard(typed, followed, undefined, ON)).toBe(LOCK_REFUSAL);
    expect(songFollowGuard(typed, followed, undefined, { objectLock: false })).toBeUndefined();
  });
});
