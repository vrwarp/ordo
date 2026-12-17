/**
 * Characterisation pins for track I (design-editor-tools §4.8): with `INSERT_SURFACE_ON` off the editor's insert
 * markup is 0.14.0's: the desktop insert island (`+ Text`, `+ Image`, `+ Video`, the three-item Shapes menu, the
 * table picker, Background), the coarse toolbar's flat `Add` menu, and the Command Palette's list. The digests
 * were recorded on the tree before track I (0fc9db4); these tests pass there by design (characterisation, not
 * red-first). (Server-rendered with `createElement`, as the panel tests are.)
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
/** The coarse toolbar: from its opening tag to its Arrange menu. */
function touchAddOf(markup: string): string {
  const at = markup.indexOf('<div class="toolbar ed-toolbar-touch">');
  if (at < 0) return '';
  const end = markup.indexOf('Arrange', at);
  return markup.slice(at, end);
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

const ISLAND_0140 = '910db538ea183ab6';
const TOUCH_ADD_0140 = 'a142c3d3bcb7fa31';
const PALETTE_0140 = '0d0be05e1672e198';

describe('track I off: the 0.14.0 insert markup (characterisation)', () => {
  it('the desktop island is 0.14.0 markup', async () => {
    const island = islandOf(await editorMarkup());
    expect(island).toContain('+ Text');
    expect(island).toContain('>Shapes');
    expect(island).toContain('+ Table');
    expect(digest(island)).toBe(ISLAND_0140);
  });

  it("the coarse toolbar's Add menu is 0.14.0 markup", async () => {
    coarse(true);
    const bar = touchAddOf(await editorMarkup());
    expect(bar).toContain('Add');
    expect(digest(bar)).toBe(TOUCH_ADD_0140);
  });

  it("the Command Palette's list is 0.14.0 markup", async () => {
    const { CommandPalette } = await import('../src/components/CommandPalette.tsx');
    const out = html(createElement(CommandPalette, { role: 'edit', profile: 'edit', onClose: () => {} }));
    expect(out).not.toContain('Insert');
    expect(digest(out)).toBe(PALETTE_0140);
  });
});
