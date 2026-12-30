import type { RunStyle } from '../ir.ts';
import type { FaceMetrics } from '../metrics.ts';
import { FALLBACK_SCRIPTS } from '@ordo/domain/readable.ts';

/*
 * The script a character is written in, and what a font has for it.
 */

/** The family a run draws a character of a script class in (its Latin one when it names none other). */
export function familyOf(s: RunStyle, cls: 'latin' | 'ea' | 'cs'): string {
  return (cls === 'ea' ? s.ea : cls === 'cs' ? s.cs : undefined) ?? s.latin ?? 'Calibri';
}

/** Whether a face has a glyph for a code point. */
export function has(f: FaceMetrics, cp: number): boolean {
  const a = f.advance(cp);
  return a !== undefined && Number.isFinite(a) && a >= 0;
}

/** The code points of a string. */
export function codePoints(t: string): number[] {
  const out: number[] = [];
  for (const ch of t) out.push(ch.codePointAt(0)!);
  return out;
}

/** Code points whose script was looked up (`scriptOf`), at most `SCRIPT_CACHE` of them kept. */
const scriptCache = new Map<number, string | undefined>();

const SCRIPT_CACHE = 8_192;

/** The fallback script of a code point (`@ordo/domain` `FALLBACK_SCRIPTS`, ISO 15924), or undefined. */
export function scriptOf(cp: number): string | undefined {
  if (cp < 0x370) return undefined; // Latin, digits, ASCII punctuation
  if (scriptCache.has(cp)) return scriptCache.get(cp);
  const ch = String.fromCodePoint(cp);
  let code: string | undefined;
  for (const [c, re] of FALLBACK_SCRIPTS)
    if (re.test(ch)) {
      code = c;
      break;
    }
  if (scriptCache.size >= SCRIPT_CACHE) scriptCache.clear();
  scriptCache.set(cp, code);
  return code;
}

/** The first fallback script of a text and its first character of that script (`[undefined, undefined]`: none). */
export function firstScript(text: string): [string | undefined, number | undefined] {
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const code = scriptOf(cp);
    if (code !== undefined) return [code, cp];
  }
  return [undefined, undefined];
}

/** A language tag fit for `breakOpportunities` (letters, digits and hyphens, at most 35 characters). */
export function cleanLang(lang: string | undefined): string {
  return lang && /^[A-Za-z0-9-]{1,35}$/.test(lang) ? lang : '';
}

/**
 * A conservative advance in em when no face is known: a little wider than Arial and Calibri, so a row is
 * never shorter than its text drawn with a real face; East Asian characters a full em.
 */
export function estimate(cp: number): number {
  if (cp === 0x20 || cp === 0xa0) return 0.28;
  if ((cp >= 0x1100 && cp <= 0x11ff) || (cp >= 0x2e80 && cp <= 0xd7af) || (cp >= 0xf900 && cp <= 0xfaff))
    return 1;
  if ((cp >= 0xff00 && cp <= 0xff60) || (cp >= 0xffe0 && cp <= 0xffe6) || cp >= 0x20000) return 1;
  const ch = String.fromCodePoint(cp);
  if ('iljtfrI.,:;!|\'"()[]'.includes(ch)) return 0.33;
  if ('mwMW@%'.includes(ch)) return 0.9;
  if (/[A-Z0-9]/.test(ch)) return 0.68;
  return 0.58;
}
