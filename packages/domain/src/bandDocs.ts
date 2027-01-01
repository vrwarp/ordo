import { z } from 'zod';
import type { BandSong } from './band.ts';
import { type PlaylistBand, PdfMark, type SongPdf, ToldSong } from './schemas.ts';
import type { Playlist } from './schemas.ts';
import type { SongItem } from './band.ts';

/**
 * What people keep beside the songs and the plans (design/44 §3): how somebody reads their charts, a note at a section, a
 * mark on a PDF, "wrong here". Each is a small document with an owner: a person, or everybody. They are made on an iPad
 * that may have no connection, go to the hub when there is one, and come back to every device of whoever may see them.
 */

export const INSTRUMENTS = ['guitar', 'keys', 'bass', 'vocals', 'drums', 'two'] as const;
export type Instrument = (typeof INSTRUMENTS)[number];
const opt = <T extends z.ZodType>(t: T) => t.optional().catch(undefined);

/** How a person reads (VIEW-1, TURN-2, FOLL-2). */
export const BandMe = z.object({
  instrument: opt(z.enum(INSTRUMENTS)),
  show: opt(z.enum(['letters', 'numbers', 'words'])),
  size: opt(z.number().min(0.5).max(3)),
  columns: opt(z.union([z.literal(1), z.literal(2)])),
  layout: opt(z.enum(['pages', 'scroll'])),
  half: opt(z.boolean()),
  theme: opt(z.enum(['light', 'dark'])),
  /** Only the order and the notes: a drummer's sheet. */
  brief: opt(z.boolean()),
  folded: opt(z.boolean()),
  lang: opt(z.enum(['both', 'han', 'other'])),
  turns: opt(z.enum(['band', 'song', 'me'])),
  /** The pedal's two switches, and whether it stays inside the section. */
  pedal: opt(
    z.object({
      swap: opt(z.boolean()),
      within: opt(z.boolean()),
      none: opt(z.boolean()),
    }),
  ),
});
export type BandMe = z.infer<typeof BandMe>;

/** Where each instrument starts. */
export const startsWith: Record<Instrument, BandMe> = {
  guitar: { instrument: 'guitar', show: 'letters', size: 1, columns: 2, layout: 'pages' },
  keys: { instrument: 'keys', show: 'letters', size: 1, columns: 2, layout: 'pages' },
  bass: { instrument: 'bass', show: 'numbers', size: 1.1, columns: 2, layout: 'pages' },
  vocals: { instrument: 'vocals', show: 'words', size: 1.25, columns: 1, layout: 'scroll' },
  drums: { instrument: 'drums', show: 'letters', size: 1.1, columns: 1, layout: 'pages', brief: true },
  two: { instrument: 'two', show: 'letters', size: 1.6, columns: 1, layout: 'scroll' },
};

/** What a person keeps of one song (VIEW-2, PRAC-2). */
export const BandMine = z.object({
  capo: opt(z.number().int().min(0).max(11)),
  /** The key they read in, whatever is played. */
  read: opt(z.string().max(20)),
  /** 'chart', or the id of the PDF that opens. */
  open: opt(z.string().max(200)),
  /** Tapped by this person for a song that has no tempo yet (PRAC-6). */
  tempo: opt(z.number().int().min(20).max(400)),
});
export type BandMine = z.infer<typeof BandMine>;
export const BandNote = z.object({
  song: z.string().max(200),
  section: z.string().max(200),
  /** The how-manieth time; absent: every time. */
  nth: opt(z.number().int().min(1).max(99)),
  text: z.string().min(1).max(300),
  /** It ends with this plan; absent: it is the song's (NOTE-3). */
  plan: opt(z.string().max(200)),
  /** The section's name when it was written, for when the section goes. */
  label: opt(z.string().max(200)),
});
export type BandNote = z.infer<typeof BandNote>;
export const BandWrong = z.object({
  song: z.string().max(200),
  section: z.string().max(200),
  line: z.number().int().min(0).max(2000),
  /** The chord that is wrong, or nothing: the line. */
  chord: opt(z.string().max(60)),
  words: z.string().max(300),
  plan: opt(z.string().max(200)),
});
export type BandWrong = z.infer<typeof BandWrong>;
/** What somebody last saw of a plan (NEWS-3), and which of its changed songs they have opened. */
export const BandSeen = z.object({
  at: z.number(),
  songs: z.array(ToldSong).max(500),
  opened: opt(z.array(z.string().max(200)).max(500)),
});
export type BandSeen = z.infer<typeof BandSeen>;
export const BandMarks = z.object({ song: z.string().max(200), marks: z.array(PdfMark).max(500) });
export type BandMarks = z.infer<typeof BandMarks>;

/** What the band's page says to somebody new (GUEST-3): the Wi-Fi that reaches ordo. */
export const BandHouse = z.object({
  wifi: opt(z.object({ name: z.string().max(100), code: z.string().max(100) })),
});
export type BandHouse = z.infer<typeof BandHouse>;

const DATA = {
  house: BandHouse,
  me: BandMe,
  mine: BandMine,
  note: BandNote,
  wrong: BandWrong,
  seen: BandSeen,
  marks: BandMarks,
} as const;
export type BandKind = keyof typeof DATA;
export const BAND_KINDS = Object.keys(DATA) as BandKind[];
export type BandData = { [K in BandKind]: z.infer<(typeof DATA)[K]> };

