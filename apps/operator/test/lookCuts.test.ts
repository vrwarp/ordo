/**
 * ed1 EO-2b Look cuts (owner, 2026-12-21: all six), with `OPTIONS_PANEL_ON` (every ed1 switch on, as the counts
 * audit): the text kinds' panel shows at most about half of 0.15.0's controls by default.
 * 1. Glow Size (`style.glow.radius`) shows only while a glow is on, under the Glow row.
 * 2. No shadow direction chips in the panel (the Angle field stays).
 * 3. Bend: one "Bend: <current> ▾" button opening All bends (which offers None).
 * 4. Style: one "Style ▾" button opening the same eight tiles.
 * 5. Colour pills are a swatch only in the panel (hex and alpha in the popover): Fill, Outline, Shadow, Box, Glow
 *    and Content's Text colour.
 * 6. Look is folded by default; it opens by itself only for effects that came with an imported file (the object
 *    has an import origin, `importedObject`).
 * The 0.15.0 panel (switch off) is pinned by test/ObjectPanel.test.ts's digests.
 */
import { DEFAULT_LYRIC_STYLE, DEFAULT_THEME, Presentation, type SlideObject } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary } from '../src/state/library.ts';
import { ALL_OPTIONS_ON } from '../src/views/editor/editorOptions.ts';
import { openPresentation, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { insertFocusGroup, insertFocusSection } from '../src/views/editor/insertKinds.ts';
import { GROUP_ORDER } from '../src/views/editor/objectSections.ts';
import { newWordArt } from '../src/views/editor/ops/insert.ts';
import { foldOpen, resetPanelFolds, setFoldOpen, usePanelFolds } from '../src/views/editor/panelFolds.ts';

const B = { x: 160, y: 120, w: 1600, h: 260, rotation: 0 };
const text = (id: string, extra: Partial<SlideObject> = {}): SlideObject =>
  ({
    id,
    type: 'text',
    box: B,
    text: 'Welcome to the audit deck\nSecond line of words',
    style: { ...DEFAULT_LYRIC_STYLE },
    opacity: 1,
    ...extra,
  }) as SlideObject;
const wordart = {
  ...newWordArt(
    DEFAULT_THEME,
    'both',
    { cx: 960, cy: 540 },
    { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
  ),
  id: 'wa',
  warp: { preset: 'textArchUp' },
} as SlideObject;
const glowing = text('glowing', {
  style: { ...DEFAULT_LYRIC_STYLE, glow: { radius: 18, color: { r: 255, g: 200, b: 0, a: 1 } } },
} as never);
const imported = text('imported', { origin: { src: 'pptx', shapeId: 4 } } as never);

const slidesDeck = Presentation.parse({
  id: 'deck',
  title: 'Deck',
  kind: 'slides',
  sections: [
    {
      id: 'sec',
      label: 'Main',
      short: 'M',
      slides: [{ id: 'sl', objects: [text('text'), wordart, glowing, imported] }],
    },
  ],
});
const songDeck = Presentation.parse({
  id: 'song',
  title: 'Hymn',
  kind: 'song',
  themeId: DEFAULT_THEME.id,
  sections: [
    {
      id: 'v1',
      label: 'Verse 1',
      short: 'V1',
      slides: [{ id: 'l1', lyricObjectId: 'lyric', objects: [text('lyric')] }],
    },
  ],
});

function seed<T extends object>(
  store: { getInitialState: () => T; setState: (p: Partial<T>) => void },
  p: Partial<T>,
) {
  Object.assign(store.getInitialState(), p);
  store.setState(p);
}
function open(deck: Presentation, slideId: string) {
  openPresentation(deck);
  seed(useEditor, { draft: useEditor.getState().draft!, slideId, objectId: undefined });
}

const ON = toolsOf({
  insert: true,
  wordart: true,
  shapes: true,
  effects: true,
  charts: true,
  options: ALL_OPTIONS_ON,
});
const obj = (id: string) =>
  useEditor
    .getState()
    .draft!.sections.flatMap((s) => s.slides)
    .flatMap((s) => s.objects)
    .find((o) => o.id === id)!;
const render = (o: SlideObject, tools = ON) => {
  // Server rendering reads a store's initial state: seed the folds there too.
  Object.assign(usePanelFolds.getInitialState(), usePanelFolds.getState());
  return renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: tools },
      createElement(ObjectPanel, { o, readOnly: false }),
    ),
  );
};
const openAll = (id: string) => {
  for (const g of GROUP_ORDER) setFoldOpen(id, g, true);
};
/** The markup of one group (its section to the next group's). */
const group = (h: string, g: string) => {
  const at = h.indexOf(`data-fold-group="${g}"`);
  const next = h.indexOf('data-fold-group="', at + 1);
  return h.slice(at, next < 0 ? undefined : next);
};

