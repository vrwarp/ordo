/**
 * B4 off switch through an injected parameter (plan §4.3 general rule, §7 rule 1; review th-2 / s-off-1): every
 * editor entry point of the song tools takes `songTools` (default `SONG_TOOLS_ON`), as PptxReport does
 * (pptxReportSong.test.ts), and shows nothing of the song tools with it off: the Slide panel's Split reveal, Show
 * all lines and Translation box; the Presentation panel's Convert to song and Treat as slides; the slide list's
 * Split reveal menu item; the Lyric Script's Re-flow. Never by editing the constant.
 */
import { DEFAULT_LYRIC_STYLE, type Presentation, type Slide, type TextObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PresentationPanel } from '../src/views/editor/PresentationPanel.tsx';
import { SlidePanel } from '../src/views/editor/SlidePanel.tsx';
import { SlidesPanel } from '../src/views/editor/SlidesPanel.tsx';
import { SongReflowEditor } from '../src/views/editor/SongReflowEditor.tsx';

const box = { x: 0, y: 0, w: 800, h: 400, rotation: 0 };
const text = (id: string, t: string, extra: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box,
  text: t,
  style: { ...DEFAULT_LYRIC_STYLE },
  opacity: 1,
  ...extra,
});
/** Two lines to reveal, and an imported second box a volunteer can mark as the translation. */
const slide: Slide = {
  id: 'sl',
  objects: [
    text('lyr', 'Amazing grace\nHow sweet the sound', { origin: { src: 'pptx', role: 'body', ph: 'body' } }),
    text('tr', 'Sublime gracia\nDel Señor', { origin: { src: 'pptx', role: 'body' } }),
  ],
} as unknown as Slide;
/** A reveal step: its second line hidden. */
const step: Slide = {
  id: 'st',
  objects: [text('lyr', 'Amazing grace\nHow sweet the sound', { paras: [{}, { hidden: true }] })],
} as unknown as Slide;
const pres = (kind: Presentation['kind'], slides: Slide[], extra: Record<string, unknown> = {}) =>
  ({
    id: 'p',
    rev: 1,
    title: 'Deck',
    kind,
    meta: { tags: [] },
    sections: [{ id: 'sec', label: 'Verse 1', short: 'V1', slides }],
    arrangements: [],
    ...extra,
  }) as unknown as Presentation;
const fromDeck = {
  source: { kind: 'pptx', native: { version: 3, slides: 1, native: 1, hybrid: 0, picture: 0 } },
};
/** One line: nothing to reveal. */
const single: Slide = { id: 'one', objects: [text('lyr', 'Amazing grace')] } as unknown as Slide;

const html = renderToStaticMarkup;

describe('SlidePanel songTools', () => {
  const on = (s: Slide, songTools: boolean) =>
    html(createElement(SlidePanel, { slide: s, p: pres('song', [s]), readOnly: false, songTools }));
  it('on: Split reveal, the translation box, and on a step Show all lines', () => {
    expect(on(slide, true)).toContain('Split reveal into slides');
    expect(on(slide, true)).toContain('Translation box');
    expect(on(step, true)).toContain('Show all lines');
  });
  it('off: none of the song tools', () => {
    for (const s of [slide, step]) {
      const out = on(s, false);
      expect(out).not.toContain('data-song-tools');
      expect(out).not.toContain('Split reveal');
      expect(out).not.toContain('Show all lines');
      expect(out).not.toContain('Translation box');
    }
  });
});

describe('PresentationPanel songTools', () => {
  const on = (p: Presentation, songTools: boolean) =>
    html(createElement(PresentationPanel, { p, readOnly: false, songTools }));
  it('on: Convert to song for a deck, Treat as slides for a song made from one', () => {
    expect(on(pres('slides', [slide]), true)).toContain('Convert to song');
    expect(on(pres('song', [slide], fromDeck), true)).toContain('data-song-tools="slides"');
  });
  it('off: neither', () => {
    expect(on(pres('slides', [slide]), false)).not.toContain('data-song-tools');
    expect(on(pres('song', [slide], fromDeck), false)).not.toContain('data-song-tools');
  });
});

describe('SlidesPanel songTools', () => {
  const on = (songTools: boolean) =>
    html(createElement(SlidesPanel, { p: pres('slides', [slide, single]), readOnly: false, songTools }));
  it('on: the slide that can be split offers Split reveal in its menu', () => {
    const out = on(true);
    expect(out).toMatch(/data-slide-id="sl"[^>]*data-split-reveal/);
    expect(out).not.toMatch(/data-slide-id="one"[^>]*data-split-reveal/);
  });
  it('off: no slide offers it', () => {
    expect(on(false)).not.toContain('data-split-reveal');
  });
});

describe('SongReflowEditor songTools', () => {
  const on = (songTools: boolean) =>
    html(
      createElement(SongReflowEditor, {
        presentation: pres('song', [slide]),
        readOnly: false,
        onSwitchToCanvas: () => {},
        songTools,
      }),
    );
  it('on: Re-flow lines per slide', () => {
    expect(on(true)).toContain('data-song-tools="reflow"');
  });
  it('off: no Re-flow', () => {
    expect(on(false)).not.toContain('data-song-tools');
  });
});