/** `all`: everybody's; `me`: whoever is signed in, and nobody else sees it, admins included. */
export const BandWho = z.enum(['me', 'all']);
export type BandWho = z.infer<typeof BandWho>;
export const BandDoc = z.object({
  kind: z.enum(BAND_KINDS as [BandKind, ...BandKind[]]),
  id: z.string().regex(/^[\w:.-]{1,200}$/),
  who: BandWho,
  rev: z.number().int().min(0),
  at: z.number(),
  by: z.string().max(200).optional(),
  data: z.unknown(),
  /** It was taken back. */
  gone: z.boolean().optional(),
});
export type BandDoc = z.infer<typeof BandDoc>;
/** A change made on a device: `base` is the version it was made from, 0 for a new one. */
export const BandPut = BandDoc.pick({ kind: true, id: true, who: true, data: true, gone: true }).extend({
  base: z.number().int().min(0),
});
export type BandPut = z.infer<typeof BandPut>;

/** The data of a document, or undefined when it is not what its kind has. */
export function dataOf<K extends BandKind>(
  d: { kind: string; data?: unknown },
  kind: K,
): BandData[K] | undefined {
  if (d.kind !== kind) return undefined;
  const r = DATA[kind].safeParse(d.data);
  return r.success ? (r.data as BandData[K]) : undefined;
}
export const goodData = (d: Pick<BandPut, 'kind' | 'data' | 'gone'>): boolean =>
  !!d.gone || DATA[d.kind].safeParse(d.data).success;

/** Who may write what (prd/16 ALL-13): anyone in the band everything, for everyone too; a guest only for themselves. */
export const mayPut = (p: Pick<BandPut, 'kind' | 'who'>, o: { guest: boolean }): boolean =>
  p.who === 'me'
    ? p.kind !== 'wrong'
    : !o.guest && (p.kind === 'note' || p.kind === 'wrong' || p.kind === 'marks' || p.kind === 'house');

/**
 * What a change makes of what is there. A note that was changed elsewhere meanwhile stays, and the newcomer stands beside
 * it (NOTE-4); of the rest the last one counts. The same change sent again does nothing.
 */
export function putDoc(
  was: BandDoc | undefined,
  p: BandPut,
  o: { at: number; by?: string; freeId: () => string },
): BandDoc | undefined {
  const next = (id: string, rev: number): BandDoc => ({
    kind: p.kind,
    id,
    who: p.who,
    rev,
    at: o.at,
    ...(o.by ? { by: o.by } : {}),
    data: p.gone ? null : p.data,
    ...(p.gone ? { gone: true } : {}),
  });
  if (!was) return p.gone ? undefined : next(p.id, 1);
  if (JSON.stringify(was.data) === JSON.stringify(p.gone ? null : p.data) && !!was.gone === !!p.gone)
    return undefined;
  if (p.kind === 'note' && was.rev !== p.base && !p.gone && !was.gone) return next(o.freeId(), 1);
  // Taken back here, and written anew there before anybody knew: what was written stays.
  if (p.kind === 'note' && was.rev !== p.base && p.gone) return undefined;
  return next(p.id, was.rev + 1);
}

// ---- what an iPad gets ----

/** A plan without what is not the band's. */
export type BandPlan = {
  id: string;
  rev: number;
  name: string;
  serviceDate?: string;
  serviceTime?: string;
  band?: Omit<PlaylistBand, 'maybe'>;
  items: (SongItem | { id: string; kind: 'other'; title: string })[];
};
export function bandPlan(p: Playlist, titleOf: (it: Playlist['items'][number]) => string | null): BandPlan {
  const { maybe: _m, ...band } = p.band ?? {};
  return {
    id: p.id,
    rev: p.rev,
    name: p.name,
    ...(p.serviceDate ? { serviceDate: p.serviceDate } : {}),
    ...(p.serviceTime ? { serviceTime: p.serviceTime } : {}),
    ...(Object.keys(band).length ? { band } : {}),
    items: p.items.flatMap((it): BandPlan['items'] => {
      const title = titleOf(it);
      if (title === null) return it.kind === 'presentation' ? [it] : [];
      return [{ id: it.id, kind: 'other' as const, title }];
    }),
  };
}

export type LastPlayed = { last: number; key?: string; year: number };
export type BandWhoAmI = {
  id: string;
  name: string;
  /** They may prepare songs and plans in Booth. What the band does, everyone in it may (ALL-13). */
  books?: boolean;
  /** When the sign-in ends. */
  until?: number;
  /** With the church's PIN. */
  pin?: boolean;
  /** `until` moves on for as long as ordo is used. */
  slides?: boolean;
  /** One set, without an account (GUEST-1). */
  guest?: boolean;
  /** Somebody else's sign-in, for today (SPARE-1). */
  spare?: boolean;
  /** A device of the church, without a person (SET-8). */
  shared?: boolean;
};
export const BandSync = z.object({
  /** The songs the device has, by id, with their versions. */
  songs: z.record(z.string().max(200), z.number().int()).default({}),
  put: z.array(BandPut).max(500).default([]),
  /** This iPad: a name for itself that stays. */
  device: z.string().max(64).optional(),
});
export type BandSync = z.infer<typeof BandSync>;
export type BandBundle = {
  at: number;
  me: BandWhoAmI;
  /** Those that are new to the device. */
  songs: BandSong[];
  /** The ids of all there are. */
  has: string[];
  plans: BandPlan[];
  docs: BandDoc[];
  played: Record<string, LastPlayed>;
  /** Changes that were refused, by kind and id. */
  refused?: string[];
};

/** Every file a song's PDFs need on a device. */
export const pdfFiles = (pdfs: readonly SongPdf[] | undefined): string[] =>
  (pdfs ?? []).flatMap((p) => p.files);

/** The plans to have on a device: those to come, and the last one until its day is over. */
export function currentPlans<P extends { id: string; serviceDate?: string }>(
  plans: readonly P[],
  today: string,
): P[] {
  return plans
    .filter((p) => p.serviceDate && p.serviceDate >= today)
    .sort((a, b) => a.serviceDate!.localeCompare(b.serviceDate!));
}
