import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addFixes,
  adjustedPlaylist,
  DEFAULT_THEME,
  fixedDeck,
  fixedPlaylist,
  fixedTexts,
  type FixedText,
  type LiveFixes,
  liveFixesOf,
  lyricSlide,
  type Playlist,
  type Presentation,
  type ResolvedPlaylist,
  shownDeck,
  type TextObject,
} from './index.ts';

/*
 * End service saves the live text fixes (ADR 0015) to the library. The stored text object is edited as typing
 * the fix would edit it, so coloured words stay where they were and numbering and bullets are kept (stress test
 * of 0.15.0, bug 2b: the save replaced the text under the old runs and dropped the paragraph styles).
 */

const RED = { r: 1, g: 0, b: 0, a: 1 };

function pres(text: string, over: Partial<TextObject> = {}): Presentation {
  const sl = lyricSlide(text, DEFAULT_THEME);
  const o = { ...(sl.objects[0] as TextObject), id: 't', ...over };
  return {
    id: 'p',
    rev: 3,
    title: 'Song',
    kind: 'song',
    meta: { tags: [] },
    sections: [{ id: 's', label: 'V1', short: 'V1', slides: [{ ...sl, id: 'sl', objects: [o] }] }],
    arrangements: [],
    archived: false,
  };
}
/** The words of `live`, saved into `stored`, which nobody changed since the service began unless `base` says so. */
const hotfixedSections = (stored: Presentation, live: Presentation, base = stored) => {
  const texts: FixedText[] = live.sections
    .flatMap((x) => x.slides)
    .map((sl, i) => ({
      slideId: sl.id,
      objectId: 't',
      text: (sl.objects[0] as TextObject).text,
      place: i + 1,
    }));
  return fixedTexts(stored, texts, base).sections ?? null;
};
const textOf = (sections: Presentation['sections']) => sections[0]!.slides[0]!.objects[0] as TextObject;

describe('fixedTexts', () => {
  it('is null when the live copy has the stored words', () => {
    expect(hotfixedSections(pres('one\ntwo'), pres('one\ntwo'))).toBeNull();
  });

  it('keeps a coloured word on its letters and the paragraph styles', () => {
    const stored = pres('Jesus is Lord\nof all', {
      runs: [{ start: 9, end: 13, color: RED }],
      paras: [{ bullet: { char: '•' } }, { bullet: { char: '•' } }],
    });
    // the live copy as an older reducer left it: the new words, the runs where they were, no paragraph styles
    const live = pres('Christ Jesus is Lord\nof all', { runs: [{ start: 9, end: 13, color: RED }] });
    const out = textOf(hotfixedSections(stored, live)!);
    expect(out.text).toBe('Christ Jesus is Lord\nof all');
    expect(out.runs).toEqual([{ start: 16, end: 20, color: RED }]);
    expect(out.paras).toEqual([{ bullet: { char: '•' } }, { bullet: { char: '•' } }]);
  });

  it('leaves every other slide and object as the library has it', () => {
    const stored = pres('one');
    const out = hotfixedSections(stored, pres('won'))!;
    expect(out[0]!.slides[0]!.id).toBe('sl');
    expect(textOf(out).style).toEqual(textOf(stored.sections).style);
  });

  it('drops the import mark (fitHold, 0.16.0 N4) from a fixed box, as the live state does, and keeps it elsewhere', () => {
    const held = (text: string) => {
      const p = pres(text);
      const o = textOf(p.sections);
      return pres(text, { style: { ...o.style, autofit: 'shrink', fitHold: true } });
    };
    const out = textOf(hotfixedSections(held('one\ntwo'), pres('one\ntoo'))!);
    expect(out.text).toBe('one\ntoo');
    expect(out.style.fitHold).toBeUndefined();
    expect(out.style.autofit).toBe('shrink');
    // no word changed: nothing is saved and the stored box keeps its mark
    const same = held('one\ntwo');
    expect(hotfixedSections(same, pres('one\ntwo'))).toBeNull();
    expect(textOf(same.sections).style.fitHold).toBe(true);
  });

  it('leaves the number of an imported slide as it is kept, and keeps it through a fix beside it', () => {
    const at = { origin: { src: 'pptx', role: 'deco' } } as Partial<TextObject>;
    const stored = pres('Pgae ‹#›', at);
    const live = shownDeck(stored);
    expect(textOf(live.sections).text).toBe('Pgae 1');
    expect(hotfixedSections(stored, live)).toBeNull();
    expect(textOf(hotfixedSections(stored, pres('Page 1', at))!).text).toBe('Page ‹#›');
  });
  it('words over an imported number are words', () => {
    const at = { origin: { src: 'pptx', role: 'slideNumber', ph: 'sldNum:12' } } as Partial<TextObject>;
    expect(hotfixedSections(pres('7', at), shownDeck(pres('7', at)))).toBeNull();
    const o = textOf(hotfixedSections(pres('7', at), pres('2026', at))!);
    expect([o.text, o.origin?.role]).toEqual(['2026', 'body']);
  });

  it('leaves words that somebody else changed since, and says which words', () => {
    const texts = [{ slideId: 'sl', objectId: 't', text: 'won', place: 1 }];
    expect(fixedTexts(pres('uno'), texts, pres('one'))).toEqual({
      kept: ['won'],
      clashes: [{ slideId: 'sl', objectId: 't', place: 1, ours: 'won', theirs: 'uno' }],
    });
    // the same fix made there too is nothing to save and nothing left out
    expect(fixedTexts(pres('won'), texts, pres('one'))).toEqual({ kept: [], clashes: [] });
    // what else they changed in the box stays
    const bold = pres('one', { name: 'Verse' } as Partial<TextObject>);
    const out = textOf(fixedTexts(bold, texts, pres('one')).sections!);
    expect([out.text, (out as { name?: string }).name]).toEqual(['won', 'Verse']);
  });
});

