/**
 * 0.16.0 ships `OPTIONS_PANEL_ON` and `THEME_RESET_ON` on (owner 2026-12-21, after the six Look cuts). The Object
 * panel as the build gives it (no injected switch): the options panel, its Look folded for effects made here, and
 * Reset to theme on a themed lyric box's groups. With every ed1 option off, injected, it is 0.15.0's section list
 * (pinned byte for byte by test/ObjectPanel.test.ts's digests) with no Reset in it.
 */
import { DEFAULT_LYRIC_STYLE, DEFAULT_THEME, Presentation, type SlideObject } from '@ordo/domain';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALL_OPTIONS_OFF } from '../src/views/editor/editorOptions.ts';
import { openPresentation, selectObjects, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { resetPanelFolds } from '../src/views/editor/panelFolds.ts';

const B = { x: 120, y: 700, w: 1680, h: 300, rotation: 0 };
const lyric = {
  id: 'l',
  type: 'text',
  box: B,
  text: 'First line of the verse',
  style: { ...DEFAULT_LYRIC_STYLE, shadow: { dx: 9, dy: 9, blur: 1, color: { r: 255, g: 0, b: 0, a: 1 } } },
  opacity: 1,
};
const song = Presentation.parse({
  id: 'song',
  title: 'Hymn',
  kind: 'song',
  themeId: DEFAULT_THEME.id,
  sections: [
    {
      id: 'v1',
      label: 'Verse 1',
      short: 'V1',
      slides: [{ id: 's1', lyricObjectId: 'l', overrides: ['style.shadow'], objects: [lyric] }],
    },
  ],
});

function seed(p: Partial<ReturnType<typeof useEditor.getState>>) {
  Object.assign(useEditor.getInitialState(), p);
  useEditor.setState(p);
}
const o = () => useEditor.getState().draft!.sections[0]!.slides[0]!.objects[0] as SlideObject;
const html = (el: ReactElement) => renderToStaticMarkup(el);
const built = () => html(createElement(ObjectPanel, { o: o(), readOnly: false }));
const off = () =>
  html(
    createElement(
      EditorToolsContext.Provider,
      { value: toolsOf({ options: ALL_OPTIONS_OFF }) },
      createElement(ObjectPanel, { o: o(), readOnly: false }),
    ),
  );

describe('the build’s Object panel (OPTIONS_PANEL_ON, THEME_RESET_ON on)', () => {
  beforeAll(() => preloadEditorParts());
  beforeEach(() => {
    openPresentation(song);
    seed({ draft: useEditor.getState().draft!, slideId: 's1', objectId: 'l' });
    resetPanelFolds();
  });

  it('is the options panel: groups, Look folded (a shadow made here), Reset to theme where an override is', () => {
    const h = built();
    expect(h).toContain('data-options-panel');
    expect(h).toMatch(/data-fold-group="content"[^>]*>\s*<button[^>]*aria-expanded="true"/);
    expect(h).toMatch(/data-fold-group="look"[^>]*>\s*<button[^>]*aria-expanded="false"/);
    expect(h).toContain('data-theme-reset="look"');
    expect(h).not.toContain('data-theme-reset="arrange"');
  });

  it('every option off, injected: 0.15.0’s panel, no groups, no Reset to theme', () => {
    const h = off();
    expect(h).not.toContain('data-options-panel');
    expect(h).not.toContain('data-fold-group');
    expect(h).not.toContain('data-theme-reset');
  });
});

describe('the build’s multi-selection panel (MULTI_SELECT_ONE_ON on, follow-up 0.17.0 item 3)', () => {
  const two = Presentation.parse({
    id: 'deck',
    title: 'Deck',
    kind: 'slides',
    sections: [
      {
        id: 'sec',
        label: 'M',
        short: 'M',
        slides: [
          {
            id: 's1',
            objects: ['p', 'q'].map((id, i) => ({
              id,
              type: 'shape',
              shape: 'rect',
              box: { x: i * 300, y: 0, w: 100, h: 100, rotation: 0 },
              opacity: 1,
              radius: 0,
            })),
          },
        ],
      },
    ],
  });
  beforeEach(() => {
    openPresentation(two);
    seed({ draft: useEditor.getState().draft!, slideId: 's1', objectId: 'p', objectIds: ['p'] });
    selectObjects(['p', 'q'], 'p');
    seed({ objectId: 'p', objectIds: ['p', 'q'] });
  });

  it('the build (no switch injected): Select one under the heading; injected off, none', () => {
    const h = built();
    expect(h).toContain('data-multi-panel');
    expect(h).toMatch(/<b>2 objects<\/b><label class="field"><span>Select one<\/span>/);
    const offOne = html(
      createElement(
        EditorToolsContext.Provider,
        { value: toolsOf({ options: { multiSelectOne: false } }) },
        createElement(ObjectPanel, { o: o(), readOnly: false }),
      ),
    );
    expect(offOne).toContain('data-multi-panel');
    expect(offOne).not.toContain('Select one');
  });
});
