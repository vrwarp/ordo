import { z } from 'zod';
import type { BandSong, PlannedSong, SongItem } from './band.ts';
import { bandSong, orderIds, orderText, planSong } from './band.ts';
import { isTitleSectionId } from './lyrics.ts';
import type { LiveState } from './live.ts';
import { decksOf, mapDecks } from './playlistDecks.ts';
import type { Id, Playlist, PlaylistItem, Presentation } from './schemas.ts';
import { ItemBand } from './schemas.ts';
import { isUnread } from './unreadDecks.ts';

/**
 * Where the band is (design/44 §4): the running service in the few words a chart needs. The hub sends it to iPads
 * whenever it changes, and an iPad that hears Booth's computer instead makes the same of what it hears. A leader who
 * leads without a service (LEAD-1) is told the same way.
 */
export type BandItem = {
  id: string;
  title: string;
  /** A song: its id and the version the service has. */
  song?: string;
  rev?: number;
  sections?: string[];
  band?: ItemBand;
  skipped?: true;
};
export type BandPos = {
  item: string;
  /** The place in the order; -1: the song has begun, and none of its sections yet. */
  at: number;
  /** The section, also when it is outside the order. */
  section?: string;
  /** The booth has taken the words away. */
  blank?: true;
  /** Counts up with everything the booth puts on, also the same thing again. */
  n: number;
};
export type BandSaid = Omit<BandChange, 'item'> & { sections?: string[] | null; skipped?: boolean };
/** `dev`: the device that said it, as its word has it. Names are for reading: several of the band can have the same one. */
export type BandNext = { song: string; title: string; key?: string; by?: string; dev?: string; id: string };
/** Who leads. */
export type BandLead = {
  id: string;
  by: string;
  device: string;
  /** Nothing was heard of their iPad for some seconds. */
  away?: true;
};
export type BandLive = {
  /** `service`: the booth; `lead`: somebody leads without one. */
  from?: 'service' | 'lead';
  /** The plan it runs. */
  plan?: string;
  name?: string;
  /** Of whoever leads: another one for each time somebody begins. A service is known by its plan. */
  run?: string;
  rehearsal?: true;
  items: BandItem[];
  /** What was said for everyone and is not in `items` or the plan yet, by item (LIVE-1, LEAD-3). */
  changed?: Record<string, BandSaid>;
  pos?: BandPos;
  lead?: BandLead;
  /** The last change for everyone, for "Leah set A" and its way back (ALL-13). */
  said?: {
    by: string;
    dev?: string;
    item: string;
    what: 'key' | 'order' | 'note' | 'skip' | 'other';
    id: string;
  };
  next?: BandNext;
};

const itemOf = (it: PlaylistItem, decks: Readonly<Record<Id, Presentation>>, title: string): BandItem => {
  const d = it.kind === 'presentation' ? decks[it.presentationId] : undefined;
  const song = d?.kind === 'song' && it.kind === 'presentation';
  return {
    id: it.id,
    title: d?.title ?? title,
    ...(song ? { song: d.id, rev: d.rev, sections: orderIds(songOf(d), it as SongItem) } : {}),
    ...(song && (it as SongItem).band ? { band: (it as SongItem).band } : {}),
    ...('skipped' in it && it.skipped ? { skipped: true as const } : {}),
  };
};

const songs = new WeakMap<Presentation, BandSong>();
/** `bandSong`, made once of each version: a running service asks at every slide. */
export function songOf(p: Presentation): BandSong {
  let s = songs.get(p);
  if (!s) songs.set(p, (s = bandSong(p)));
  return s;
}

/** The band's view of a live state. */
export function bandLiveOf(s: LiveState): BandLive {
  const r = s.resolved;
  if (s.mode !== 'live' || !r) return { items: [] };
  const items = r.playlist.items
    .filter((it) => it.kind !== 'header')
    .map((it) =>
      itemOf(it, r.presentations, r.media[(it as { mediaId?: string }).mediaId ?? '']?.name ?? ''),
    );
  return {
    from: 'service',
    plan: r.playlist.id,
    name: r.playlist.name,
    ...(s.rehearsal ? { rehearsal: true as const } : {}),
    items,
    ...(s.live === undefined ? {} : { pos: posOf(s, items) }),
  };
}

