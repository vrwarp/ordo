/**
 * ed1 EO-4 (`THEME_RESET_ON`): Reset to theme per panel group on a themed lyric box. `resetPathsToTheme` removes only
 * the group's paths from `Slide.overrides` and re-applies the theme: the Look reset keeps a font-size override and
 * its value; the Arrange reset restores the theme's box and drops 'box' only; idempotent; with WORDART_EDIT_ON off
 * the theme's owned fields are 0.14.0's. Decision for the draft (R3-Q2): Look covers `LOOK_FIELDS` including colour,
 * and Content covers colour too. Red first.
 */
import { DEFAULT_THEME, Slide as SlideSchema, type Slide, type TextObject } from '@ordo/domain';
import { describe, expect, it } from 'vitest';
import { resetPathsToTheme, THEME_GROUP_PATHS } from '../src/views/editor/ops.ts';

const big = 120;
const slide = (): Slide =>
  SlideSchema.parse({
    id: 's1',
    lyricObjectId: 'l',
    overrides: ['style.fontSizePx', 'style.shadow', 'style.color', 'box'],
    objects: [
      {
        id: 'l',
        type: 'text',
        box: { x: 5, y: 5, w: 500, h: 200, rotation: 0 },
        text: 'Amazing grace',
        style: {
          ...DEFAULT_THEME.text,
          fontSizePx: big,
          color: { r: 250, g: 200, b: 0, a: 1 },
          shadow: { dx: 9, dy: 9, blur: 1, color: { r: 0, g: 0, b: 0, a: 1 } },
        },
        opacity: 1,
      },
    ],
  });
const lyric = (s: Slide) => s.objects[0] as TextObject;

describe('Reset to theme per group (EO-4)', () => {
  it('Look: the size override and its value stay; shadow and colour are the theme’s', () => {
    const s = resetPathsToTheme(slide(), DEFAULT_THEME, THEME_GROUP_PATHS.look);
    expect(s.overrides).toEqual(['style.fontSizePx', 'box']);
    expect(lyric(s).style.fontSizePx).toBe(big);
    expect(lyric(s).style.shadow).toEqual(DEFAULT_THEME.text.shadow);
    expect(lyric(s).style.color).toEqual(DEFAULT_THEME.text.color);
  });
  it('Arrange: the theme’s box back, only box dropped', () => {
    const s = resetPathsToTheme(slide(), DEFAULT_THEME, THEME_GROUP_PATHS.arrange);
    expect(s.overrides).toEqual(['style.fontSizePx', 'style.shadow', 'style.color']);
    expect(lyric(s).box).toEqual(DEFAULT_THEME.lyricBox);
    expect(lyric(s).style.fontSizePx).toBe(big);
  });
  it('Look’s paths are the Text look’s fields', async () => {
    const { LOOK_FIELDS } = await import('../src/views/editor/textLooks.ts');
    expect([...THEME_GROUP_PATHS.look].sort()).toEqual(LOOK_FIELDS.map((f) => `style.${f}`).sort());
  });
  it('is idempotent', () => {
    const once = resetPathsToTheme(slide(), DEFAULT_THEME, THEME_GROUP_PATHS.look);
    expect(resetPathsToTheme(once, DEFAULT_THEME, THEME_GROUP_PATHS.look)).toEqual(once);
  });
  it('all groups together equal the slide reset; no override list left empty', async () => {
    const { resetSlideToTheme } = await import('../src/views/editor/ops.ts');
    const all = Object.values(THEME_GROUP_PATHS).flat();
    const s = resetPathsToTheme(slide(), DEFAULT_THEME, all);
    expect(s).toEqual(resetSlideToTheme(slide(), DEFAULT_THEME));
    expect('overrides' in s && s.overrides !== undefined).toBe(false);
  });
  it('with W off (injected) the owned fields are 0.14.0’s (paint and glow left alone)', () => {
    const glow = { radius: 9, color: { r: 0, g: 0, b: 0, a: 1 } };
    const s0 = slide();
    (s0.objects[0] as TextObject).style.glow = glow;
    const s = resetPathsToTheme(s0, DEFAULT_THEME, THEME_GROUP_PATHS.look, { wordart: false });
    expect(lyric(s).style.glow).toEqual(glow);
  });
});

describe('the Reset to theme button (EO-4 UI)', () => {
  it('a themed lyric box shows Reset on the groups holding an override only; off, none', async () => {
    const { Presentation } = await import('@ordo/domain');
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { openPresentation, useEditor } = await import('../src/views/editor/editorStore.ts');
    const { EditorToolsContext, toolsOf } = await import('../src/views/editor/editorTools.ts');
    const { ObjectPanel } = await import('../src/views/editor/ObjectPanel.tsx');
    const s = slide();
    openPresentation(
      Presentation.parse({
        id: 'song',
        title: 'Song',
        kind: 'song',
        themeId: DEFAULT_THEME.id,
        sections: [{ id: 'v1', label: 'Verse 1', short: 'V1', slides: [s] }],
      }),
    );
    const st = useEditor.getState();
    Object.assign(useEditor.getInitialState(), { draft: st.draft, slideId: 's1', objectId: 'l' });
    useEditor.setState({ slideId: 's1', objectId: 'l' });
    const o = st.draft!.sections[0]!.slides[0]!.objects[0]!;
    const render = (themeReset: boolean) =>
      renderToStaticMarkup(
        createElement(
          EditorToolsContext.Provider,
          { value: toolsOf({ options: { panel: true, themeReset } }) },
          createElement(ObjectPanel, { o, readOnly: false }),
        ),
      );
    const on = render(true);
    expect(on).toContain('data-theme-reset="content"');
    expect(on).toContain('data-theme-reset="look"');
    expect(on).toContain('data-theme-reset="arrange"');
    expect(on).not.toContain('data-theme-reset="advanced"');
    expect(render(false)).not.toContain('data-theme-reset');
  });
});
