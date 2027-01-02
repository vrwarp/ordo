import { DEFAULT_FONT, fallbackFontScripts, SCRIPT_FALLBACK_FONTS } from '@ordo/domain';

/**
 * The fonts a drawer reads, as what it draws needs them (design/52 §7). A library holds thousands of files: a Google family
 * comes in every weight and script. Of a family that is needed every weight is read, so that the nearest one is chosen as
 * ever, and of its scripts those the text has.
 */
export type DemandFont = {
  family: string;
  hash: string;
  /** A deck-embedded face, drawn for its presentation only. */
  scope?: string;
  /** The characters the file is for (`Font.unicodeRange`); absent: any. */
  covers?: string;
};

/** What a drawing needs: the families it may name, and its characters. Too many of either costs a read, no more. */
export type FontNeed = { families: ReadonlySet<string>; chars: ReadonlySet<number>; scope?: string };

const famKey = (f: string) => f.trim().toLowerCase();
/** Every font is read with its basic Latin: numbers, bullets and punctuation come from the drawing itself. */
const LATIN = 0x41;
/** Among the characters of a need: every one, for text nobody has seen yet. */
export const ANY_CHAR = -1;

/** What may be drawn of `parts`: every short string in them may be a family, and every character may be text. */
export function fontNeed(parts: readonly unknown[], scope?: string): FontNeed {
  const families = new Set<string>([famKey(DEFAULT_FONT)]);
  const chars = new Set<number>([LATIN]);
  let text = '';
  const walk = (v: unknown, depth: number): void => {
    if (typeof v === 'string') {
      if (v.length <= 200) families.add(famKey(v));
      // Plain Latin is always read, and most of what is long is the outline of a shape.
      const rest = v.match(/[\u{7f}-\u{10ffff}]/gu);
      if (rest) text += rest.join('');
      return;
    }
    if (!v || typeof v !== 'object' || depth > 64) return;
    for (const x of Array.isArray(v) ? v : Object.values(v)) walk(x, depth + 1);
  };
  for (const p of parts) walk(p, 0);
  for (const c of `${text}${text.toUpperCase()}${text.toLowerCase()}`) chars.add(c.codePointAt(0)!);
  for (const script of fallbackFontScripts(text))
    for (const f of SCRIPT_FALLBACK_FONTS[script] ?? []) families.add(famKey(f));
  return { families, chars, ...(scope ? { scope } : {}) };
}

/** Whether a CSS unicode-range has one of `chars`. */
export function coversAny(range: string | undefined, chars: ReadonlySet<number>): boolean {
  if (!range || chars.has(ANY_CHAR)) return true;
  const spans: [number, number][] = [];
  for (const part of range.split(',')) {
    const m = /^U\+([0-9A-F?]{1,6})(?:-([0-9A-F]{1,6}))?$/i.exec(part.trim());
    // One that cannot be read may cover anything.
    if (!m) return true;
    const lo = Number.parseInt(m[1]!.replace(/\?/g, '0'), 16);
    spans.push([lo, m[2] ? Number.parseInt(m[2], 16) : Number.parseInt(m[1]!.replace(/\?/g, 'F'), 16)]);
  }
  for (const c of chars) if (spans.some(([lo, hi]) => c >= lo && c <= hi)) return true;
  return false;
}

export function createFontDemand<F extends DemandFont>(deps: {
  /** All the faces there should be: a list that changed. */
  sync(list: F[]): Promise<unknown>;
  /** The faces of these families, the others left as they are. */
  add(list: F[]): Promise<unknown>;
}) {
  const all = new Map<string, F[]>();
  /** The faces asked for, by family, and when those that were added last are there. */
  const wanted = new Map<string, { faces: Set<F>; chars: Set<number>; ready: Promise<unknown> }>();
  const missed = new Set<string>();
  const keyOf = (family: string, scope: string | undefined) => `${scope ?? ''}\u0000${famKey(family)}`;
  const chosen = (key: string, chars: ReadonlySet<number>) =>
    (all.get(key) ?? []).filter((f) => coversAny(f.covers, chars));
  const quiet = (p: Promise<unknown>) => p.catch(() => undefined);

  /** Read what `need` lacks. Resolves once its own fonts are there, or cannot be had. */
  function want(need: FontNeed): Promise<void> {
    const waits: Promise<unknown>[] = [];
    for (const family of need.families)
      for (const scope of need.scope ? [need.scope, ''] : ['']) {
        const key = keyOf(family, scope);
        if (!all.has(key)) continue;
        let w = wanted.get(key);
        if (!w) wanted.set(key, (w = { faces: new Set(), chars: new Set(), ready: Promise.resolve() }));
        const before = w.faces.size;
        for (const c of need.chars) w.chars.add(c);
        for (const f of chosen(key, need.chars)) w.faces.add(f);
        if (w.faces.size > before) w.ready = quiet(Promise.all([w.ready, deps.add([...w.faces])]));
        waits.push(w.ready);
      }
    return Promise.all(waits).then(() => undefined);
  }

  return {
    want,
    /** The library's fonts, and every deck's own. Those in use are read again where they changed. */
    list(next: readonly F[]): void {
      all.clear();
      for (const f of next) {
        const key = keyOf(f.family, f.scope);
        const g = all.get(key);
        if (g) g.push(f);
        else all.set(key, [f]);
      }
      for (const [key, w] of wanted)
        if (all.has(key)) w.faces = new Set(chosen(key, w.chars));
        else wanted.delete(key);
      const ready = quiet(deps.sync([...wanted.values()].flatMap((w) => [...w.faces])));
      for (const w of wanted.values()) w.ready = ready;
    },
    /** Every font listed for `scope` and for all, after those already asked for. */
    wantAll(scope?: string): Promise<void> {
      const families = new Set([...all.keys()].map((k) => k.split('\u0000')[1]!));
      return want({ families, chars: new Set([ANY_CHAR]), ...(scope ? { scope } : {}) });
    },
    /** `FontHost.missed`: a family was asked for that has no face here. */
    miss(family: string, scope: string): void {
      const key = keyOf(family, scope);
      if (all.has(key) && !wanted.has(key)) missed.add(key);
    },
    /** The families missed since the last time that the library has: what was drawn meanwhile needs them. */
    missed(): { family: string; scope: string }[] {
      const out = [...missed].map((k) => {
        const [scope, family] = k.split('\u0000') as [string, string];
        return { family, scope };
      });
      missed.clear();
      return out;
    },
  };
}
