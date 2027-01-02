/**
 * Characterisation pins for track I (design-editor-tools §4.8): with `INSERT_SURFACE_ON` off the editor's insert
 * controls are 0.14.0's: the desktop insert island (`+ Text`, `+ Picture`, `+ Video`, the Shapes menu, the table picker,
 * Background; menus, never the Insert panel), the coarse toolbar's flat `Add` menu, and the Command Palette's
 * list. (Server-rendered with `createElement`, as the panel tests are.)
 */
import { createHash } from 'node:crypto';
import { Presentation, Slide as SlideSchema } from '@ordo/domain';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { useEditor } from '../src/views/editor/editorStore.ts';

const deck = Presentation.parse({
  id: 'deck',
  title: 'Announcements',
  kind: 'slides',
  sections: [
    { id: 'sec', label: 'Main', short: 'M', slides: [SlideSchema.parse({ id: 's1', objects: [] })] },
  ],
  arrangements: [{ id: 'arr', name: 'Default', sectionIds: ['sec'] }],
});

function seed(p: Partial<ReturnType<typeof useEditor.getState>>) {
  Object.assign(useEditor.getInitialState(), p);
  useEditor.setState(p);
}
const html = (el: ReactElement) => renderToStaticMarkup(el);
const digest = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);

/** The desktop island: from its opening tag to the spacer after it. */
function islandOf(markup: string): string {
  const at = markup.indexOf('<div class="ed-insert-island"');
  if (at < 0) return '';
  const end = markup.indexOf('<span class="spacer">', at);
  return markup.slice(at, end);
}
/** The coarse toolbar, from its opening tag to its end. */
function touchBarOf(markup: string): string {
  const at = markup.indexOf('<div class="toolbar ed-toolbar-touch">');
  return at < 0 ? '' : markup.slice(at, markup.indexOf('</div>', markup.indexOf('Find…', at)));
}
/** Every button of `markup`, in order: its name, and what it opens when it opens something. */
function buttonsOf(markup: string): string[] {
  return [...markup.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(([, attrs, inner]) => {
    const name = /aria-label="([^"]*)"/.exec(attrs!)?.[1] ?? inner!.replace(/<[^>]*>/g, '').trim();
    const opens = /aria-haspopup="([^"]*)"/.exec(attrs!)?.[1];
    return opens ? `${name} (${opens})` : name;
  });
}

const realMatchMedia = globalThis.matchMedia;
function coarse(on: boolean) {
  (globalThis as { matchMedia?: unknown }).matchMedia = on
    ? (q: string) => ({
        matches: q === '(pointer: coarse)',
        addEventListener() {},
        removeEventListener() {},
      })
    : realMatchMedia;
}

afterEach(() => {
  coarse(false);
  seed({ id: undefined, draft: undefined, base: undefined, slideId: undefined, objectId: undefined });
});

/** Track I off, injected: the pins hold whatever the build's switch (editorTools.ts) says. */
async function editorMarkup(props: Record<string, unknown> = { tools: { insert: false } }): Promise<string> {
  seed({ id: deck.id, draft: deck, base: deck, slideId: 's1', objectId: undefined, objectIds: [] });
  const { EditorView } = await import('../src/views/editor/EditorView.tsx');
  return html(createElement(EditorView, { id: deck.id, ...props } as never));
}

/** As it was in 0.14.0, but that a playlist is a plan since 0.54.0. */
const PALETTE_0140 = '7f721ad011deb91c';

describe('track I off: the 0.14.0 insert controls (characterisation)', () => {
  it('the desktop island is the flat one', async () => {
    expect(buttonsOf(islandOf(await editorMarkup()))).toEqual([
      '+ Text',
      '+ Image',
      '+ Video',
      'Shapes (menu)',
      'Table (dialog)',
      'Background',
    ]);
  });

  it("the coarse toolbar's Add is a menu", async () => {
    coarse(true);
    expect(buttonsOf(touchBarOf(await editorMarkup()))).toEqual([
      'Speaker notes',
      'Slide canvas',
      'Saved',
      'Undo',
      'Redo',
      'Add (menu)',
      'Edit (menu)',
      'Find…',
      'Version 1, version history',
    ]);
  });

  it("the Command Palette's list is 0.14.0 markup", async () => {
    const { CommandPalette } = await import('../src/components/CommandPalette.tsx');
    const out = html(createElement(CommandPalette, { role: 'edit', profile: 'edit', onClose: () => {} }));
    expect(out).not.toContain('Insert');
    expect(digest(out)).toBe(PALETTE_0140);
  });
});
