/**
 * Deck templates (design/50): a template is a deck with a mark, and a deck made from one is a copy that knows where it came
 * from. What a template must not bring along is left out here, for the library and for files alike.
 */
import { slideContent } from './content.ts';
import { SLIDE_LINK } from './links.ts';
import type { Presentation, Slide, SlideObject } from './schemas.ts';

type Meta = { meta: Presentation['meta'] };

export const isTemplate = (p: Meta): boolean => p.meta.template === true;

/** `next` with the mark and the origin of `was`: a save, or an older version put back, changes neither. */
export function withTemplateOf<P extends Meta>(was: Meta | undefined, next: P): P {
  const a = was?.meta ?? ({} as Presentation['meta']);
  const b = next.meta;
  if (
    a.template === b.template &&
    a.fromTemplate?.id === b.fromTemplate?.id &&
    a.fromTemplate?.rev === b.fromTemplate?.rev
  )
    return next;
  const { template: _t, fromTemplate: _f, ...meta } = b;
  return {
    ...next,
    meta: {
      ...meta,
      ...(a.template ? { template: a.template } : {}),
      ...(a.fromTemplate ? { fromTemplate: a.fromTemplate } : {}),
    },
  };
}

/**
 * A new deck that was copied from `from`, with the origin it has: the template it is made from, or that of the deck it is a copy of.
 * A template has none, and lies in no folder.
 */
export function withOrigin(p: Presentation, from: Presentation | undefined): Presentation {
  const { fromTemplate: _f, ...meta } = p.meta;
  if (meta.template) {
    const { folderId: _folder, ...rest } = p;
    return { ...rest, archived: false, meta };
  }
  const origin = from && (isTemplate(from) ? { id: from.id, rev: from.rev } : from.meta.fromTemplate);
  return { ...p, meta: { ...meta, ...(origin ? { fromTemplate: origin } : {}) } };
}

/** What of a deck only its maker should decide to pass on (`templateFrom`). */
export function toAskAbout(p: Presentation): { notes: number; hidden: number } {
  const all = p.sections.flatMap((s) => s.slides).filter((s) => !s.secondOf);
  return { notes: all.filter((s) => s.notes?.trim()).length, hidden: all.filter((s) => s.hidden).length };
}

/** Without links to slides that are not there, and with the words of paragraphs that are not shown blotted out. */
function passedOn(o: SlideObject, slides: ReadonlySet<string>): SlideObject {
  const clean = (v: unknown): unknown => {
    if (typeof v === 'string')
      return v.startsWith(SLIDE_LINK) && !slides.has(v.slice(SLIDE_LINK.length)) ? undefined : v;
    if (Array.isArray(v)) return v.map(clean);
    if (!v || typeof v !== 'object') return v;
    return Object.fromEntries(
      Object.entries(v).flatMap(([k, x]) => {
        const c = clean(x);
        return c === undefined ? [] : [[k, c]];
      }),
    );
  };
  const out = clean(o) as SlideObject;
  const paras = 'paras' in out ? out.paras : undefined;
  if (!('text' in out) || typeof out.text !== 'string' || !paras?.some((x) => x?.hidden)) return out;
  const text = out.text
    .split('\n')
    .map((line, i) => (paras[i]?.hidden ? line.replace(/\S/g, 'x') : line))
    .join('\n');
  return { ...out, text } as SlideObject;
}

/** Slide `s` for others: what it shows, without its file, its second versions and what a countdown took the place of. */
function sampleOf(s: Slide, slides: ReadonlySet<string>, notes: boolean, newId: () => string): Slide {
  const { pptx: _p, imported: _i, secondOf: _s, backgroundBefore: _b, cut: _c, notes: words, ...rest } = s;
  // A slide that shows a picture of its page has it as an ordinary one: the page is a page of the file.
  const shown = slideContent(s);
  const page: SlideObject[] = shown.pictureMediaId
    ? [
        {
          id: newId(),
          type: 'image',
          mediaId: shown.pictureMediaId,
          box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
          fit: 'contain',
          opacity: 1,
          radius: 0,
        },
      ]
    : [];
  return {
    ...rest,
    objects: [...page, ...shown.objects.map((o) => passedOn(o, slides))],
    ...(notes && words ? { notes: words } : {}),
  };
}

/**
 * The template deck `p` makes. Its words are kept as sample text. Left out: the file it was imported from, which has every note
 * and hidden slide whatever is chosen here, notes and hidden slides unless asked for, and where the deck was.
 */
export function templateFrom(
  p: Presentation,
  o: { id: string; title: string; notes?: boolean; hidden?: boolean },
  newId: () => string,
): Presentation {
  const kept = p.sections
    .map((s) => ({ ...s, slides: s.slides.filter((x) => !x.secondOf && (o.hidden || !x.hidden)) }))
    .filter((s) => s.slides.length);
  const ids = new Set(kept.flatMap((s) => s.slides.map((x) => x.id)));
  const { look, layouts, themes, guides, draw } = p.meta;
  const art = (s: Slide) => sampleOf(s, ids, false, newId);
  const sections = kept.map((s) => ({
    id: s.id,
    label: s.label,
    short: s.short,
    slides: s.slides.map((x) => sampleOf(x, ids, !!o.notes, newId)),
  }));
  return {
    id: o.id,
    rev: 1,
    title: o.title,
    kind: p.kind === 'song' ? 'slides' : p.kind,
    meta: {
      tags: [],
      template: true,
      ...(look ? { look } : {}),
      ...(layouts ? { layouts: layouts.map((l) => ({ ...l, slide: art(l.slide) })) } : {}),
      ...(themes ? { themes } : {}),
      ...(guides ? { guides } : {}),
      ...(draw ? { draw } : {}),
    },
    sections: sections.length
      ? sections
      : [{ id: newId(), label: 'Slides', short: 'S', slides: [{ id: newId(), objects: [] }] }],
    arrangements: [],
    ...(p.themeId ? { themeId: p.themeId } : {}),
    ...(p.backgroundMediaId ? { backgroundMediaId: p.backgroundMediaId } : {}),
    ...(p.transition ? { transition: p.transition } : {}),
    ...(p.loop ? { loop: p.loop } : {}),
    source: { kind: 'manual' },
    archived: false,
  };
}