function posOf(s: LiveState, items: readonly BandItem[]): BandPos | undefined {
  const cue = s.cues[s.live!];
  if (!cue) return undefined;
  const base = { item: cue.itemId, n: s.layers.slide.seq };
  const it = items.find((x) => x.id === cue.itemId);
  if (!it?.sections) return { ...base, at: -1 };
  const blank = s.black || s.blankText || s.blackout || s.props.logo || !s.layers.slide.content;
  const at = cue.sectionId ? placeOf(s, cue.itemId, cue.arrangementPos ?? 0, cue.sectionId, it) : -1;
  const deck = s.resolved!.presentations[it.song!]!;
  const bandOnly = (id: string | undefined) =>
    !!id &&
    (!!it.band?.extra?.some((x) => x.id === id) ||
      !!songOf(deck).sections.find((x) => x.id === id && x.band));
  // The words went, and what comes next is the band's alone (FOLL-5).
  if (blank && bandOnly(it.sections[at + 1]))
    return { ...base, at: at + 1, section: it.sections[at + 1], blank: true };
  return {
    ...base,
    at,
    ...(cue.sectionId && !isTitleSectionId(cue.sectionId) ? { section: cue.sectionId } : {}),
    ...(blank ? { blank: true as const } : {}),
  };
}

/** The place in the band's order of a cue's, which counts the sections that have slides or are the title. */
function placeOf(s: LiveState, item: string, pos: number, section: string, it: BandItem): number {
  // The how-manieth time this section is up, by the cues of the item: the same in both orders.
  let nth = 0;
  let last = -1;
  for (const c of s.cues) {
    if (c.itemId !== item || c.sectionId !== section || c.arrangementPos === last) continue;
    last = c.arrangementPos ?? -1;
    nth++;
    if (last === pos) break;
  }
  let seen = 0;
  return it.sections!.findIndex((id) => id === section && ++seen === nth);
}

/** A change of a song for everybody in the running service (LIVE-1); `null` takes what was changed away. */
export const BandChange = z
  .object({
    item: z.string().max(200),
    key: z.string().max(20).nullable().optional(),
    tempo: z.number().min(0).max(10_000).nullable().optional(),
    note: z.string().max(1000).nullable().optional(),
    rises: ItemBand.shape.rises.nullable().optional(),
    extra: ItemBand.shape.extra.nullable().optional(),
    charts: ItemBand.shape.charts.nullable().optional(),
  })
  .strict();
export type BandChange = z.infer<typeof BandChange>;

/** What a plan says of a song after a change of it; undefined: nothing any more. */
export function changedBand(b: ItemBand | undefined, c: Omit<BandChange, 'item'>): ItemBand | undefined {
  const out: Record<string, unknown> = { ...b };
  for (const [k, v] of Object.entries(c)) {
    if (v === undefined || k === 'item') continue;
    if (v === null || v === '') delete out[k];
    else out[k] = v;
  }
  return Object.keys(out).length ? (out as ItemBand) : undefined;
}

/** A song that was on the screens: kept for good, unlike the record of its service (PLAN-6). */
export const BandPlayed = z.object({
  item: z.string().max(200),
  song: z.string().max(200),
  title: z.string().max(1000),
  key: z.string().max(20).optional(),
  at: z.number(),
});
export type BandPlayed = z.infer<typeof BandPlayed>;
/** What was tried in a rehearsal or was different in a service (REH-3, AFTER-1). */
export const BandTried = z.object({
  item: z.string().max(200),
  song: z.string().max(200),
  title: z.string().max(1000),
  key: z.object({ was: z.string().max(20).optional(), now: z.string().max(20).optional() }).optional(),
  order: z
    .object({
      was: z.string().max(4000),
      now: z.string().max(4000),
      sections: z.array(z.string().max(200)).max(500),
      rises: ItemBand.shape.rises,
    })
    .optional(),
  note: z.string().max(1000).optional(),
  extra: ItemBand.shape.extra,
});
export type BandTried = z.infer<typeof BandTried>;
const SlideIds = z.array(z.string().max(200)).max(10_000).optional();
/**
 * What a rehearsal skipped, or took back in, of an item of any kind. Only what differs from the plan is said, so that it
 * can be kept beside what others have changed since.
 */
