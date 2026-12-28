import {
  type Font,
  type Look,
  type Media,
  type LiveEvent,
  realFonts,
  referencedFontFamilies,
  type ResolvedPlaylist,
} from '@ordo/domain';

type Lib = { settings: { looks: readonly Look[] }; media: readonly Media[]; fonts: readonly Font[] };

/**
 * A service keeps the looks it began with (design/39 §6). What gives it those the library has now: undefined when it has
 * them. Looks that were deleted stay in the service.
 */
export function newerLooks(
  service: Pick<ResolvedPlaylist, 'looks' | 'media' | 'fonts'>,
  lib: Lib,
): Extract<LiveEvent, { k: 'looks.show' }> | undefined {
  const has = new Map(service.looks.map((l) => [l.id, JSON.stringify(l)]));
  const looks = lib.settings.looks.filter((l) => has.get(l.id) !== JSON.stringify(l));
  if (!looks.length) return undefined;
  const shown = new Set(looks.map((l) => l.holdingMediaId));
  const media = lib.media.filter((m) => shown.has(m.id) && m.state === 'ready' && !service.media[m.id]);
  const named = new Set([...referencedFontFamilies([], looks)].map((f) => f.trim().toLowerCase()));
  const fonts = realFonts(lib.fonts).filter(
    (f) => named.has(f.family.trim().toLowerCase()) && !service.fonts.some((x) => x.id === f.id),
  );
  return { k: 'looks.show', looks, ...(media.length ? { media } : {}), ...(fonts.length ? { fonts } : {}) };
}
