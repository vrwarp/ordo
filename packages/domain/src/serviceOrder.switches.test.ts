/**
 * 0.16.0 switches (spec-imp F1): every switch is a boolean literal export in its one home (so a grep finds it), in
 * the exact form `export const NAME = true|false;`, at its recorded value. In the R1 drafts every one was false (all
 * new switches off is 0.15.0); the 0.16.0 close (owner 2026-12-21T08:40Z, the tracks' recommendations) turns the
 * ones marked `true` on. Each reader's off path is tested with the value injected.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);
const HOMES: [string, string, boolean][] = [
  ['packages/domain/src/serviceOrder.ts', 'PLAYLIST_HEADERS_ON', true],
  ['packages/domain/src/serviceOrder.ts', 'ITEM_MEDIA_ON', true],
  ['packages/domain/src/serviceOrder.ts', 'PRO7_KEEP_ON', true],
  ['packages/domain/src/serviceOrder.ts', 'HOTKEYS_ON', false],
  ['packages/domain/src/serviceOrder.ts', 'STAGE_RTL_ON', true],
  ['packages/domain/src/serviceOrder.ts', 'LOOK_PROPS_ON', true],
  ['packages/domain/src/scripture.ts', 'SCRIPTURE_PROVIDERS_ON', false],
  ['packages/domain/src/tableVert.ts', 'TABLE_VERT_ON', true],
  ['packages/pptx-scene/src/version.ts', 'PPTX_SHEETS', false],
  ['packages/pptx-scene/src/version.ts', 'PPTX_SPLIT_ON', true],
  ['apps/hub/src/pptx/shared.ts', 'FINISH_LATER_ON', false],
  ['apps/hub/src/documentImport.ts', 'PPTX_PREVIEW_RETIRED', true],
];

describe('0.16.0 SO/HD switches', () => {
  for (const [file, name, value] of HOMES) {
    it(`${name} is a boolean literal export of ${file}, ${value ? 'on' : 'off'} in 0.16.0`, () => {
      const src = readFileSync(new URL(file, root), 'utf8');
      const m = src.match(new RegExp(`^export const ${name} = (true|false);$`, 'm'));
      expect(m, `${name} in ${file}`).not.toBeNull();
      expect(m![1]).toBe(String(value));
      // exported once
      expect(src.split(`export const ${name} `).length).toBe(2);
    });
  }
});