const list = (items: object[], rev = 1) => ({ id: 'pl', rev, name: 'Sunday', items }) as unknown as Playlist;
const item = (id: string, over = {}) => ({ id, kind: 'presentation', presentationId: 'p', ...over });
const state = (id: string, skipped = false, deck: object = {}) => ({
  id,
  kind: 'presentation',
  skipped,
  decks: [{ id, ...deck }],
});

describe('adjustedPlaylist', () => {
  it('takes what was changed live, field by field, and keeps what was changed in the library since', () => {
    const base = list([item('a'), item('b'), item('c', { sections: ['v1'] })]);
    const now = list([
      item('b', { note: 'slow' }),
      item('a', { skipped: true }),
      item('c', { sections: ['v2'] }),
    ]);
    const live = [
      state('a'),
      state('b', true, { hiddenSlides: ['x'] }),
      state('c', false, { sections: ['v3'] }),
    ];
    expect(adjustedPlaylist(now, live, base)!.items).toEqual([
      { ...item('b', { note: 'slow' }), skipped: true, hiddenSlides: ['x'] },
      item('a', { skipped: true }),
      item('c', { sections: ['v2'] }),
    ]);
  });
  it('is undefined when nothing was changed live, or when it is saved already', () => {
    const base = list([item('a')]);
    expect(adjustedPlaylist(base, [state('a')], base)).toBeUndefined();
    expect(adjustedPlaylist(list([item('a', { skipped: true })]), [state('a', true)], base)).toBeUndefined();
  });
});

describe('liveFixesOf', () => {
  const resolved = (p: Presentation, playlist = list([item('a')])) =>
    ({ playlist, presentations: { p } }) as unknown as ResolvedPlaylist;
  it('says only what was changed, and nothing when nothing was', () => {
    const p = pres('one');
    const was = { playlist: list([item('a')]), deck: () => p };
    expect(liveFixesOf(resolved(p), was)).toBeUndefined();
    expect(liveFixesOf(resolved(pres('won')), was)).toEqual({
      decks: [{ id: 'p', rev: 3, texts: [{ slideId: 'sl', objectId: 't', text: 'won', place: 1 }] }],
    });
    expect(liveFixesOf(resolved(p, list([item('a', { skipped: true })])), was)?.playlist).toMatchObject({
      id: 'pl',
      rev: 1,
      items: [{ id: 'a', skipped: true }],
    });
  });
  it('says everything when it is not known what the service began with', () => {
    const out = liveFixesOf(resolved(pres('one')), { deck: () => undefined })!;
    expect(out.decks[0]!.texts).toHaveLength(1);
    expect(out.playlist?.items).toHaveLength(1);
  });
});

