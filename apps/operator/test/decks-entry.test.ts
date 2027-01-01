/**
 * Decks' boundaries (design/31 §2): it starts without the editor and never holds what only a venue's booth needs,
 * and Booth holds nothing of Decks.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { APP, reach } from './importGraph.ts';

const OP = 'apps/operator/src/';

describe('Decks', () => {
  const files = [...reach(join(APP, 'src/decks/main.tsx')).keys()];
  it('starts without the editor, Konva, the live view, settings, Setup and the control surfaces', () => {
    expect(files).toContain(`${OP}decks/Home.tsx`);
    const bad = files.filter(
      (f) =>
        f === `${OP}views/editor/EditorView.tsx` ||
        f === 'pkg:konva' ||
        f === 'pkg:react-konva' ||
        f.startsWith(`${OP}views/live/`) ||
        f.startsWith(`${OP}views/settings/`) ||
        f.startsWith(`${OP}views/setup/`) ||
        f.startsWith('packages/surfaces/'),
    );
    expect(bad).toEqual([]);
  });
  it('uses no React.lazy for a page or a window: it keeps a failed download, so Try again could load nothing', () => {
    for (const f of ['App.tsx', 'main.tsx', 'pages.tsx']) {
      const code = readFileSync(join(APP, 'src/decks', f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      expect(code, f).not.toMatch(/\blazy\(/);
    }
  });
  it('nothing outside src/decks imports it', () => {
    const src = join(APP, 'src');
    const bad = (readdirSync(src, { recursive: true, encoding: 'utf8' }) as string[])
      .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('decks/'))
      .filter((f) => /['"][./]*\/decks\//.test(readFileSync(join(src, f), 'utf8')));
    expect(bad.map((f) => relative('.', f))).toEqual([]);
  });
});