const VOID = new Set(['input', 'img', 'br', 'hr', 'col', 'source', 'wbr']);
/**
 * The controls a person sees in the panel's markup, as the counts audit counts them (button, input, select,
 * textarea, summary; nothing inside a closed details but its summary; no hidden input).
 */
export function visibleControls(h: string): number {
  let n = 0;
  const stack: { tag: string; closed: boolean }[] = [];
  for (const m of h.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"]|"[^"]*")*?)(\/?)>/g)) {
    const [, close, tag, attrs, selfClose] = m as unknown as [string, string, string, string, string];
    if (close) {
      const at = stack.map((x) => x.tag).lastIndexOf(tag);
      if (at >= 0) stack.length = at;
      continue;
    }
    const inClosed = stack.some((x, i) => x.closed && !(tag === 'summary' && i === stack.length - 1));
    if (/^(input|select|textarea|button|summary)$/.test(tag) && !/type="hidden"/.test(attrs) && !inClosed)
      n++;
    if (!VOID.has(tag) && !selfClose)
      stack.push({ tag, closed: tag === 'details' && !/\sopen(=|\s|$)/.test(attrs) });
  }
  return n;
}

/**
 * The drawer around the panel adds its own controls (4: close and the tabs, the counts audit's chrome, measured at
 * 0dc5a98b where the audit's panel count equalled this markup count: 76, 78, 76), so the panel alone is held to the
 * target less those. Targets: half of 0.15.0's default count (text box 82 -> 41, WordArt 84 -> 42, lyric 82 -> 41),
 * measured in the audit as panel + chrome.
 */
const CHROME = 4;
const TARGET = { text: 41, wa: 42, lyric: 41 } as const;

