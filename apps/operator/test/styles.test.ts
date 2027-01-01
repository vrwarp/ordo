import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { stylesCss } from './stylesCss.test-util.ts';

const css = stylesCss();

function token(name: string): string {
  const m = css.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`));
  if (!m) throw new Error(`token --${name} not found`);
  return m[1]!;
}

function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0]! + 0.7152 * lin[1]! + 0.0722 * lin[2]!;
}

/** WCAG contrast ratio between two colours. */
export function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('operator styles (prd/02 usability)', () => {
  it('.muted text reaches 4.5:1 on every background it sits on', () => {
    const muted = token('fg3');
    for (const bg of ['bg', 'bg2', 'bg3', 'bg4'])
      expect(contrast(muted, token(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it('live-view controls are at least 36 px high', () => {
    const rule = css.match(/\.op button,[\s\S]*?\{([\s\S]*?)\}/);
    expect(rule?.[1]).toMatch(/min-height:\s*36px/);
  });

  it('contrast helper agrees with known values', () => {
    expect(contrast('#ffffff', '#000000')).toBeCloseTo(21, 5);
    expect(contrast('#6f7886', '#0e1013')).toBeLessThan(4.5);
  });
});

describe('Decks’ look (design/31), light and dark', () => {
  const look = readFileSync(new URL('../src/decks/look.css', import.meta.url), 'utf8');
  const [light, dark] = [...look.matchAll(/:root\.decks-look \{([^}]*)\}/g)].map(
    (m) => new Map([...m[1]!.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((x) => [x[1]!, x[2]!])),
  );

  it('sets the same colours in both', () => {
    const colours = (m?: Map<string, string>) =>
      [...(m?.keys() ?? [])].filter((k) => k !== 'bevel' && k !== 'radius');
    expect(colours(dark)).toEqual(colours(light));
  });

  it('a surface of its own has words of its own: the note under the toolbar, a log, the chosen one of a row or list', () => {
    const rule = (from: string, sel: string) =>
      from.match(new RegExp(`(?:^|\\n)${sel.replace(/[.():]/g, '\\$&')}[^{]*\\{([^}]*)\\}`))?.[1];
    const note = rule(look, '.gs-tools .ed-floating-overflow');
    expect(note).toMatch(/background: var\(--bg2\);/);
    expect(note).toMatch(/\n\s*color: var\(--fg\);/);
    const log = rule(css, '.logbox')!;
    const of = (what: string) => log.match(new RegExp(`\\n\\s*${what}: (#\\w{6});`))![1]!;
    expect(contrast(of('color'), of('background'))).toBeGreaterThanOrEqual(4.5);
    // White words, so not on the pale ground that any other button gets under the pointer.
    expect(rule(look, '.decks-look .segmented-bar button.active')).toMatch(/var\(--accent\)/);
    expect(rule(look, '.decks-look .select-option.selected')).toMatch(/color: var\(--link\);/);
  });

  it.each([
    ['light', light!],
    ['dark', dark!],
  ])('%s: words reach 4.5:1 on what they sit on', (_, t) => {
    const low: string[] = [];
    const check = (fg: string, bg: string) => {
      const c = contrast(fg.startsWith('#') ? fg : t.get(fg)!, t.get(bg)!);
      if (c < 4.5) low.push(`${fg} on ${bg}: ${c.toFixed(2)}`);
    };
    for (const fg of ['fg', 'fg2', 'fg3', 'muted', 'link'])
      for (const bg of ['well', 'bg', 'bg2', 'bg3']) check(fg, bg);
    for (const k of ['amber', 'red', 'blue', 'green']) check(`${k}-fg`, `${k}-bg`);
    for (const k of ['amber', 'red', 'green']) check(k, 'bg2');
    check('on-fg', 'on');
    check('fg2', 'tag');
    check('#ffffff', 'accent2');
    expect(low).toEqual([]);
  });

  it('presenting is dark whatever the computer is set to: words read on every surface of its own', () => {
    const at = new Map(
      [...look.match(/\.decks-look \.at-present \{([^}]*)\}/)![1]!.matchAll(/--([\w-]+):\s*(#\w{6});/g)].map(
        (x) => [x[1]!, x[2]!],
      ),
    );
    for (const bg of ['bg', 'bg2', 'bg3', 'bg4', 'surface', 'surface-active', 'panel', 'well'])
      expect(contrast(at.get('fg')!, at.get(bg)!), bg).toBeGreaterThanOrEqual(4.5);
  });
});
