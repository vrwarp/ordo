import { clipText } from './sanitize.ts';

/** A font the imported text asks for: what the import can say about it without knowing the library. */
export type Pro7FontUse = {
  /** The family as the slides name it (`fontNameOf`). */
  family: string;
  /** The names the documents wrote for it (`Avenir-Book`, `Avenir-Heavy`). */
  names: string[];
  /** Text boxes drawn with it, wholly or in part. */
  elements: number;
  presentations: number;
};

/** Families reported by one import, and names of each. */
const FAMILIES_MAX = 200;
/** Families counted: far more, so that a common one met late is not left out for the rare ones before it. */
const COUNTED_MAX = 20_000;
const NAMES_MAX = 20;
const NAME_MAX = 200;

/** One line without control characters: the names come from the file and go into logs and the report. */
const clean = (s: string) =>
  clipText(s, NAME_MAX)
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .trim();

/**
 * The fonts of one document, or of several imports together (`merge`). Families that differ in case are one.
 */
export class FontUsage {
  readonly #byFamily = new Map<string, Pro7FontUse>();

  /** Count one text box: every family it uses, with the names it was written under. */
  element(fonts: Iterable<readonly [family: string, name: string]>): void {
    const counted = new Set<Pro7FontUse>();
    for (const [family, name] of fonts) {
      const use = this.#use(family, 1);
      if (!use) continue;
      if (!counted.has(use)) use.elements++;
      counted.add(use);
      addNames(use, [name]);
    }
  }

  /** Add the counts of documents already read. */
  merge(fonts: readonly Pro7FontUse[]): void {
    for (const f of fonts) {
      const use = this.#use(f.family, 0);
      if (!use) continue;
      use.elements += f.elements;
      use.presentations += f.presentations;
      addNames(use, f.names);
    }
  }

  /** The most used, most used first. */
  list(): Pro7FontUse[] {
    return [...this.#byFamily.values()]
      .sort((a, b) => b.elements - a.elements || (a.family < b.family ? -1 : 1))
      .slice(0, FAMILIES_MAX);
  }

  #use(family: string, presentations: number): Pro7FontUse | undefined {
    const name = clean(family);
    const k = name.toLowerCase();
    let use = this.#byFamily.get(k);
    if (!use && k && this.#byFamily.size < COUNTED_MAX) {
      use = { family: name, names: [], elements: 0, presentations };
      this.#byFamily.set(k, use);
    }
    return use;
  }
}

function addNames(use: Pro7FontUse, names: readonly string[]): void {
  for (const raw of names) {
    const n = clean(raw);
    if (n && use.names.length < NAMES_MAX && !use.names.includes(n)) use.names.push(n);
  }
}

/** `Pro7ImportResult.fonts` of a library read in batches: the sum of what each batch reported. */
export function mergePro7Fonts(lists: Iterable<readonly Pro7FontUse[]>): Pro7FontUse[] {
  const all = new FontUsage();
  for (const l of lists) all.merge(l);
  return all.list();
}
