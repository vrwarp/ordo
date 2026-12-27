/** design/37: a loop in the playlist, and the move over to it from library loops. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { expandCues, LOOP_VIDEO_GRACE_MS, LOOP_VIDEO_UNKNOWN_MS } from './cues.ts';
import { validatePlaylist } from './goLive.ts';
import { loopedItem, loopedPlaylist, loopTimeOf, unlooped } from './loopUpgrade.ts';
import { changeDeck, deckIdsOf, decksOf, findDeck, loopTitle, mapDecks } from './playlistDecks.ts';
import { applyPlaylistOp, copiedPlaylist, planReadiness, undoPlaylistOp } from './playlistOps.ts';
import { referencedMediaIds } from './resolve.ts';
import { type Media, type Playlist, PlaylistItem, type Presentation } from './schemas.ts';

const deck = (id: string, slides: string[], over: Partial<Presentation> = {}): Presentation => ({
  id,
  rev: 1,
  title: `Deck ${id}`,
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: `${id}-s`, label: 'S', short: 'S', slides: slides.map((s) => ({ id: s, objects: [] })) }],
  arrangements: [],
  archived: false,
  ...over,
});
const f = { hash: 'h', bytes: 1, mime: 'x', path: 'p' };
const file = (id: string, kind: Media['kind'], over: Partial<Media> = {}): Media => ({
  id,
  rev: 1,
  name: id,
  tags: [],
  kind,
  original: f,
  delivery: f,
  state: 'ready',
  loop: false,
  isBackground: false,
  ...over,
});
const loop = PlaylistItem.parse({
  id: 'L',
  kind: 'loop',
  defaultSlideMs: 5000,
  audioMediaId: 'music',
  countdownTimer: { kind: 'countdownTo', timeOfDay: '10:00' },
  entries: [
    { id: 'e1', kind: 'presentation', presentationId: 'a' },
    { id: 'e2', kind: 'media', mediaId: 'talkie' },
    { id: 'e3', kind: 'media', mediaId: 'silent' },
    { id: 'e4', kind: 'media', mediaId: 'pic', durationMs: 3000 },
    { id: 'e5', kind: 'presentation', presentationId: 'b', hiddenSlides: ['b1'] },
  ],
});
const media = {
  music: file('music', 'audio'),
  talkie: file('talkie', 'video', { durationMs: 20_000, audio: { gainDb: 0 } }),
  silent: file('silent', 'video'),
  pic: file('pic', 'image'),
};
const presentations = { a: deck('a', ['a1', 'a2']), b: deck('b', ['b1', 'b2']) };
const playlist = (items: PlaylistItem[]): Playlist => ({ id: 'pl', rev: 1, name: 'P', items });

describe('expandCues of a loop', () => {
  const cues = expandCues({ playlist: playlist([loop]), presentations, media });
  it('gives the cues of every entry to the one item', () => {
    expect(cues.map((c) => [c.itemId, c.entryId, c.slideId ?? c.mediaId])).toEqual([
      ['L', 'e1', 'a1'],
      ['L', 'e1', 'a2'],
      ['L', 'e2', 'talkie'],
      ['L', 'e3', 'silent'],
      ['L', 'e4', 'pic'],
      ['L', 'e5', 'b1'],
      ['L', 'e5', 'b2'],
    ]);
    expect(new Set(cues.map((c) => c.timerId))).toEqual(new Set(['L-timer']));
    // The two decks' sections are told apart.
    expect(cues[0]!.arrangementPos).not.toBe(cues[5]!.arrangementPos);
    expect(cues[5]!.hidden).toBe(true);
  });
  it('every cue moves on: by its time, a video at the latest after its length', () => {
    expect(cues.map((c) => c.autoAdvanceMs)).toEqual([
      5000,
      5000,
      20_000 + LOOP_VIDEO_GRACE_MS,
      LOOP_VIDEO_UNKNOWN_MS,
      3000,
      5000,
      5000,
    ]);
    expect(cues.every((c) => c.loop !== true)).toBe(true);
  });
  it('the music reaches over the whole loop, and waits for a video with sound', () => {
    expect(cues[0]!.slideAudio).toMatchObject({ mediaId: 'music', fromCue: 0, untilCue: 6 });
    expect(cues[2]!.slideAudio).toBeUndefined();
    expect(cues[2]!.holdsMusic).toBe(true);
    expect(cues[3]!.slideAudio?.mediaId).toBe('music');
    const quiet = {
      ...loop,
      entries: [{ id: 'e', kind: 'media', mediaId: 'talkie', audio: { gainDb: -100 } }],
    } as PlaylistItem;
    expect(expandCues({ playlist: playlist([quiet]), presentations, media })[0]!.holdsMusic).toBeUndefined();
  });
  it('every file it uses is in the manifest', () => {
    expect([...referencedMediaIds(playlist([loop]), presentations)].sort()).toEqual([
      'music',
      'pic',
      'silent',
      'talkie',
    ]);
  });
  it('an empty loop, and one whose decks are gone, has no cues', () => {
    const empty = { ...loop, entries: [] } as PlaylistItem;
    expect(expandCues({ playlist: playlist([empty]), presentations, media })).toEqual([]);
    expect(expandCues({ playlist: playlist([loop]), presentations: {}, media: {} })).toEqual([]);
  });
});

describe('decks of a playlist', () => {
  const byHand: PlaylistItem = { id: 'p', kind: 'presentation', presentationId: 'a' };
  it('finds them in loops and out of them', () => {
    expect(decksOf(loop).map((d) => d.presentationId)).toEqual(['a', 'b']);
    expect(deckIdsOf({ items: [byHand, loop] })).toEqual(['a', 'b']);
    expect(findDeck([byHand, loop], 'e5')?.index).toBe(1);
  });
  it('takes stored items nobody has checked', () => {
    for (const bad of [null, undefined, {}, { kind: 'loop' }, { kind: 'loop', entries: [null, {}, 3] }])
      expect(decksOf(bad as never)).toEqual([]);
    expect(deckIdsOf({ items: 'x' })).toEqual([]);
  });
  it('takes decks out, and the loop with its last entry', () => {
    const out = mapDecks(loop, (d) => (d.presentationId === 'a' ? undefined : d));
    expect(out?.kind === 'loop' && out.entries.map((e) => e.id)).toEqual(['e2', 'e3', 'e4', 'e5']);
    const one = {
      ...loop,
      entries: [{ id: 'e', kind: 'presentation', presentationId: 'a' }],
    } as PlaylistItem;
    expect(mapDecks(one, () => undefined)).toBeUndefined();
    expect(mapDecks(loop, (d) => d)).toBe(loop);
    expect(changeDeck([byHand, loop], 'e1', (d) => ({ ...d, hiddenSlides: ['a1'] }))[0]).toBe(byHand);
  });
  it('is called by its title, else by its only entry', () => {
    expect(loopTitle({ title: 'Welcome', entries: [] }, () => 'x')).toBe('Welcome');
    expect(loopTitle({ entries: [{ id: 'e', kind: 'media', mediaId: 'm' }] }, () => 'Film')).toBe('Film');
    expect(loopTitle(loop as never, () => 'x')).toBe('Loop');
  });
});

describe('playlist changes to a loop', () => {
  const p = playlist([loop]);
  it('hides slides, sets a background and reorders by entry, and each undoes', () => {
    for (const op of [
      { k: 'hide', itemId: 'e1', hiddenSlides: ['a2'] },
      { k: 'background', itemId: 'e5', mediaId: 'pic' },
      { k: 'arrangement', itemId: 'e1', sections: ['a-s', 'a-s'] },
      { k: 'entries', itemId: 'L', order: ['e5', 'e1', 'e2', 'e3', 'e4'] },
    ] as const) {
      const q = applyPlaylistOp(p, op as never);
      expect(q).not.toEqual(p);
      const back = applyPlaylistOp(q, undoPlaylistOp(p, op as never)!);
      expect(expandCues({ playlist: back, presentations, media })).toEqual(
        expandCues({ playlist: p, presentations, media }),
      );
    }
  });
  it('a copy has ids of its own and shows every slide again', () => {
    const [it] = copiedPlaylist(p, { name: 'Copy' }).items as Extract<PlaylistItem, { kind: 'loop' }>[];
    const ids = [it!.id, ...it!.entries.map((e) => e.id)];
    expect(ids.some((id) => ['L', 'e1', 'e2', 'e3', 'e4', 'e5'].includes(id))).toBe(false);
    expect(new Set(ids).size).toBe(6);
    expect(JSON.stringify(it)).not.toContain('hiddenSlides');
  });
  it('readiness looks into it', () => {
    const from = {
      presentation: (id: string) => (id === 'a' ? presentations.a : undefined),
      media: () => undefined,
    };
    const lines = planReadiness(p, from as never);
    expect(lines.some((l) => l.what === 'deck_missing' && l.level === 'stop')).toBe(true);
    expect(planReadiness(playlist([{ ...loop, entries: [] } as PlaylistItem]), from as never)).toContainEqual(
      {
        level: 'check',
        itemId: 'L',
        what: 'loop_empty',
      },
    );
  });
  it('is kept by validatePlaylist', () => {
    expect(validatePlaylist(p)).toMatchObject({ playlist: { items: [loop] }, problems: [] });
  });
});

describe('moving over from library loops', () => {
  const old = deck('w', ['w1', 'w2', 'w3'], { kind: 'loop', loop: { defaultSlideMs: 6000 } });
  old.sections[0]!.slides[1]!.durationMs = 2500;
  const former = new Map([['w', loopTimeOf(old)]]);

  it('plays exactly as before', () => {
    fc.assert(
      fc.property(
        fc.record(
          {
            hiddenSlides: fc.subarray(['w1', 'w2', 'w3']),
            audioMediaId: fc.constantFrom('music', 'gone'),
            countdownTimer: fc.constant({ kind: 'countdownTo' as const, timeOfDay: '10:00' }),
            clicks: fc.boolean(),
            skipped: fc.boolean(),
            showMedia: fc.boolean(),
            keepBackground: fc.boolean(),
            backgroundMediaId: fc.constant('pic'),
            sections: fc.constant(['w-s', 'w-s']),
            transition: fc.constant({ kind: 'cut' as const, ms: 0 }),
          },
          { requiredKeys: [] },
        ),
        (over) => {
          const item = { id: 'i', kind: 'presentation', presentationId: 'w', ...over } as PlaylistItem;
          const now = loopedItem(item, former);
          expect(PlaylistItem.safeParse(now).success).toBe(true);
          const strip = (cues: ReturnType<typeof expandCues>) =>
            cues.map(({ entryId: _e, slideAudio: a, ...c }) => ({
              ...c,
              music: a?.mediaId,
              until: a?.untilCue,
            }));
          const before = expandCues({ playlist: playlist([item]), presentations: { w: old }, media });
          const after = expandCues({ playlist: playlist([now]), presentations: { w: unlooped(old) }, media });
          expect(strip(after)).toEqual(strip(before));
        },
      ),
    );
  });
  it('leaves everything else alone, and a second time changes nothing', () => {
    const other: PlaylistItem = { id: 'o', kind: 'presentation', presentationId: 'a', clicks: true };
    const p = playlist([other, { id: 'i', kind: 'presentation', presentationId: 'w' }]);
    const q = loopedPlaylist(p, former);
    expect(q.items[0]).toBe(other);
    expect(q.items[1]!.kind).toBe('loop');
    expect(loopedPlaylist(q, former)).toBe(q);
    expect(unlooped(old)).toMatchObject({ kind: 'slides', sections: old.sections });
    expect('loop' in unlooped(old)).toBe(false);
    expect(unlooped(presentations.a)).toBe(presentations.a);
  });
});
