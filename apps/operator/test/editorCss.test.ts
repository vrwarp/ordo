/**
 * ed1 EP-3 (`EDITOR_CSS_LAZY_ON`): the editor tools' CSS lives in views/editor/editorTools.css. Off, main.tsx loads it
 * right after styles.css (the 0.15.0 cascade order: it was styles.css's last part); on, the editor chunk loads it.
 * The aliases a build uses for each, the move itself, and the one tie found (the bend note's size against pro-ui.css's
 * fine-pointer `.small`) made order-free.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { EDITOR_CSS_LAZY_ON, editorCssAliases } from '../src/views/editor/editorCssSwitch.ts';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('the editor tools CSS (EP-3)', () => {
  it('ships off; the aliases put it in the entry (off) or the editor chunk (on), never both', () => {
    expect(EDITOR_CSS_LAZY_ON).toBe(false);
    expect(editorCssAliases(false, 'R', 'E')).toEqual({
      'virtual:editor-tools-css': 'R',
      'virtual:editor-tools-css-lazy': 'E',
    });
    expect(editorCssAliases(true, 'R', 'E')).toEqual({
      'virtual:editor-tools-css': 'E',
      'virtual:editor-tools-css-lazy': 'R',
    });
  });
  it('main.tsx loads the entry alias right after styles.css; the editor view loads the lazy one', () => {
    const main = read('../src/main.tsx');
    const i = main.indexOf("import './styles.css';");
    const j = main.indexOf("import 'virtual:editor-tools-css';");
    expect(i).toBeGreaterThan(-1);
    expect(j).toBeGreaterThan(i);
    expect(main.slice(i, j)).not.toMatch(/import '\.\/(ipad|pro-ui|compact)\.css'/);
    expect(read('../src/views/editor/EditorView.tsx')).toContain("import 'virtual:editor-tools-css-lazy';");
  });
  it('the tools’ rules moved out of styles.css', () => {
    const styles = read('../src/styles.css');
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
