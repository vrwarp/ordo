import { degradedEntries, GoLiveRejection } from './goLive.ts';
import { PRERENDERS_MAX, type LiveState, type ResolvedPlaylist, type Take } from './live.ts';
import { deckIdsOf, decksOf } from './playlistDecks.ts';
import { referencedMediaIds } from './resolve.ts';
import type { Playlist, PlaylistItem, Presentation } from './schemas.ts';
import { withDeck } from './unreadDecks.ts';

/*
 * Something new in a running service (design/42 step 7): an item added, another deck in the place of one, or the
 * newer version of a deck. Only what is asked for comes from the library; the rest of the service stays as it is, with
 * what was fixed, skipped and arranged in it. The hub and a computer that runs the service itself do the same here.
 */

/** What has to be read from the library for `take`, as a playlist of its own. */
export function partOf(running: Playlist, take: Take): Playlist {
  const given = (take.items ?? []).map((x) => x.item);
  const ids = new Set(given.map((it) => it.id));
  const decks = new Set(take.decks ?? []);
  const items = [
    ...given,
    ...running.items.filter((it) => !ids.has(it.id) && decksOf(it).some((d) => decks.has(d.presentationId))),
  ];
  return { ...running, items };
}

const byKey = <T>(...lists: [(x: T) => string, readonly T[] | undefined, readonly T[] | undefined]): T[] => {
  const [key, a = [], b = []] = lists;
  return [...new Map([...a, ...b].map((x) => [key(x), x])).values()];
};

const words = (p: Presentation): { slideId: string; objectId: string; text: string; place: number }[] =>
  p.sections
    .flatMap((s) => s.slides)
    .flatMap((sl, i) =>
      sl.objects.flatMap((o) =>
        o.type === 'text' ? [{ slideId: sl.id, objectId: o.id, text: o.text, place: i + 1 }] : [],
      ),
    );

type Fixed = NonNullable<LiveState['fixedTexts']>;

/** What was fixed during the service in `was` and is not in `now`, which takes its place: said, and not made again. */
function lostFixes(was: Presentation, now: Presentation, fixed: Fixed) {
  const mine = fixed.filter((f) => f.presentationId === was.id);
  if (!mine.length) return [];
  const has = new Set(words(now).map((w) => w.text.trim()));
  return words(was).flatMap((w) =>
    mine.some((f) => f.slideId === w.slideId && f.objectId === w.objectId) && !has.has(w.text.trim())
      ? [
          {
            reason: `The new version of “${was.title.slice(0, 120)}” does not have what was fixed on slide ${w.place}: “${w.text.trim().slice(0, 200)}”`,
          },
        ]
      : [],
  );
}

/**
 * The running copy with what `part` brings (the resolved `partOf`). `fixed`: the boxes whose words were fixed since the
 * service began (`LiveState.fixedTexts`). Throws GoLiveRejection when there is nothing to take, or it cannot be had.
 */
export function withTaken(
  running: ResolvedPlaylist,
  part: ResolvedPlaylist,
  take: Take,
  opts: { digest: (parts: string[]) => string; fixed?: Fixed },
): ResolvedPlaylist {
  let items: PlaylistItem[] = [...running.playlist.items];
  let { presentations } = running;
  const problems: { presentationId?: string; slideId?: string; itemId?: string; reason: string }[] = [];
  const replaced = new Set<string>();
  const lost = (was: string, now: string) => {
    const a = running.presentations[was];
    const b = part.presentations[now];
    if (a && b) problems.push(...lostFixes(a, b, opts.fixed ?? []));
  };
  for (const { item: asked, after } of take.items ?? []) {
    const item = part.playlist.items.find((it) => it.id === asked.id);
    if (!item) throw new GoLiveRejection('This is not shared with Booth, or it was deleted.');
    const at = items.findIndex((it) => it.id === item.id);
    if (at >= 0) {
      const old = decksOf(items[at])[0]?.presentationId;
      const now = decksOf(item)[0]?.presentationId;
      if (old && now && old !== now) lost(old, now);
      items = items.map((it, i) => (i === at ? item : it));
    } else {
      const i = after === undefined ? -1 : items.findIndex((it) => it.id === after);
      items.splice(after !== undefined && i < 0 ? items.length : i + 1, 0, item);
    }
    for (const id of deckIdsOf({ items: [item] })) if (!(id in presentations)) replaced.add(id);
  }
  for (const id of take.decks ?? []) {
    if (!(id in running.presentations) || !(id in part.presentations))
      throw new GoLiveRejection('This is not in the service, or it was deleted from the library.');
    lost(id, id);
    replaced.add(id);
  }
  for (const id of replaced) presentations = withDeck(presentations, id, part.presentations[id]!);

  // A file both have stays the running one's, which may be playing, unless a deck that changed uses it.
  const theirs = referencedMediaIds(
    {
      ...part.playlist,
      items: part.playlist.items.filter((it) => decksOf(it).some((d) => replaced.has(d.presentationId))),
    },
    part.presentations,
  );
  const media = { ...part.media, ...running.media };
  for (const id of theirs) if (part.media[id]) media[id] = part.media[id];
  const geoms = byKey((f) => f.hash, running.geoms, part.geoms);
  const prerenders = byKey(
    (r) => `${r.presentationId}|${r.slideId}|${r.key}|${r.size}`,
    running.prerenders,
    part.prerenders,
  ).slice(-PRERENDERS_MAX);
  const prerenderKeys = byKey((k) => k, running.prerenderKeys, part.prerenderKeys).slice(-PRERENDERS_MAX);
  const music = byKey((l) => l.id, running.playlist.music, part.playlist.music);
  const next: ResolvedPlaylist = {
    ...running,
    playlist: { ...running.playlist, items, ...(music.length ? { music } : {}) },
    presentations,
    media,
    fonts: byKey((f) => f.id, running.fonts, part.fonts),
    files: byKey((f) => f.hash, running.files, part.files),
    ...(geoms.length ? { geoms } : {}),
    ...(prerenders.length ? { prerenders } : {}),
    ...(prerenderKeys.length ? { prerenderKeys } : {}),
    manifestId: opts.digest([running.manifestId, part.manifestId, JSON.stringify(take)]),
  };
  const shown = new Set(deckIdsOf(next.playlist));
  const lines = [
    ...(running.degraded ?? []).filter(
      (d) => !d.presentationId || (shown.has(d.presentationId) && !replaced.has(d.presentationId)),
    ),
    ...(part.degraded ?? []).filter((d) => !d.presentationId || replaced.has(d.presentationId)),
    ...problems,
  ].map(({ reason, presentationId, slideId, itemId }) => ({
    reason,
    ...(presentationId ? { presentationId } : {}),
    ...(slideId ? { slideId } : {}),
    ...(itemId ? { itemId } : {}),
  }));
  delete next.degraded;
  if (lines.length) next.degraded = degradedEntries(next, lines);
  return next;
}
