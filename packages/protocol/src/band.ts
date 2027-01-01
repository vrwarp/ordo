import {
  BandChange,
  type BandLive,
  BandRecord,
  BandSync,
  type BandTried,
  BandWord,
  INSTRUMENTS,
  type SongPdf,
} from '@ordo/domain';
import { z } from 'zod';

/** The band's page and the hub (design/44). */
export const BAND_ROUTES = {
  sync: '/band/sync',
  open: '/band/open',
  codes: '/band/codes',
  devices: '/band/devices',
  played: '/band/played',
  records: '/band/records',
  files: '/band/files',
  /** A change of the plan by the band: a key, an order, a note (ALL-13). */
  plan: '/band/plan',
  /** Notifications, for whoever wants them (NEWS-5). */
  push: '/band/push',
  // The live process answers these itself.
  live: '/band/live',
  say: '/band/live/say',
} as const;

const Short = z.string().max(200);
/** What an iPad says of the sets it has (BAND-1): nothing of when somebody practised. */
export const BandHas = z.object({ plan: Short, rev: z.number().int(), ready: z.boolean() });
export type BandHas = z.infer<typeof BandHas>;
export const BandSyncBody = BandSync.extend({
  has: z.array(BandHas).max(100).optional(),
  instrument: z.enum(INSTRUMENTS).optional(),
}).strict();
export type BandSyncBody = z.input<typeof BandSyncBody>;

/** Where a browser wants its notifications sent, as `pushManager.subscribe` gives it. */
export const PushSub = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({
    p256dh: z.string().regex(/^[\w-]{87}=?$/),
    auth: z.string().regex(/^[\w-]{22}(==)?$/),
  }),
});
export type PushSub = z.infer<typeof PushSub>;
/** `sub: null`: not any more. */
export const BandPushBody = z.object({ device: Short, sub: PushSub.nullable() }).strict();

export const BandCodeBody = z
  .object({
    kind: z.enum(['guest', 'shared', 'spare']),
    plan: Short.optional(),
    /** A guest may have the PDFs too. */
    pdfs: z.boolean().optional(),
    name: z.string().trim().max(80).optional(),
  })
  .strict();
export type BandCodeBody = z.infer<typeof BandCodeBody>;
export type BandCode = {
  id: string;
  kind: 'guest' | 'shared' | 'spare';
  plan?: string;
  name: string;
  pdfs: boolean;
  expiresAt: number;
  /** How many devices came in with it. */
  devices: number;
};
/** The answer to making one: `code` is said once. */
export type BandCodeMade = BandCode & { code: string };

export type BandDevice = {
  id: string;
  name: string;
  instrument?: string;
  /** It came in with a code. */
  guest?: boolean;
  last: number;
  has: BandHas[];
};

export type BandPlayedRow = {
  service: string;
  item: string;
  song: string;
  title: string;
  key?: string;
  at: number;
  author?: string;
  ccli?: string;
  streamed?: boolean;
};
export const BandPlayedPut = z.union([
  z.object({ song: Short, at: z.number(), key: z.string().max(20).optional() }).strict(),
  z.object({ service: Short, item: Short, gone: z.literal(true) }).strict(),
]);
export type BandPlayedPut = z.infer<typeof BandPlayedPut>;

/** A PDF or photographs that were tried, as the song keeps them (PDF-2, PDF-3). */
export type BandPaper = Pick<SongPdf, 'ref' | 'bytes' | 'files' | 'ratios' | 'found' | 'key'>;

/** What is left to be decided of a service or a rehearsal (REH-3, AFTER-1). */
export type BandLeft = {
  id: string;
  plan: string;
  name: string;
  at: number;
  rehearsal: boolean;
  played: BandRecord['played'];
  tried: BandTried[];
  /** What a rehearsal skipped (the record's own); settled as `skip:` and the item. */
  skips?: BandRecord['skips'];
  /** The items somebody has kept or let go. */
  settled: string[];
};
export const BandLeftPut = z
  .object({ settled: z.array(Short).max(2000).optional(), rehearsal: z.boolean().optional() })
  .strict();

/** What comes down the stream, one JSON a message. */
export type BandMsg =
  /** The first: everything that was said and still counts, and the key devices of the band know each other by. */
  | { t: 'hello'; hub: number; words: BandWord[]; key?: string }
  | { t: 'words'; words: BandWord[] }
  /** Something in the library or among the notes is new: ask for it. */
  | { t: 'poke' }
  /** Every two seconds: an iPad that hears nothing for five says so (CONN-3). */
  | { t: 'beat'; hub: number }
  /** A church with several rooms: which this stream is of, and what runs in each. An iPad goes with one of them (FOLL-9). */
  | { t: 'rooms'; here: string; rooms: BandRoomInfo[] };
export type BandRoomInfo = {
  id: string;
  name: string;
  /** What runs there now. */
  runs?: { plan?: string; name: string };
};
export const BandSayBody = z.object({ words: z.array(BandWord).max(1000) }).strict();
export type BandSayBody = z.infer<typeof BandSayBody>;

/** A change of a song in a saved plan. */
export const BandChangeBody = BandChange.extend({
  sections: z.array(Short).max(500).nullable().optional(),
  skipped: z.boolean().optional(),
}).strict();
export type BandChangeBody = z.infer<typeof BandChangeBody>;

/** What was tried and is kept, or a key set at the kitchen table: said of a song in a plan, by anyone in the band. */
export const BandPlanBody = z
  .object({
    plan: Short,
    changes: z.array(BandChangeBody).max(200),
  })
  .strict();
/** What was tried while somebody led (LEAD-3): from the iPad that led. */
export const BandRecordBody = z.object({ plan: Short, record: BandRecord }).strict();
