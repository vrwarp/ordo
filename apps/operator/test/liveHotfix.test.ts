import { describe, expect, it } from 'vitest';
import { DEFAULT_THEME, type Presentation, type TextObject, lyricSlide, shownDeck } from '@ordo/domain';
import { hotfixedSections } from '../src/lib/liveHotfix.ts';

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
const textOf = (sections: Presentation['sections']) => sections[0]!.slides[0]!.objects[0] as TextObject;

describe('hotfixedSections', () => {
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
});
