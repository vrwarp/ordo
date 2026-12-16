/**
 * The hub's two runtime switches of B2-B5, read once at start like ORDO_PRERENDER (prerender-config.test.ts):
 * ORDO_PRERENDER_MOVING (B2: pictures of slides with something moving; `auto` follows the domain's
 * `PRERENDER_ANCHORED`) and ORDO_EMBEDDED_FONTS (B3: a deck's own embedded faces; `auto` follows pptx-scene's
 * `EMBEDDED_FONTS_ON`). `auto` when unset or empty; `on`/`off` in the usual spellings; anything else is `auto` with
 * one start-up warning. Logged at start and carried on HubConfig (design/12 "Configuration" documents both). The tests
 * compare with the IMPORTED constants and inject both values, never a literal default.
 */
import { PRERENDER_ANCHORED } from '@ordo/domain/prerender.ts';
import { EMBEDDED_FONTS_ON } from '@ordo/pptx-scene/version.ts';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  embeddedFontsConfig,
  loadConfig,
  logSwitch,
  prerenderMovingConfig,
  type SwitchConfig,
} from '../src/config.ts';

const CASES = [
  ['ORDO_PRERENDER_MOVING', prerenderMovingConfig, PRERENDER_ANCHORED, 'prerenderMoving'],
  ['ORDO_EMBEDDED_FONTS', embeddedFontsConfig, EMBEDDED_FONTS_ON, 'embeddedFonts'],
] as const;

describe.each(CASES)('%s', (name, parse, constant, field) => {
  it('is auto when unset, empty, blank or any spelling of auto: on follows the constant', () => {
    for (const v of [undefined, '', '   ', 'auto', 'AUTO', ' Auto ']) {
      expect(parse(v), String(v)).toEqual({ setting: 'auto', on: constant });
    }
  });

  it('is on for on, 1, true and yes, off for off, 0, false and no (any case, trimmed)', () => {
    for (const v of ['on', 'ON', '1', 'true', 'yes', ' On '])
      expect(parse(v), v).toEqual({ setting: 'on', on: true });
    for (const v of ['off', 'OFF', '0', 'false', 'no', ' Off '])
      expect(parse(v), v).toEqual({ setting: 'off', on: false });
  });

  it('anything else is auto with a warning naming the setting and the value, cut at 100 characters', () => {
    const odd = parse('maybe');
    expect(odd.setting).toBe('auto');
    expect(odd.on).toBe(constant);
    expect(odd.warning).toBe(`${name} is neither auto, on nor off ("maybe"): auto`);
    expect(parse(`x${'y'.repeat(500)}`).warning!.length).toBeLessThan(200);
    expect(parse('offline').setting).toBe('auto');
    expect(parse('0 off').warning).toBeTruthy();
  });

  it('the constant is injected: auto follows it, on and off do not', () => {
    expect(parse(undefined, true).on).toBe(true);
    expect(parse(undefined, false).on).toBe(false);
    expect(parse('off', true)).toEqual({ setting: 'off', on: false });
    expect(parse('on', false)).toEqual({ setting: 'on', on: true });
  });

  it('loadConfig carries it into HubConfig', () => {
    expect(loadConfig({})[field]).toEqual({ setting: 'auto', on: constant });
    expect(loadConfig({ [name]: 'on' })[field].on).toBe(true);
    expect(loadConfig({ [name]: 'off' })[field].on).toBe(false);
    expect(loadConfig({ [name]: 'sometimes' })[field].warning).toMatch(/neither auto, on nor off/);
  });
});

describe('the start-up lines', () => {
  const lines = (c: SwitchConfig, name: string) => {
    const out: string[] = [];
    logSwitch(c, name, {
      info: (_o: unknown, m?: unknown) => {
        out.push(`info ${String(m)}`);
      },
      warn: (_o: unknown, m?: unknown) => {
        out.push(`warn ${String(m)}`);
      },
    });
    return out;
  };

  it('a value not understood is warned once; a setting other than auto is said in one line; auto says nothing', () => {
    expect(lines(prerenderMovingConfig('maybe', false), 'ORDO_PRERENDER_MOVING')).toEqual([
      'warn ORDO_PRERENDER_MOVING is neither auto, on nor off ("maybe"): auto',
    ]);
    expect(lines(prerenderMovingConfig(undefined, true), 'ORDO_PRERENDER_MOVING')).toEqual([]);
    expect(lines(prerenderMovingConfig('off', true), 'ORDO_PRERENDER_MOVING')).toEqual([
      'info ORDO_PRERENDER_MOVING=off: off',
    ]);
    expect(lines(embeddedFontsConfig('on', false), 'ORDO_EMBEDDED_FONTS')).toEqual([
      'info ORDO_EMBEDDED_FONTS=on: on',
    ]);
  });
});

/**
 * docs/design/12-hub.md "Configuration" documents both switches (deepen round 1 for B2/B3): their values, what auto
 * follows, that each is read once at start, and what off keeps. A switch the technician cannot find there is a switch
 * nobody can turn off in an emergency.
 */
describe('docs/design/12-hub.md documents both switches', () => {
  const doc = readFileSync(new URL('../../../docs/design/12-hub.md', import.meta.url), 'utf8');
  const start = doc.indexOf('\n## Configuration\n');
  const end = doc.indexOf('\n## ', start + 1);
  const config = doc.slice(start + 1, end < 0 ? undefined : end);
  const flat = config.replace(/\s+/g, ' ');

  it.each([
    ['ORDO_PRERENDER_MOVING', 'PRERENDER_ANCHORED', 'ORDO_PRERENDER'],
    ['ORDO_EMBEDDED_FONTS', 'EMBEDDED_FONTS_ON', 'Font.scope'],
  ])('%s: its values, what auto follows and what it is under or keeps', (name, constant, also) => {
    expect(config.indexOf('## Configuration'), 'the Configuration section').toBe(0);
    const at = flat.indexOf(`\`${name}\` (`);
    expect(at, `${name} has its own paragraph in Configuration`).toBeGreaterThanOrEqual(0);
    const para = flat.slice(at, at + 1600);
    for (const word of ['`auto`', '`on`', '`off`', `\`${constant}\``, also, 'read once at start', 'warning'])
      expect(para, `${name}: ${word}`).toContain(word);
  });
});
