/**
 * What the editors of a phone load, Decks' (design/28 §17.3; src/decks/phone/) and Booth's words (§17.6; src/views/words/): neither its page nor the parts it asks for
 * later hold the slide canvas or the bent-text code, and the page itself none of the preset shapes, which only the text
 * tools a tap deeper need.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPACT_FORBIDDEN, sourceMatches, WARP_CODE } from '../src/pageSets.ts';
import { APP, reach } from './importGraph.ts';

const EDITOR = 'apps/operator/src/views/editor/';
const NEVER = [
  'pkg:konva',
  'pkg:react-konva',
  `${EDITOR}EditorView.tsx`,
  `${EDITOR}SlideCanvas.tsx`,
  ...WARP_CODE,
];
const PRESETS = 'packages/renderer/src/geom/presets.gen.ts';
const from = (f: string) => reach(join(APP, 'src', f));

describe('the deck editor of a phone', () => {
  for (const f of [
    'decks/phone/PhoneEditor.tsx',
    'decks/phone/PhoneTextTools.tsx',
    'decks/phone/PhoneBoxes.tsx',
    'views/editor/phone/PhoneHistory.tsx',
    'views/words/SongOrder.tsx',
    'views/editor/BackgroundPicker.tsx',
    'views/plans/PlanSheets.tsx',
    'components/PlanHistory.tsx',
  ])
    it(`${f} has no canvas and no bent text`, () => {
      const r = from(f);
      expect(NEVER.filter((m) => r.has(m)).map((m) => r.get(m)!.join(' -> '))).toEqual([]);
    });

  it.each([
    ['words', 'views/words/WordsPage.tsx', 'SongScript.tsx'],
    ['plan', 'views/plans/PlanPage.tsx', undefined],
  ])('Booth’s %s page has nothing a phone may not load', (_, page, has) => {
    const r = from(page);
    const bad = [...r.keys()].filter((m) =>
      COMPACT_FORBIDDEN.some((e) =>
        sourceMatches(m.replace(/^pkg:/, 'node_modules/').replace(/$/, m.startsWith('pkg:') ? '/' : ''), e),
      ),
    );
    expect(bad.map((m) => r.get(m)!.join(' -> '))).toEqual([]);
    if (has) expect(r.has(`${EDITOR}${has}`)).toBe(true);
  });

  it.each(['views/words/WordsPage.tsx', 'views/plans/PlanPage.tsx'])(
    '%s uses no React.lazy: what cannot be loaded there would take the page and its words with it',
    (page) => {
      const bad = [...from(page).keys()]
        .filter((f) => f.startsWith('apps/operator/src/'))
        .filter((f) => /\blazy\(/.test(readFileSync(join(APP, '../..', f), 'utf8')));
      expect(bad).toEqual([]);
    },
  );

  it('opens without the preset shapes', () => {
    expect(from('decks/phone/PhoneEditor.tsx').get(PRESETS)?.join(' -> ')).toBeUndefined();
    // The walk does find them where they are.
    expect(from('decks/phone/PhoneTextTools.tsx').has(PRESETS)).toBe(true);
    expect(from('views/editor/EditorView.tsx').has(`${EDITOR}SlideCanvas.tsx`)).toBe(true);
  });
});
