/**
 * ed1 EO-2 (`OPTIONS_PANEL_ON`): one home per setting. The panel rendered for each kind with every ed1 switch on
 * and every group open: each control names the stored path it writes (`data-field`, on the control or on the
 * element that holds it), and no path appears twice; the text box's Line spacing is in Content, visible without
 * opening anything.
 *
 * Complete: every control (input, select, textarea, button) is inside a `data-field` home or a `data-action`
 * (a one-shot command that computes a new value from a rule or a preset and shows no stored value: a group
 * header, Align to slide, a screen placement preset, Reset crop, Replace…). Derived views keep their own name:
 * the Bold toggle is `style.bold` (weight 400/700) beside Advanced's exact `style.fontWeight` (spec EO-2b keeps
 * both). A table's and a chart's insides (track ed2's) are one home each (`table`, `chart`).
 */
import { Presentation, type SlideObject } from '@ordo/domain';
import { m9Table } from '@ordo/domain/m9.test-util.ts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { DEFAULT_THEME } from '@ordo/domain';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { useLibrary } from '../src/state/library.ts';
import { openPresentation, useEditor } from '../src/views/editor/editorStore.ts';
import { ALL_OPTIONS_ON } from '../src/views/editor/editorOptions.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { newChart } from '../src/views/editor/ops/chart.ts';
import { newWordArt } from '../src/views/editor/ops/insert.ts';
import { GROUP_ORDER } from '../src/views/editor/objectSections.ts';
import { resetPanelFolds, setFoldOpen, usePanelFolds } from '../src/views/editor/panelFolds.ts';

const white = { r: 255, g: 255, b: 255, a: 1 };
const B = { x: 0, y: 0, w: 400, h: 300, rotation: 0 };
const OBJECTS: SlideObject[] = [
  {
    id: 'text',
    type: 'text',
    box: B,
    text: 'Hi',
    style: {
      fontFamily: 'Inter',
      fontSizePx: 72,
      color: white,
      shadow: { dx: 2, dy: 2, blur: 4, color: white },
    } as never,
    opacity: 1,
  } as SlideObject,
  { id: 'photo', type: 'image', box: B, mediaId: 'm1', fit: 'cover', opacity: 1, radius: 4 } as SlideObject,
  {
    id: 'rect',
    type: 'shape',
    box: B,
    shape: 'rect',
    fill: white,
    stroke: { width: 2, color: white },
    opacity: 1,
    radius: 4,
    shadow: { dx: 2, dy: 2, blur: 4, color: white },
  } as SlideObject,
  {
    id: 'line',
    type: 'shape',
    box: { ...B, h: 0 },
    shape: 'line',
    stroke: { width: 2, color: white },
    opacity: 1,
    radius: 0,
  } as SlideObject,
  {
    id: 'table',
    type: 'shape',
    box: B,
    shape: 'rect',
    opacity: 1,
    radius: 0,
    table: m9Table(),
  } as SlideObject,
  {
    id: 'clip',
    type: 'image',
    box: B,
    mediaId: 'm1',
    fit: 'contain',
    opacity: 1,
    radius: 0,
    play: { mediaId: 'v1', start: 'auto', loop: false, onEnd: 'hold' },
  } as SlideObject,
  {
    ...newWordArt(
      DEFAULT_THEME,
      'both',
      { cx: 960, cy: 540 },
      { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } },
    ),
    id: 'wordart',
  } as SlideObject,
  { ...newChart('column', { fill: white, ink: white }, 'Inter'), id: 'chart' } as SlideObject,
];
const deck = Presentation.parse({
  id: 'deck',
  title: 'Deck',
  kind: 'slides',
  sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [{ id: 'sl', objects: OBJECTS }] }],
});
function seed<T extends object>(
  store: { getInitialState: () => T; setState: (p: Partial<T>) => void },
  p: Partial<T>,
) {
  Object.assign(store.getInitialState(), p);
  store.setState(p);
}
const ON = toolsOf({
  insert: true,
  wordart: true,
  shapes: true,
  effects: true,
  charts: true,
  options: ALL_OPTIONS_ON,
});
const objs = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects;
const panel = (o: SlideObject) =>
  renderToStaticMarkup(
    createElement(
      EditorToolsContext.Provider,
      { value: ON },
      createElement(ObjectPanel, { o, readOnly: false }),
    ),
  );
