import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  E2E_SWITCHES,
  e2eSwitches,
  esbuildE2eSwitches,
  switchSource,
  viteE2eSwitches,
} from './e2e-switches.mjs';

/**
 * 0.16.0 SO-2 / SO-5: a TEST-ONLY build-time override, so an e2e row can run a build with a service-order switch on.
 * Read only when ORDO_E2E_SWITCHES is set at build time; unset, no plugin exists and the shipped build is untouched.
 */
const src = readFileSync(join(import.meta.dirname, '../packages/domain/src/serviceOrder.ts'), 'utf8');

describe('e2eSwitches', () => {
  it('is empty without the variable, or with it empty', () => {
    expect(e2eSwitches({})).toEqual([]);
    expect(e2eSwitches({ ORDO_E2E_SWITCHES: '' })).toEqual([]);
    expect(e2eSwitches({ ORDO_E2E_SWITCHES: ' , ' })).toEqual([]);
  });

  it('reads a comma list of known switches and refuses any other name', () => {
    expect(e2eSwitches({ ORDO_E2E_SWITCHES: 'ITEM_MEDIA_ON, LOOK_PROPS_ON' })).toEqual([
      'ITEM_MEDIA_ON',
      'LOOK_PROPS_ON',
    ]);
    expect(() => e2eSwitches({ ORDO_E2E_SWITCHES: 'ITEM_MEDIA_ON,APP_VERSION' })).toThrow(/APP_VERSION/);
  });

  it('knows only switches that serviceOrder.ts declares off', () => {
    for (const n of E2E_SWITCHES) expect(src).toContain(`export const ${n} = false;`);
  });
});

describe('switchSource', () => {
  it('turns on exactly the named switches', () => {
    const out = switchSource(src, ['ITEM_MEDIA_ON']);
    expect(out).toContain('export const ITEM_MEDIA_ON = true;');
    expect(out).toContain('export const LOOK_PROPS_ON = false;');
    expect(out.replace('ITEM_MEDIA_ON = true', 'ITEM_MEDIA_ON = false')).toBe(src);
  });

  it('throws when a switch is not declared as expected (never builds a silent no-op)', () => {
    expect(() => switchSource('export const ITEM_MEDIA_ON = true;', ['ITEM_MEDIA_ON'])).toThrow(
      /ITEM_MEDIA_ON/,
    );
  });
});

describe('the build plugins', () => {
  it('do not exist without the variable', () => {
    expect(viteE2eSwitches({})).toEqual([]);
    expect(esbuildE2eSwitches({})).toEqual([]);
  });

  it('rewrite serviceOrder.ts only', () => {
    const [p] = viteE2eSwitches({ ORDO_E2E_SWITCHES: 'LOOK_PROPS_ON' });
    const t = p!.transform as (code: string, id: string) => { code: string } | undefined;
    expect(t('export const LOOK_PROPS_ON = false;', '/x/other.ts')).toBeUndefined();
    expect(t(src, '/r/packages/domain/src/serviceOrder.ts')?.code).toContain(
      'export const LOOK_PROPS_ON = true;',
    );
    expect(esbuildE2eSwitches({ ORDO_E2E_SWITCHES: 'LOOK_PROPS_ON' })).toHaveLength(1);
  });
});
