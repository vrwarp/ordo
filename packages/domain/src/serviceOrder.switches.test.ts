/**
 * 0.16.0 switches (spec-imp F1): every switch is a boolean literal export in its one home (so a grep finds it) and,
 * in the R1 drafts, false: all new switches off is 0.15.0.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('../../../', import.meta.url);
const HOMES: [string, string][] = [
  ['packages/domain/src/serviceOrder.ts', 'PLAYLIST_HEADERS_ON'],
  ['packages/domain/src/serviceOrder.ts', 'ITEM_MEDIA_ON'],
  ['packages/domain/src/serviceOrder.ts', 'PRO7_KEEP_ON'],
  ['packages/domain/src/serviceOrder.ts', 'HOTKEYS_ON'],
  ['packages/domain/src/serviceOrder.ts', 'STAGE_RTL_ON'],
  ['packages/domain/src/serviceOrder.ts', 'LOOK_PROPS_ON'],
  ['packages/domain/src/scripture.ts', 'SCRIPTURE_PROVIDERS_ON'],
  ['packages/domain/src/tableVert.ts', 'TABLE_VERT_ON'],
  ['packages/pptx-scene/src/version.ts', 'PPTX_SHEETS'],
  ['packages/pptx-scene/src/version.ts', 'PPTX_SPLIT_ON'],
  ['apps/hub/src/pptx/shared.ts', 'FINISH_LATER_ON'],
  ['apps/hub/src/routes.ts', 'PPTX_PREVIEW_RETIRED'],
];

describe('0.16.0 SO/HD switches', () => {
  for (const [file, name] of HOMES) {
    it(`${name} is a boolean literal export of ${file}, off in the draft`, () => {
      const src = readFileSync(new URL(file, root), 'utf8');
      const m = src.match(new RegExp(`^export const ${name} = (true|false);$`, 'm'));
      expect(m, `${name} in ${file}`).not.toBeNull();
      expect(m![1]).toBe('false');
      // exported once
      expect(src.split(`export const ${name} `).length).toBe(2);
    });
  }
});
