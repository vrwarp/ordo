import type { Presentation, Slide, SlideObject } from './schemas.ts';

/** A link to a slide of the same deck. */
export const SLIDE_LINK = 'slide:';

/**
 * Where a stored or typed link leads, or nothing: a web, mail or phone address, or a slide of the deck. Anything else
 * (`javascript:`, a file) is no link. "church.org/kids" gets its https.
 */
export function safeLink(raw: string | undefined): string | undefined {
  const s = raw?.trim();
  if (!s) return undefined;
  if (s.startsWith(SLIDE_LINK)) return s.length > SLIDE_LINK.length ? s : undefined;
  if (/^[^\s@/:]+@[^\s@/:]+\.[a-z]{2,}$/i.test(s)) return `mailto:${s}`;
  const full = /^[a-z][a-z0-9+.-]*:/i.test(s) && !/^[^/]+:\d+(\/|$)/.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(full);
    if (u.protocol === 'mailto:' || u.protocol === 'tel:') return u.href;
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return undefined;
    return /\.|^localhost$|^\[/.test(u.hostname) ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/** The links of an object: its own, and those of its words. */
export function linksOf(o: SlideObject): string[] {
  const out = [o.link, ...(o.type === 'text' ? (o.runs ?? []).map((r) => r.link) : [])];
  return [...new Set(out.flatMap((l) => safeLink(l) ?? []))];
}

/** What a slide shows, in words, for people who cannot see it: its text and its pictures' descriptions, in order. */
export function slideWords(s: Pick<Slide, 'objects'>): string {
  return s.objects
    .flatMap((o) => (o.type === 'text' ? [o.text] : o.alt ? [o.alt] : []))
    .map((t) => t.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('. ');
}

/** Point the slide links of a slide's objects at the slides' new ids; one `to` does not know goes. */
export function moveSlideLinks(s: Pick<Slide, 'objects'>, to: (id: string) => string | undefined): void {
  const move = (x: { link?: string | undefined }) => {
    if (!x.link?.startsWith(SLIDE_LINK)) return;
    const id = to(x.link.slice(SLIDE_LINK.length));
    if (id) x.link = SLIDE_LINK + id;
    else delete x.link;
  };
  for (const o of s.objects) {
    move(o);
    if (o.type === 'text') o.runs?.forEach(move);
  }
}

/** The slide a `slide:` link leads to, when it is in the deck. */
export function linkedSlide(p: Pick<Presentation, 'sections'>, link: string): Slide | undefined {
  if (!link.startsWith(SLIDE_LINK)) return undefined;
  const id = link.slice(SLIDE_LINK.length);
  return p.sections.flatMap((x) => x.slides).find((s) => s.id === id);
}