const fields = (h: string) => [...h.matchAll(/data-field="([^"]+)"/g)].map((m) => m[1]!);
const VOID = new Set(['input', 'img', 'br', 'hr', 'col', 'source', 'wbr']);
/** Each control of the markup with no `data-field` or `data-action` on it or on an element holding it. */
function homeless(h: string): string[] {
  const out: string[] = [];
  const stack: { tag: string; home: boolean }[] = [];
  for (const m of h.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"]|"[^"]*")*?)(\/?)>/g)) {
    const [, close, tag, attrs, selfClose] = m as unknown as [string, string, string, string, string];
    if (close) {
      const at = stack.map((x) => x.tag).lastIndexOf(tag);
      if (at >= 0) stack.length = at;
      continue;
    }
    const home = /data-(field|action)="/.test(attrs);
    if (/^(input|select|textarea|button)$/.test(tag) && !home && !stack.some((x) => x.home)) {
      const name = /aria-label="([^"]*)"/.exec(attrs)?.[1] ?? /title="([^"]*)"/.exec(attrs)?.[1];
      const next = h.slice(m.index! + m[0].length, m.index! + m[0].length + 80).replace(/<[^>]+>/g, '');
      out.push(`${tag} ${name ?? next.slice(0, 24)}`);
    }
    if (!VOID.has(tag) && !selfClose) stack.push({ tag, home });
  }
  return out;
}

describe('one home per setting (EO-2)', () => {
  beforeAll(() => preloadEditorParts());
  beforeEach(() => {
    openPresentation(deck);
    seed(useEditor, { draft: useEditor.getState().draft!, slideId: 'sl', objectId: undefined });
    seed(useLibrary, {
      data: {
        ...useLibrary.getState().data,
        media: [
          { id: 'm1', name: 'Sunrise.jpg', kind: 'image', hash: 'h1', width: 1600, height: 900 } as never,
        ],
      },
    });
    resetPanelFolds();
  });

  it('no stored path has two controls in the panel', () => {
    for (const o of objs()) {
      for (const g of GROUP_ORDER) setFoldOpen(o.id, g, true);
      // Server rendering reads a store's initial state: seed the open groups there too.
      Object.assign(usePanelFolds.getInitialState(), usePanelFolds.getState());
      const f = fields(panel(o));
      // A home is one place: the same path on neighbouring controls (a − / + pair) is one home.
      const runs = f.filter((x, i) => x !== f[i - 1]);
      const dup = runs.filter((x, i) => runs.indexOf(x) !== i);
      expect(dup, o.id).toEqual([]);
      // Complete: no control outside a home or an action.
      expect(homeless(panel(o)), o.id).toEqual([]);
      // Every group open: more than the quick row is seen.
      expect(f.length, o.id).toBeGreaterThan(o.id === 'table' ? 0 : 2);
    }
  });

  it('a table and a chart get no shape geometry or paint (their own section stands in for the shape’s)', () => {
    for (const id of ['table', 'chart']) {
      const o = objs().find((x) => x.id === id)!;
      for (const g of GROUP_ORDER) setFoldOpen(o.id, g, true);
      Object.assign(usePanelFolds.getInitialState(), usePanelFolds.getState());
      const f = fields(panel(o));
      expect(f, id).toContain(id);
      for (const shapeOnly of ['geom', 'shape', 'fill', 'stroke', 'dash', 'radius'])
        expect(f, `${id} ${shapeOnly}`).not.toContain(shapeOnly);
    }
  });

  it('the text box’s Line spacing is in Content, open by default', () => {
    const h = panel(objs()[0]!);
    const content = h.slice(h.indexOf('data-fold-group="content"'), h.indexOf('data-fold-group="look"'));
    expect(content).toContain('data-field="style.lineHeight"');
    expect(fields(h)).toContain('box.rotation');
    expect(fields(h)).toContain('opacity');
    // The 0.15.0 fine-tune (with the shadow's dx/dy fields) is not in the panel.
    expect(h).not.toContain('Shadow Fine-Tuning');
    expect(h).not.toContain('Fine-tune &amp; Insets');
  });
});
