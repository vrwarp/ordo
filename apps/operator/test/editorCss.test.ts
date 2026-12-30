/**
 * ed1 EP-3: the editor tools' CSS lives in views/editor/editorTools.css, and main.tsx loads it right after styles.css
 * (the 0.15.0 cascade order: it was styles.css's last part). The switch that could load it with the editor chunk
 * instead (`EDITOR_CSS_LAZY_ON`) was removed in 0.16.0 (no measured gain). The move itself, and the one tie found (the
 * bend note's size against pro-ui.css's fine-pointer `.small`) made order-free.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stylesCss } from './stylesCss.test-util.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('the editor tools CSS (EP-3)', () => {
  it('main.tsx loads it right after styles.css, once (the editor view does not load it again)', () => {
    const main = read('../src/main.tsx');
    const i = main.indexOf("import './styles.css';");
    const j = main.indexOf("import './views/editor/editorTools.css';");
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    expect(main.slice(i, j)).not.toMatch(/import '\.\/(ipad|pro-ui|compact)\.css'/);
    expect(read('../src/views/editor/EditorView.tsx')).not.toContain('editorTools.css');
  });
  it('the tools’ rules moved out of styles.css', () => {
    const styles = stylesCss();
    const tools = read('../src/views/editor/editorTools.css');
    for (const sel of ['.ins-pop', '.look-tile', '.chart-section', '.fold-group', '.bend-note'])
      expect(styles.includes(`${sel} {`) || styles.includes(`${sel},`), sel).toBe(false);
    for (const sel of ['.ins-pop', '.look-tile', '.fold-group', '.bend-note']) expect(tools).toContain(sel);
  });
  it('the bend note’s size is set only where the fine-pointer `.small` does not (order-free tie)', () => {
    const tools = read('../src/views/editor/editorTools.css');
    expect(tools).toMatch(/@media not all and \(pointer: fine\) \{\s*\.bend-note \{\s*font-size: 11\.5px;/);
    expect(tools).not.toMatch(/^\.bend-note \{\s*font-size/m);
  });
});

describe("a deck's songs in the editor", () => {
  it('are styled in the sheet Booth loads too, not only in Decks’', () => {
    const styles = stylesCss();
    for (const sel of [
      '.ed-song-tag',
      '.ed-stanza',
      '.ed-slide-card.changing .ed-slide-thumb-wrap',
      '.stagewrap.song-repeats',
    ])
      expect(styles).toContain(sel);
  });
});

describe('the Decks app’s CSS', () => {
  // It is loaded after styles.css: a rule for the same class would lay out the shared dialog anew in Decks only.
  it('leaves the background finder and the mixer as styles.css has them', () => {
    for (const file of ['decks', 'look'])
      expect(read(`../src/decks/${file}.css`)).not.toMatch(/\.(finder|mixer)(?![a-z])/);
  });
});
