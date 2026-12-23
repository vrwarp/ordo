import { clipText, IMPORT_LIMITS } from './sanitize.ts';
import type { Msg } from './proto.ts';
import { parseRtf, type RtfPara, type RtfResult, type RtfSpan } from './rtf.ts';

/*
 * The words a ProPresenter text box shows, which are not always the ones in its RTF: a data link shows another
 * element's text in this box's style, and a transform joins or breaks the lines when drawn.
 */

/** Words with their styles by range and paragraph. */
export type TextSource = {
  text: string;
  spans: RtfSpan[];
  /** One per line of `text`, or none when nothing is known about them. */
  paras: RtfPara[];
  trailingNewline: boolean;
  /** Offset in `text` of an offset in the document's own attributed string (what its ranges count in). */
  offset: (raw: number) => number;
};

export function sourceOf(parsed: RtfResult): TextSource {
  // What is over the limit is cut from the slide anyway; cutting first bounds the transforms.
  const text = clipText(parsed.text, IMPORT_LIMITS.text);
  const max = text.length;
  const cut = (n: number) => Math.min(n, max);
  return {
    text,
    spans: (parsed.spans ?? [])
      .filter((s) => s.start < max)
      .map((s) => (s.end > max ? { ...s, end: max } : s)),
    paras: parsed.paras ?? [],
    trailingNewline: !!parsed.trailingNewline,
    offset: (raw) => cut(parsed.textOffset ? parsed.textOffset(raw) : Math.max(0, Math.trunc(raw) || 0)),
  };
}

/** `linked`'s words in the style `own` begins with. */
export function withWordsOf(own: TextSource, linked: TextSource): TextSource {
  const first = own.text ? own.paras[0] : undefined;
  return {
    text: linked.text,
    spans: [],
    paras: first ? linked.text.split('\n').map(() => first) : [],
    trailingNewline: linked.trailingNewline,
    offset: own.offset,
  };
}

export type TextTransform = 'singleLine' | 'wordPerLine' | 'characterPerLine';

/** `Graphics.Text.transform` and a link's `textTransform`: one set of transforms, two enums. */
const TRANSFORMS: Readonly<Record<string, TextTransform>> = {
  TRANSFORM_SINGLE_LINE: 'singleLine',
  TRANSFORM_ONE_WORD_PER_LINE: 'wordPerLine',
  TRANSFORM_ONE_CHARACTER_PER_LINE: 'characterPerLine',
  TEXT_TRANSFORM_OPTION_REMOVE_LINE_RETURNS: 'singleLine',
  TEXT_TRANSFORM_OPTION_ONE_WORD_PER_LINE: 'wordPerLine',
  TEXT_TRANSFORM_OPTION_ONE_CHARACTER_PER_LINE: 'characterPerLine',
};

export function transformOf(value: unknown): TextTransform | undefined {
  return typeof value === 'string' && Object.hasOwn(TRANSFORMS, value) ? TRANSFORMS[value] : undefined;
}

/** `src` as `transform` draws it. A paragraph made of a part of another keeps its style. */
export function transformed(src: TextSource, transform: TextTransform | undefined): TextSource {
  if (!transform || !src.text) return src;
  if (transform === 'singleLine') {
    // A space per line break; the document's `transformDelimiter` is stored but not drawn.
    return { ...src, text: src.text.replace(/\n/g, ' '), paras: src.paras.slice(0, 1) };
  }
  const lines = src.text.split('\n');
  if (transform === 'wordPerLine') {
    return {
      ...src,
      text: src.text.replace(/ /g, '\n'),
      paras: src.paras.length ? lines.flatMap((l, i) => l.split(' ').map(() => src.paras[i] ?? {})) : [],
    };
  }
  const paras: RtfPara[] = [];
  /** Where each unit of the old text went, and the end. */
  const moved = new Int32Array(src.text.length + 1);
  let text = '';
  let at = 0;
  lines.forEach((line, i) => {
    if (i > 0) {
      moved[at++] = text.length;
      text += '\n';
    }
    let first = true;
    for (const c of graphemes(line)) {
      if (!first) text += '\n';
      first = false;
      for (let k = 0; k < c.length; k++) moved[at++] = text.length + k;
      text += c;
      paras.push(src.paras[i] ?? {});
    }
    if (first) paras.push(src.paras[i] ?? {});
  });
  moved[at] = text.length;
  return {
    text,
    spans: src.spans.map((s) => ({ ...s, start: moved[s.start]!, end: moved[s.end]! })),
    paras: src.paras.length ? paras : [],
    trailingNewline: src.trailingNewline,
    offset: (raw) => moved[src.offset(raw)]!,
  };
}

/** What a reader calls characters: a letter with its marks, an emoji sequence. */
function graphemes(line: string): Iterable<string> {
  if (typeof Intl.Segmenter !== 'function') return line;
  const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(seg.segment(line), (s) => s.segment);
}

/** What a data link gives an element: another element's words, and how to break them. */
export type LinkedText = { source: TextSource; transform: TextTransform | undefined };

const uuidOf = (u: unknown): string => {
  const s = (u as Msg | undefined)?.string;
  return typeof s === 'string' ? s.toUpperCase() : '';
};

/** The elements of one slide as `alternateText` links find them, each read at most once. */
export class LinkSources {
  readonly #byUuid = new Map<string, Msg>();
  readonly #byName = new Map<string, Msg>();
  readonly #read = new Map<Msg, TextSource>();

  constructor(elements: readonly Msg[]) {
    for (const se of elements) {
      const el = se.element as Msg | undefined;
      if (!el) continue;
      const id = uuidOf(el.uuid);
      if (id && !this.#byUuid.has(id)) this.#byUuid.set(id, el);
      if (typeof el.name === 'string' && el.name && !this.#byName.has(el.name)) this.#byName.set(el.name, el);
    }
  }

  /**
   * The words `link` (a data link's `alternateText`) shows, or null when the slide has no such element. The
   * source's own words are taken even where it shows a third element's, so links in a circle end here.
   */
  resolve(link: Msg): LinkedText | null {
    const el =
      this.#byUuid.get(uuidOf(link.otherElementUuid)) ??
      (typeof link.otherElementName === 'string' ? this.#byName.get(link.otherElementName) : undefined);
    if (!el) return null;
    let source = this.#read.get(el);
    if (!source) {
      const rtf = (el.text as Msg | undefined)?.rtfData as Uint8Array | undefined;
      source = sourceOf(parseRtf(rtf ?? ''));
      this.#read.set(el, source);
    }
    return { source, transform: transformOf(link.textTransform) };
  }
}