export const BandSkip = z.object({
  item: z.string().max(200),
  skipped: z.boolean().optional(),
  /** By deck: the item's own, or an entry of a loop. */
  slides: z
    .array(z.object({ deck: z.string().max(200), skipped: SlideIds, shown: SlideIds }))
    .max(10_000)
    .optional(),
});
export type BandSkip = z.infer<typeof BandSkip>;
export const BandRecord = z.object({
  rehearsal: z.literal(true).optional(),
  played: z.array(BandPlayed).max(1000),
  tried: z.array(BandTried).max(1000),
  /** Of a rehearsal alone: a service keeps them by itself (ADR 0015). Absent in a record from before this. */
  skips: z.array(BandSkip).max(10_000).optional(),
});
export type BandRecord = z.infer<typeof BandRecord>;

/** What differs for the band between a plan as it was and as it is. */
export function triedOf(
  was: Pick<Playlist, 'items'> | undefined,
  now: Pick<Playlist, 'items'>,
  songOfId: (id: Id) => BandSong | undefined,
): BandTried[] {
  const old = new Map((was?.items ?? []).map((it) => [it.id, it]));
  return now.items.flatMap((it) => {
    const before = old.get(it.id);
    if (it.kind !== 'presentation' || before?.kind !== 'presentation' || before === it) return [];
    const d = songOfId(it.presentationId);
    if (!d || before.presentationId !== it.presentationId) return [];
    const [a, b] = [planSong(before, d), planSong(it, d)];
    const order = orderText(a) !== orderText(b);
    const out: BandTried = {
      item: it.id,
      song: d.id,
      title: d.title,
      ...(a.key !== b.key ? { key: { was: a.key, now: b.key } } : {}),
      ...(order
        ? {
            order: {
              was: orderText(a),
              now: orderText(b),
              sections: b.steps.map((s) => s.section),
              ...(it.band?.rises ? { rises: it.band.rises } : {}),
            },
          }
        : {}),
      ...(a.note !== b.note && b.note ? { note: b.note } : {}),
      ...(it.band?.extra && it.band.extra !== before.band?.extra ? { extra: it.band.extra } : {}),
    };
    return out.key || out.order || out.note || out.extra ? [out] : [];
  });
}

/** The items, and the slides of their decks, that are skipped in `now` and not in `was`, or the other way around. */
export function skipsOf(was: Pick<Playlist, 'items'> | undefined, now: Pick<Playlist, 'items'>): BandSkip[] {
  const old = new Map((was?.items ?? []).map((it) => [it.id, it]));
  return now.items.flatMap((it) => {
    const before = old.get(it.id);
    if (!before || before === it) return [];
    const slides = decksOf(it).flatMap((d) => {
      const b = decksOf(before).find((x) => x.id === d.id);
      if (b?.presentationId !== d.presentationId) return [];
      const [from, to] = [b.hiddenSlides ?? [], d.hiddenSlides ?? []];
      const skipped = to.filter((id) => !from.includes(id));
      const shown = from.filter((id) => !to.includes(id));
      if (!skipped.length && !shown.length) return [];
      return [{ deck: d.id, ...(skipped.length ? { skipped } : {}), ...(shown.length ? { shown } : {}) }];
    });
    const item = !!it.skipped !== !!before.skipped;
    if (!item && !slides.length) return [];
    return [
      { item: it.id, ...(item ? { skipped: !!it.skipped } : {}), ...(slides.length ? { slides } : {}) },
    ];
  });
}
/** `p` with what a rehearsal skipped; the same playlist when it says so already, or has the item no more. */
export function withSkip<T extends Pick<Playlist, 'items'>>(p: T, s: BandSkip): T {
  let changed = false;
  const items = p.items.map((it) => {
    if (it.id !== s.item) return it;
    let next = it;
    if (s.skipped !== undefined && !!it.skipped !== s.skipped) {
      next = { ...it, skipped: true } as PlaylistItem;
      if (!s.skipped) delete next.skipped;
    }
    next = mapDecks(next, (d) => {
      const c = s.slides?.find((x) => x.deck === d.id);
      const was = d.hiddenSlides ?? [];
      const now = [
        ...was.filter((id) => !c?.shown?.includes(id)),
        ...(c?.skipped ?? []).filter((id) => !was.includes(id)),
      ];
      if (now.length === was.length && now.every((id, i) => id === was[i])) return d;
      const out = { ...d, hiddenSlides: now.length ? now : undefined };
      if (!now.length) delete out.hiddenSlides;
      return out;
    })!;
    if (next !== it) changed = true;
    return next;
  });
  return changed ? { ...p, items } : p;
}