/* Services of one computer without the hub, and the hub's library that somebody else may change (design/42 step 1). */
describe('fixes that wait for the hub', () => {
  type Hub = { now: Presentation; versions: Map<number, Presentation> };
  const hubWith = (text: string): Hub => {
    const now = pres(text);
    return { now, versions: new Map([[now.rev, now]]) };
  };
  const put = (h: Hub, text: string): void => {
    const o = h.now.sections[0]!.slides[0]!.objects[0] as TextObject;
    const sl = h.now.sections[0]!.slides[0]!;
    h.now = {
      ...h.now,
      rev: h.now.rev + 1,
      sections: [{ ...h.now.sections[0]!, slides: [{ ...sl, objects: [{ ...o, text }] }] }],
    };
    h.versions.set(h.now.rev, h.now);
  };
  /** As `saveLiveFixes` does it. */
  const send = (h: Hub, list: readonly LiveFixes[]): string[] =>
    list.flatMap((f) =>
      f.decks.flatMap((d) => {
        const { sections, kept } = fixedTexts(h.now, d.texts, h.versions.get(d.rev)!);
        if (sections) {
          h.now = { ...h.now, rev: h.now.rev + 1, sections };
          h.versions.set(h.now.rev, h.now);
        }
        return kept;
      }),
    );
  const words = (p: Presentation) => textOf(p.sections).text;
  /** A service of `copy` as it is here, in which the line gets these words. */
  const service = (
    copy: Presentation,
    waiting: LiveFixes[],
    sent: LiveFixes[],
    text: string,
  ): LiveFixes[] => {
    // What was sent counts here until the copy has it (`withWaiting`).
    const began = fixedDeck(copy, [...sent, ...waiting]);
    if (words(began) === text) return waiting;
    const fix: FixedText = { slideId: 'sl', objectId: 't', text, place: 1, was: [words(began)] };
    return addFixes(waiting, { decks: [{ id: 'p', rev: copy.rev, texts: [fix] }] }, sent);
  };

  it('T1.1 takes the second fix of a line when the library has the first, and not over somebody else’s words', () => {
    const h = hubWith('Amazing Grase');
    const copy = h.now;
    const first = service(copy, [], [], 'Amazing Grace');
    expect(send(h, first)).toEqual([]);
    const second = service(copy, first, [], 'Amazing Grace!');
    expect(second).toHaveLength(1);
    expect(send(h, second)).toEqual([]);
    expect(words(h.now)).toBe('Amazing Grace!');
    put(h, 'Somebody’s words');
    expect(send(h, service(copy, second, [], 'Ours again'))).toEqual(['Ours again']);
    expect(words(h.now)).toBe('Somebody’s words');
  });

  it('takes back a fix that the next service undid', () => {
    const h = hubWith('one');
    const copy = h.now;
    const first = service(copy, [], [], 'two');
    send(h, first);
    send(h, service(copy, first, [], 'one'));
    expect(words(h.now)).toBe('one');
  });

  it('does the same for what was skipped', () => {
    const base = {
      id: 'pl',
      rev: 1,
      name: 'Sunday',
      items: [{ id: 'a', kind: 'presentation', presentationId: 'p' }],
    } as unknown as Playlist;
    const skip = (skipped: boolean) => [{ id: 'a', kind: 'presentation', skipped, decks: [{ id: 'a' }] }];
    const one = addFixes([], { playlist: { id: 'pl', rev: 1, items: skip(true) }, decks: [] });
    const saved = fixedPlaylist(base, one);
    expect(saved.items[0]!.skipped).toBe(true);
    const two = addFixes(one, { playlist: { id: 'pl', rev: 1, items: skip(false) }, decks: [] });
    expect(two).toHaveLength(1);
    // The library may have taken the first already.
    const p = two[0]!.playlist!;
    expect(adjustedPlaylist({ ...saved, rev: 2 }, p.items, base, p.was)!.items[0]!.skipped).toBeUndefined();
    expect(fixedPlaylist(base, two)).toBe(base);
  });

  it('T1.2 keeps the newest words of ours, or somebody else’s, and never older ones of ours', () => {
    const step = fc.oneof(
      { weight: 4, arbitrary: fc.record({ k: fc.constant('serve' as const), w: fc.nat({ max: 3 }) }) },
      { weight: 2, arbitrary: fc.constant({ k: 'send' as const }) },
      { weight: 1, arbitrary: fc.constant({ k: 'lost' as const }) },
      { weight: 1, arbitrary: fc.constant({ k: 'load' as const }) },
      { weight: 1, arbitrary: fc.constant({ k: 'theirs' as const }) },
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 14 }), (steps) => {
        const h = hubWith('start');
        let copy = h.now;
        let waiting: LiveFixes[] = [];
        let sent: LiveFixes[] = [];
        let ours = 'start';
        let theirs: string | undefined;
        for (const [i, s] of steps.entries()) {
          if (s.k === 'serve') {
            const next = service(copy, waiting, sent, `ours ${s.w}`);
            waiting = next;
            ours = `ours ${s.w}`;
          } else if (s.k === 'send' || s.k === 'lost') {
            send(h, waiting);
            // The hub took it and its answer was lost: it is sent again.
            if (s.k === 'send') [sent, waiting] = [[...sent, ...waiting], []];
          } else if (s.k === 'load') copy = h.now;
          else {
            theirs = `theirs ${i}`;
            put(h, theirs);
          }
        }
        send(h, waiting);
        const now = words(h.now);
        expect([ours, theirs]).toContain(now);
      }),
      { numRuns: 500 },
    );
  });
});
