/**
 * Track W's surfaces (design-editor-tools §3.1, §4.8), server-rendered with `createElement` and the switches
 * injected (a test never edits one): with WORDART_EDIT_ON off the editor is 0.14.0's for this track (the four
 * contrast cards, no WordArt entry, no Bend action); on, the island and the Insert panel list WordArt after Table,
 * its gallery holds the eight looks in the gallery order with visible labels, the Object panel's contrast cards
 * become the Text look section (Style, Fill, Glow, Bend, Options), each look's tile is active after its insert,
 * Bend is disabled with its reason on the lyric box and hidden when WORDART_ON (the drawing) is off, and the text
 * bar carries `Bend ▾`. No operator file imports the warp painter or its tables statically. Red first.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_THEME, Presentation, Slide as SlideSchema, type SlideObject } from '@ordo/domain';
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  BEND_LYRIC_NOTE,
  bendName,
  COMMON_BENDS,
  FOLLOW_PATH,
  previewWord,
  WARP_GROUP,
} from '../src/views/editor/bends.ts';
import { openPresentation, selectObject, useEditor } from '../src/views/editor/editorStore.ts';
import { EditorToolsContext, toolsOf } from '../src/views/editor/editorTools.ts';
import { FloatingContextBar } from '../src/views/editor/FloatingContextBar.tsx';
import { InsertPanel } from '../src/views/editor/InsertPanel.tsx';
import { insertEntries } from '../src/views/editor/insertKinds.ts';
import { ObjectPanel } from '../src/views/editor/ObjectPanel.tsx';
import { newWordArt } from '../src/views/editor/ops/insert.ts';
import { AllBends, TextLookSection, WordArtGallery } from '../src/views/editor/TextLook.tsx';
import { TextStyleEditor } from '../src/components/TextStyleEditor.tsx';
import { applyLook, INSERT_LOOK_ORDER, TEXT_LOOKS } from '../src/views/editor/textLooks.ts';
import { preloadEditorParts } from '../src/views/editor/editorParts.tsx';
import { ALL_OPTIONS_OFF } from '../src/views/editor/editorOptions.ts';

// ed1: the 0.15.0 panel these pins were written for (the build ships OPTIONS_PANEL_ON on).
const ON = toolsOf({ insert: true, wordart: true, options: ALL_OPTIONS_OFF });
const OFF = toolsOf({ insert: true, wordart: false, options: ALL_OPTIONS_OFF });
const white = { r: 255, g: 255, b: 255, a: 1 };
const box = { x: 100, y: 100, w: 800, h: 200, rotation: 0 };
const dark = { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } } as const;
const text = (id: string, over: object = {}): SlideObject =>
  ({
    id,
    type: 'text',
    box,
    text: 'Amazing grace',
    style: { fontFamily: 'Inter', fontSizePx: 72, color: white },
    opacity: 1,
    ...over,
  }) as SlideObject;

function deckOf(objects: SlideObject[], kind: 'slides' | 'song' = 'slides', themeId?: string) {
  return Presentation.parse({
    id: 'wdeck',
    title: 'Deck',
    kind,
    ...(themeId ? { themeId } : {}),
    sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects })] }],
    arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
  });
}
function seed(p: Partial<ReturnType<typeof useEditor.getState>>) {
  Object.assign(useEditor.getInitialState(), p);
  useEditor.setState(p);
}
function open(objects: SlideObject[], kind: 'slides' | 'song' = 'slides', themeId?: string) {
  const d = deckOf(objects, kind, themeId);
  seed({
    id: d.id,
    draft: d,
    base: d,
    slideId: 's1',
    objectId: objects[0]?.id,
    objectIds: objects.map((o) => o.id),
  });
  return d;
}
const html = (el: ReactElement) => renderToStaticMarkup(el);
const withTools = (tools: typeof ON, el: ReactElement) =>
  createElement(EditorToolsContext.Provider, { value: tools }, el);
const panel = (tools: typeof ON, o: SlideObject) =>
  html(withTools(tools, createElement(ObjectPanel, { o, readOnly: false })));

afterEach(() => {
  seed({
    id: undefined,
    draft: undefined,
    base: undefined,
    slideId: undefined,
    objectId: undefined,
    objectIds: [],
  });
});
void openPresentation;
void selectObject;

// The editor-tools galleries, sections and bar actions load on first use (editorParts.tsx, deepen 2 BND); a server
// render shows a part once its module has loaded, as the editor does a moment after the first render.
beforeAll(() => preloadEditorParts());

describe('WORDART_EDIT_ON off: the 0.14.0 editor for this track', () => {
  it('the panel shows the four contrast cards and no Text look; the registry has no WordArt', () => {
    const o = text('t');
    open([o]);
    const m = panel(OFF, o);
    expect(m.match(/contrast-card-btn/g)?.length).toBe(4);
    expect(m).not.toContain('Text look');
    expect(insertEntries(OFF).map((k) => k.id)).not.toContain('wordart');
    const p = html(
      createElement(InsertPanel, {
        tools: OFF,
        onAction: () => {},
        onInsert: () => {},
        theme: DEFAULT_THEME,
      }),
    );
    expect(p).not.toContain('WordArt');
  });
  it('the text bar has no Bend action', () => {
    const o = text('t');
    open([o]);
    const m = html(
      withTools(
        OFF,
        createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
      ),
    );
    expect(m).not.toContain('Bend');
  });
  it('a look inserted with W on activates the matching 0.14.0 card when W is off (first four looks)', () => {
    const cards = {
      clean: 'Clean Text',
      shadow: 'Soft Shadow',
      outline: 'Outline (Church)',
      both: 'Outline + Shadow',
    };
    for (const [id, label] of Object.entries(cards)) {
      const o = newWordArt(DEFAULT_THEME, id, { cx: 960, cy: 540 }, dark);
      open([o]);
      const m = panel(OFF, o);
      const active = [...m.matchAll(/contrast-card-btn active"[^>]*>(?:<span[^>]*>)([^<]+)</g)].map(
        (x) => x[1],
      );
      expect(active, id).toEqual([label]);
    }
  });
});

function* elements(n: ReactNode): Generator<ReactElement<Record<string, unknown>>> {
  if (Array.isArray(n)) for (const c of n) yield* elements(c);
  else if (isValidElement(n)) {
    const el = n as ReactElement<Record<string, unknown>>;
    yield el;
    yield* elements(el.props.children as ReactNode);
  }
}

describe('the 0.14.0 cards and the first four looks are one value set', () => {
  it('each card writes exactly what its look writes (outline and shadow)', () => {
    const base = DEFAULT_THEME.text;
    const got: unknown[] = [];
    const tree = TextStyleEditor({ value: base, mode: 'fineTune', onChange: (st) => got.push(st) });
    const cards = [...elements(tree)].filter(
      (e) => e.type === 'button' && String(e.props.className ?? '').includes('contrast-card-btn'),
    );
    for (const c of cards) (c.props.onClick as () => void)();
    const pick = (st: unknown) => {
      const x = st as { outline?: unknown; shadow?: unknown };
      return { outline: x.outline ?? null, shadow: x.shadow ?? null };
    };
    expect(got.map(pick)).toEqual(
      ['clean', 'shadow', 'outline', 'both'].map((id) => pick(applyLook(base, id))),
    );
  });
});

describe('WORDART_EDIT_ON on', () => {
  it('lists WordArt after Table in every surface', () => {
    const ids = insertEntries(ON).map((k) => k.id);
    expect(ids.indexOf('wordart')).toBe(ids.indexOf('table') + 1);
    const p = html(
      createElement(InsertPanel, { tools: ON, onAction: () => {}, onInsert: () => {}, theme: DEFAULT_THEME }),
    );
    expect(p).toContain('WordArt');
  });

  it('the WordArt gallery: eight look tiles, the default first, labels always visible, real text samples', () => {
    open([]);
    const m = html(
      withTools(ON, createElement(WordArtGallery, { theme: DEFAULT_THEME, tools: ON, onInsert: () => {} })),
    );
    const ids = [...m.matchAll(/data-look="([a-z]+)"/g)].map((x) => x[1]);
    expect(ids).toEqual([...INSERT_LOOK_ORDER]);
    for (const l of TEXT_LOOKS) expect(m).toContain(`>${l.label.replace('+', '+')}<`);
    expect(m).toContain('class="look-sample"');
    expect(m).not.toContain('<canvas');
  });

  it('the panel: Text look replaces the cards, rows Style, Fill, Glow, Bend, Options in that order', () => {
    const o = text('t');
    open([o]);
    const m = panel(ON, o);
    expect(m).not.toContain('contrast-card-btn');
    expect(m).toContain('Text look');
    const rows = [
      'data-look-row="style"',
      'data-look-row="fill"',
      'data-look-row="glow"',
      'data-look-row="bend"',
      'Options',
    ];
    const at = rows.map((r) => m.indexOf(r));
    expect(at.every((x) => x > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    // Glow sizes and the six common bends with None first.
    expect(m).toMatch(/Small[\s\S]*Medium[\s\S]*Large/);
    const bendTiles = m.slice(m.indexOf('data-look-row="bend"'));
    for (const p of COMMON_BENDS) expect(bendTiles).toContain(`>${bendName(p)}<`);
    expect(bendTiles).toContain('All bends…');
  });

  it('each look inserted has its Style tile active (and only it)', () => {
    for (const look of TEXT_LOOKS) {
      const o = newWordArt(DEFAULT_THEME, look.id, { cx: 960, cy: 540 }, dark);
      open([o]);
      const m = panel(ON, o);
      const pressed = [...m.matchAll(/data-look="([a-z]+)"[^>]*aria-pressed="true"/g)].map((x) => x[1]);
      expect(pressed, look.id).toEqual([look.id]);
    }
  });

  it('a bent object shows its adjust sliders by label, with Reset; heavy bends warn about titles', () => {
    const o = text('t', { warp: { preset: 'textArchUp' } });
    open([o]);
    const m = panel(ON, o);
    expect(m).toContain('Angle');
    expect(m).toContain('Reset');
    expect(m).toContain('Bent text is harder to read: use it for titles.');
    const w = text('w', { warp: { preset: 'textWave1' } });
    open([w]);
    const mw = panel(ON, w);
    expect(mw).toContain('Bend amount');
    expect(mw).toContain('Spread');
    expect(mw).not.toContain('harder to read: use it for titles');
  });

  it('the lyric box: Bend is disabled with its reason', () => {
    const o = text('t');
    open([o], 'song', 'theme-default');
    const m = panel(ON, o).replace(/&#x27;/g, "'");
    expect(m).toContain("Bends aren't shown on stage or lower thirds, so they're off for the lyrics box.");
    const bend = m.slice(
      m.indexOf('data-look-row="bend"'),
      m.indexOf('Options', m.indexOf('data-look-row="bend"')),
    );
    expect(bend).toMatch(/<button[^>]*disabled/);
    expect(bend).not.toMatch(/<button(?![^>]*disabled)[^>]*data-tile=/);
  });

  it('with WORDART_ON (the drawing) off, Bend is not offered at all', () => {
    const o = text('t');
    open([o]);
    const ctx = {
      o,
      readOnly: false,
      liveLocked: false,
      locked: false,
      slideId: 's1',
      slide: undefined,
      draft: useEditor.getState().draft!,
      isLyric: false,
      themed: false,
      marks: new Set<string>(),
      set: () => {},
    };
    expect(html(withTools(ON, createElement(TextLookSection, { ...ctx, drawn: true })))).toContain(
      'data-look-row="bend"',
    );
    expect(html(withTools(ON, createElement(TextLookSection, { ...ctx, drawn: false })))).not.toContain(
      'data-look-row="bend"',
    );
  });

  it('the contrast hint shows for hard-to-read text with a one-tap fix, never for readable text', () => {
    const grey = { r: 60, g: 60, b: 60, a: 1 };
    const o = text('t', { style: { fontFamily: 'Inter', fontSizePx: 72, color: grey } });
    open([o]);
    const m = panel(ON, o);
    expect(m).toContain('Hard to read here: add an outline or box.');
    expect(m).toContain('data-contrast-fix');
    const ok = text('u');
    open([ok]);
    expect(panel(ON, ok)).not.toContain('Hard to read here');
  });

  it('All bends: Follow path then Warp, 40 tiles, each named, a Back button', () => {
    const o = text('t');
    open([o]);
    const m = html(
      withTools(
        ON,
        createElement(AllBends, { o: o as never, disabled: false, onPick: () => {}, onBack: () => {} }),
      ),
    );
    expect(m).toContain('Back');
    expect(m.indexOf('Follow path')).toBeLessThan(m.indexOf('Warp'));
    const tiles = [...m.matchAll(/data-bend="([A-Za-z0-9]+)"/g)].map((x) => x[1]);
    expect(tiles).toEqual([...FOLLOW_PATH, ...WARP_GROUP]);
    expect(tiles.length).toBe(40);
    expect(previewWord('Amazing grace')).toBe('Amazing');
    expect(previewWord('Hallelujahhh')).toBe('Abc');
    expect(previewWord('')).toBe('Abc');
  });

  it('the lyric box: the bar’s disabled Bend says why in visible text, not only in a tooltip (ux-9)', () => {
    const o = text('t');
    open([o], 'song', 'theme-default');
    const m = html(
      withTools(
        ON,
        createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
      ),
    ).replace(/&#x27;/g, "'");
    expect(m).toMatch(
      /<button[^>]*data-bar-action="bend"[^>]*disabled|<button[^>]*disabled[^>]*data-bar-action="bend"/,
    );
    // The words between the tags (what a person reads), without any attribute (a title is a hover tooltip only).
    const visible = m.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
    expect(visible).toContain(BEND_LYRIC_NOTE);
    expect(m).toMatch(/data-bend-reason=""[^>]*>[^<]*Off for the lyrics box/);
    // A plain text box has no such note.
    const t2 = text('t2');
    open([t2]);
    const plain = html(
      withTools(
        ON,
        createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
      ),
    );
    expect(plain).not.toContain('data-bend-reason');
  });

  it('the text bar carries Bend ▾', () => {
    const o = text('t');
    open([o]);
    const m = html(
      withTools(
        ON,
        createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
      ),
    );
    expect(m).toMatch(/data-bar-action="bend"[^>]*>Bend/);
  });
});

describe('no static import of the warp painter or its tables (track W, §4.6)', () => {
  it('no operator source imports text/warp.ts, warp-core, textwarp or textwarps.gen', () => {
    const root = new URL('../src/', import.meta.url).pathname;
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    walk(root);
    const bad = files.filter((f) =>
      /from '[^']*(text\/warp\.ts|warp-core|geom\/textwarp|textwarps\.gen)[^']*'/.test(
        readFileSync(f, 'utf8'),
      ),
    );
    expect(bad).toEqual([]);
  });
});

describe('ed1 EO-8 (TEXT_EFFECTS_MENU_ON): one Effects menu on the text bar; WordArt found as Text', () => {
  const FX = toolsOf({ insert: true, wordart: true, options: { textEffectsMenu: true } });
  const barFor = (tools: typeof ON) => {
    open([text('t')]);
    return html(
      withTools(
        tools,
        createElement(FloatingContextBar, { readOnly: false, drawerOpen: false, onToggleDrawer: () => {} }),
      ),
    );
  };
  it('on: exactly one Effects action, no Bend and no contrast menu', () => {
    const m = barFor(FX);
    expect([...m.matchAll(/data-bar-action="effects"/g)]).toHaveLength(1);
    expect(m).not.toContain('data-bar-action="bend"');
    expect(m).not.toContain('Clean text (no shadow)');
    expect(m).not.toMatch(/>(Clean|Shadow|Outline|Heavy)<\/button>/);
  });
  it('off: Bend ▾ and the contrast menu as 0.15.0', () => {
    const m = barFor(ON);
    expect(m).toContain('data-bar-action="bend"');
    expect(m).not.toContain('data-bar-action="effects"');
  });
  it('Insert: no WordArt entry; Text found by "wordart" means effects', async () => {
    const { insertEntries, INSERT_KINDS, paletteKeywords, wantsTextEffects } = await import(
      '../src/views/editor/insertKinds.ts'
    );
    expect(insertEntries(FX).map((k) => k.id)).not.toContain('wordart');
    expect(insertEntries(ON).map((k) => k.id)).toContain('wordart');
    const t = INSERT_KINDS.find((k) => k.id === 'text')!;
    expect(paletteKeywords(t, FX)).toContain('wordart');
    expect(paletteKeywords(t, ON)).not.toContain('wordart');
    expect(paletteKeywords(t)).toBe(paletteKeywords(t, ON));
    expect(wantsTextEffects('WordArt', FX)).toBe(true);
    expect(wantsTextEffects('word art', FX)).toBe(true);
    expect(wantsTextEffects('text', FX)).toBe(false);
    expect(wantsTextEffects('', FX)).toBe(false);
    expect(wantsTextEffects('wordart', ON)).toBe(false);
  });
});
