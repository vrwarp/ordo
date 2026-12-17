/**
 * Deepen round 1 (I, design-editor-tools §2.1, P8 "one word, one place"): the desktop island, the coarse Insert
 * panel and the Ctrl/Cmd+K Insert group name every entry with the same word, in the same order. The island shows
 * `+ Text` for an action and `Shape ▾` for a gallery; the panel's tile is the same word; the palette says
 * "Insert: <the word>", with an ellipsis when something opens first (a gallery, a file picker). The draft's
 * palette said "Insert: Line or arrow…" and "Insert: Progress bar…" beside the island's Line/Arrow and Progress.
 * The rendered island and panel (server markup, every switch on) list them in the registry's order. Red first.
 */
import { DEFAULT_THEME } from '@ordo/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { toolsOf } from '../src/views/editor/editorTools.ts';
import { InsertIsland } from '../src/views/editor/InsertIsland.tsx';
import { InsertPanel } from '../src/views/editor/InsertPanel.tsx';
import { insertEntries, paletteEntries, panelEntries } from '../src/views/editor/insertKinds.ts';

const ON = toolsOf({ insert: true, wordart: true, shapes: true, effects: true });
const word = (label: string) => label.replace(/^\+ /, '');
const noop = () => {};

describe('one name per entry on every surface', () => {
  it('island label, panel tile and palette title say the same word', () => {
    for (const k of insertEntries(ON)) {
      expect(word(k.label)).toBe(k.tile);
      expect(k.label).toBe(k.act === 'action' ? `+ ${k.tile}` : k.tile);
      expect(k.paletteTitle).toBe(`Insert: ${k.tile}${k.id === 'text' ? '' : '…'}`);
    }
  });
  it('the palette and the panel list the island order', () => {
    const ids = insertEntries(ON).map((k) => k.id);
    expect(paletteEntries(ON).map((k) => k.id)).toEqual(ids);
    expect(panelEntries(ON).map((k) => k.id)).toEqual(ids);
  });
  it('the rendered island and panel show the same words in the same order', () => {
    const island = renderToStaticMarkup(
      createElement(InsertIsland, {
        tools: ON,
        theme: DEFAULT_THEME,
        blocked: undefined,
        initialFold: { shown: 99, more: false },
        onAction: noop,
        onInsert: noop,
        onBackground: noop,
      }),
    );
    const islandWords = [...island.matchAll(/data-insert-kind="([a-z]+)"[^>]*>([^<]+)</g)].map((m) => [
      m[1],
      word(m[2]!),
    ]);
    const panel = renderToStaticMarkup(
      createElement(InsertPanel, { tools: ON, theme: DEFAULT_THEME, onAction: noop, onInsert: noop }),
    );
    const panelWords = [...panel.matchAll(/data-insert-tile="([a-z]+)".*?<span>([^<]+)<\/span>/g)].map(
      (m) => [m[1], m[2]],
    );
    const want = paletteEntries(ON).map((k) => [
      k.id,
      k.paletteTitle.replace(/^Insert: /, '').replace(/…$/, ''),
    ]);
    expect(islandWords).toEqual(want);
    expect(panelWords).toEqual(want);
  });
});
