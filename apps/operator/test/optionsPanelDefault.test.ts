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
import { openPresentation, useEditor } from '../src/views/editor/editorStore.ts';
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