/** What was played, with the names and keys the record had to leave out; what is no song is none. */
export const playedSongs = (
  played: readonly BandPlayed[],
  deck: (id: Id) => Pick<Presentation, 'kind' | 'title' | 'meta'> | undefined,
): BandPlayed[] =>
  played.flatMap((p) => {
    if (p.title) return [p];
    const d = deck(p.song);
    const key = p.key ?? d?.meta.key;
    return d?.kind === 'song' ? [{ ...p, title: d.title, ...(key ? { key } : {}) }] : [];
  });

/** The record of a service for the band. `was`: its plan as it went live. */
export function bandRecordOf(s: LiveState, was: Pick<Playlist, 'items'> | undefined): BandRecord {
  const r = s.resolved;
  if (!r) return { played: [], tried: [] };
  const items = new Map(r.playlist.items.map((it) => [it.id, it]));
  const old = new Map((was?.items ?? []).map((it) => [it.id, it]));
  const skips = s.rehearsal ? skipsOf(was, r.playlist) : [];
  return {
    ...(s.rehearsal ? { rehearsal: true as const } : {}),
    // Of a rehearsal as well: it counts if somebody says that it was the service after all (REH-4).
    played: (s.played ?? []).flatMap((p) => {
      const it = items.get(p.item) ?? old.get(p.item);
      const own = it?.kind === 'presentation' ? it.band?.key : undefined;
      // The hub has read no deck for this: whoever keeps the record knows the song (`playedSongs`).
      if (isUnread(r.presentations, p.song))
        return [{ item: p.item, song: p.song, title: '', ...(own ? { key: own } : {}), at: p.at }];
      const d = r.presentations[p.song];
      if (d?.kind !== 'song') return [];
      const key = own || d.meta.key;
      return [{ item: p.item, song: p.song, title: d.title, ...(key ? { key } : {}), at: p.at }];
    }),
    tried: triedOf(was, r.playlist, (id) => {
      const d = r.presentations[id];
      return d?.kind === 'song' ? songOf(d) : undefined;
    }),
    ...(skips.length ? { skips } : {}),
  };
}

/** An item with what somebody said of it. */
export function withSaid<T extends { id: string }>(it: T, c: BandSaid): T {
  const { sections, skipped, ...said } = c;
  const { band, sections: order, skipped: out, ...rest } = it as unknown as SongItem;
  const now = changedBand(band, said as Omit<BandChange, 'item'>);
  const next = sections === undefined ? order : (sections ?? undefined);
  return {
    ...rest,
    ...(now ? { band: now } : {}),
    ...(next ? { sections: next } : {}),
    ...((skipped ?? out) ? { skipped: true } : {}),
  } as unknown as T;
}
/** What a change changes, as it is before it. */
export function wasOf(it: SongItem, c: BandSaid): BandSaid {
  const band = (it.band ?? {}) as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(c)
      .filter((k) => k !== 'item')
      .map((k) => [
        k,
        k === 'sections' ? (it.sections ?? null) : k === 'skipped' ? !!it.skipped : (band[k] ?? null),
      ]),
  ) as BandSaid;
}
export function saidText(song: Pick<PlannedSong, 'title' | 'key' | 'usual'>, c: BandSaid): string {
  if (c.key !== undefined) return `${song.title} in ${c.key ?? song.usual ?? 'its own key'}`;
  if (c.skipped !== undefined) return c.skipped ? `${song.title} is left out` : `${song.title} is back in`;
  if (c.sections !== undefined || c.rises !== undefined || c.extra !== undefined)
    return `${song.title} in a new order`;
  if (c.note !== undefined) return c.note ? `${song.title}: “${c.note}”` : `${song.title}: the note is gone`;
  return `${song.title} has changed`;
}
export const backText = (was: BandSaid, song: Pick<PlannedSong, 'usual' | 'key'>): string =>
  was.key ? `Back to ${was.key}` : was.key === null && song.usual ? `Back to ${song.usual}` : 'Undo';
