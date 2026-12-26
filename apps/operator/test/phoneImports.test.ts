/**
 * What the deck editor of a phone loads (design/28 §17.3; src/decks/phone/): neither its page nor the parts it asks for
 * later hold the slide canvas or the bent-text code, and the page itself none of the preset shapes, which only the text
 * tools a tap deeper need.
 */
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { WARP_CODE } from '../src/pageSets.ts';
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
    'views/editor/BackgroundPicker.tsx',
  ])
    it(`${f} has no canvas and no bent text`, () => {
      const r = from(f);
      expect(NEVER.filter((m) => r.has(m)).map((m) => r.get(m)!.join(' -> '))).toEqual([]);
    });

  it('opens without the preset shapes', () => {
    expect(from('decks/phone/PhoneEditor.tsx').get(PRESETS)?.join(' -> ')).toBeUndefined();
    // The walk does find them where they are.
    expect(from('decks/phone/PhoneTextTools.tsx').has(PRESETS)).toBe(true);
    expect(from('views/editor/EditorView.tsx').has(`${EDITOR}SlideCanvas.tsx`)).toBe(true);
  });
});