describe('Look cuts (EO-2b, OPTIONS_PANEL_ON)', () => {
  beforeAll(() => preloadEditorParts());
  beforeEach(() => {
    open(slidesDeck, 'sl');
    seed(useLibrary, { data: { ...useLibrary.getState().data } });
    resetPanelFolds();
  });

  it('text box, WordArt and lyric reach the targets by default (Look folded)', () => {
    const counts: Record<string, number> = {};
    for (const id of ['text', 'wa'] as const) counts[id] = visibleControls(render(obj(id)));
    open(songDeck, 'l1');
    resetPanelFolds();
    counts.lyric = visibleControls(render(obj('lyric')));
    for (const [id, t] of Object.entries(TARGET)) expect(counts[id], id).toBeLessThanOrEqual(t - CHROME);
  });

  it('Look folded by default for effects made here; open by itself for an imported object’s effects', () => {
    for (const id of ['text', 'wa', 'glowing']) {
      const h = render(obj(id));
      expect(h, id).toMatch(/data-fold-group="look"[^>]*>\s*<button[^>]*aria-expanded="false"/);
      expect(group(h, 'look'), id).toContain('fold-summary');
    }
    const h = render(obj('imported'));
    expect(h).toMatch(/data-fold-group="look"[^>]*>\s*<button[^>]*aria-expanded="true"/);
    // The rule itself: Look needs effects and an import; Content opens always; Arrange/Advanced as before.
    expect(foldOpen('x1', 'look', ['Shadow'], false)).toBe(false);
    expect(foldOpen('x2', 'look', ['Shadow'], true)).toBe(true);
    expect(foldOpen('x3', 'look', [], true)).toBe(false);
    expect(foldOpen('x4', 'content', [], false)).toBe(true);
    expect(foldOpen('x5', 'advanced', ['Wrap off'], false)).toBe(true);
    // The user's choice still wins.
    setFoldOpen('x6', 'look', true);
    expect(foldOpen('x6', 'look', [], false)).toBe(true);
  });

  it('Glow Size shows only while a glow is on, under the Glow row', () => {
    openAll('text');
    openAll('glowing');
    const off = group(render(obj('text')), 'look');
    expect(off).not.toMatch(/aria-label="Size"/);
    const on = group(render(obj('glowing')), 'look');
    const row = on.slice(on.indexOf('data-look-row="glow"'), on.indexOf('data-look-row="bend"'));
    expect(row).toMatch(/aria-label="Size"/);
    expect([...on.matchAll(/aria-label="Size"/g)]).toHaveLength(1);
    // Size never turns the glow off (None does): at 0 the slider would vanish under the pointer or the focus.
    expect(row).toMatch(/<input type="range" min="1"[^>]*aria-label="Size"/);
  });

  it('no shadow direction chips in the panel; the Angle field stays', () => {
    openAll('text');
    const look = group(render(obj('text')), 'look');
    expect(look).not.toContain('aria-label="Shadow direction"');
    expect(look).not.toContain('data-dir=');
    expect(look).toMatch(/aria-label="Angle"/);
  });

  it('Bend is one "Bend: <current> ▾" button; All bends offers None', () => {
    openAll('wa');
    const look = group(render(obj('wa')), 'look');
    expect(look).toMatch(/data-look-bend-open[^>]*>Bend: Arch up ▾</);
    expect(look).not.toContain('All bends…');
    expect(look).not.toMatch(/data-tile="textArchUp"/);
    openAll('text');
    expect(group(render(obj('text')), 'look')).toMatch(/data-look-bend-open[^>]*>Bend: None ▾</);
  });

  it('Style is one "Style ▾" button (the tiles open from it)', () => {
    openAll('text');
    const look = group(render(obj('text')), 'look');
    expect(look).toMatch(/data-look-style-open[^>]*aria-haspopup="dialog"[^>]*>Style ▾</);
    expect(look).not.toContain('data-look=');
  });

  it('colour pills are a swatch only (no hex or alpha field) in Look and in Content’s Text colour', () => {
    openAll('glowing');
    const h = render(obj('glowing'));
    for (const g of ['look', 'content']) {
      const part = group(h, g);
      expect(part, g).not.toContain('aria-label="Hex color"');
      expect(part, g).not.toContain('color-pill-alpha');
    }
    const look = group(h, 'look');
    for (const name of ['Text fill', 'Outline colour', 'Shadow colour', 'Box colour', 'Glow colour'])
      expect(look, name).toContain(`aria-label="${name}"`);
    expect(group(h, 'content')).toContain('aria-label="Text color"');
  });
});

describe('the focus after an insert on a coarse pointer, with the options panel (track I §2.5)', () => {
  beforeAll(() => preloadEditorParts());
  beforeEach(() => {
    open(slidesDeck, 'sl');
    resetPanelFolds();
  });
  const rect = { id: 'r', type: 'shape', shape: 'rect', box: B, opacity: 1, radius: 0 } as SlideObject;

  it('names a section the panel renders, and the group to open for it', () => {
    expect(insertFocusSection(obj('text'), true)).toBe('textLook');
    expect(insertFocusGroup(obj('text'), true)).toBe('look');
    expect(insertFocusSection(rect, true)).toBe('shapeContent');
    expect(insertFocusGroup(rect, true)).toBe('content');
    openAll('text');
    expect(render(obj('text'))).toContain('data-ed-section="textLook"');
    // Switch off: 0.15.0's sections, no group.
    expect(insertFocusSection(obj('text'))).toBe('textStyle');
    expect(insertFocusSection(rect)).toBe('shape');
    expect(insertFocusGroup(obj('text'), false)).toBeUndefined();
  });
});
