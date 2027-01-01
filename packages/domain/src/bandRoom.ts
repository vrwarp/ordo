import { z } from 'zod';
import type { BandChange, BandLive, BandNext, BandSaid } from './bandLive.ts';
import { BandChange as Change } from './bandLive.ts';

/**
 * What the band says to one another (design/44 §4). Every word has an id and goes every way there is at once: through the
 * hub, and from device to device. Whoever hears one for the first time passes it on; a second copy is nothing new. The hub,
 * Booth and each iPad keep the same words and make the same of them, in whatever order they came, so any of them can be
 * missing.
 */
const Id = z.string().min(1).max(200);
const Said = Change.omit({ item: true }).extend({
  sections: z.array(Id).max(500).nullable().optional(),
  skipped: z.boolean().optional(),
});
const Who = {
  id: Id,
  /** The device that said it; `hub` and `booth:…` are devices too. */
  dev: Id,
  by: z.string().max(200),
  /** When, by a clock that never runs behind what it has heard. */
  c: z.number(),
};
export const BandWord = z.discriminatedUnion('k', [
  /** From now on this device leads through a plan; from whoever led it is taken at once (LEAD-1). */
  z.object({ ...Who, k: z.literal('lead'), plan: Id, run: Id }),
  z.object({ ...Who, k: z.literal('stop'), run: Id }),
  z.object({
    ...Who,
    k: z.literal('go'),
    run: Id,
    item: Id,
    at: z.number().int().min(-1).max(500),
    section: Id.optional(),
  }),
  /** `run`: the plan of the service, or the run of whoever leads. `was`: the same as it was, for the way back. */
  z.object({ ...Who, k: z.literal('change'), run: Id, item: Id, change: Said, was: Said.optional() }),
  /** Whoever runs the service has made a change part of it, or could not. */
  z.object({ ...Who, k: z.literal('took'), of: Id, no: z.string().max(300).optional() }),
  z.object({
    ...Who,
    k: z.literal('next'),
    next: z.object({ song: Id, title: z.string().max(1000), key: z.string().max(20).optional() }).nullable(),
    /** What was played as it was said: it is not the next one of another service. */
    run: z.string().max(200).optional(),
  }),
  /** Where the service is, from whoever runs it. */
  z.object({
    ...Who,
    k: z.literal('live'),
    seq: z.number(),
    live: z.custom<BandLive>((x) => !!x && typeof x === 'object'),
  }),
  /** I am here. Of what somebody practises nothing is said (BAND-1). */
  z.object({
    ...Who,
    k: z.literal('here'),
    instrument: z.string().max(20).optional(),
    turns: z.enum(['band', 'song', 'me']).optional(),
    follows: z.boolean().optional(),
    /** The clock of the last change this device has shown (LIVE-9). */
    upTo: z.number().optional(),
    /** Without the hub it would still hear so many others. */
    links: z.number().int().optional(),
    touched: z.boolean().optional(),
    bye: z.boolean().optional(),
  }),
  /** One half of an introduction of two devices, for `to` alone. */
  z.object({ ...Who, k: z.literal('rtc'), to: Id, half: z.string().max(4000), answer: z.boolean() }),
  /** A song nobody planned that this device lacks, and whoever has it gives it (CONN-6, ADHOC-2). */
  z.object({ ...Who, k: z.literal('want'), song: Id, rev: z.number() }),
  z.object({ ...Who, k: z.literal('song'), song: z.custom<object>((x) => !!x && typeof x === 'object') }),
]);
export type BandWord = z.infer<typeof BandWord>;
type Of<K extends BandWord['k']> = Extract<BandWord, { k: K }>;
/** What a device says; its id, name and time are added. */
export type BandSay = BandWord extends infer W
  ? W extends BandWord
    ? Omit<W, keyof typeof Who>
    : never
  : never;

const KEPT_MS = 12 * 3600_000;
const CHANGES_MOST = 500;
const GOS_MOST = 40;
const AGAIN_MS = 60_000;
const SEEN_MOST = 4000;
/** A computer that runs the same service and is this much later counts, though it has counted fewer steps. */
const LATER_MS = 5000;
export const AWAY_MS = 9000;
const HERE_FORGOTTEN_MS = 12 * 3600_000;

export type BandHereNow = Of<'here'> & { heard: number; touchedAt?: number };
export type BandNow = {
  live: BandLive;
  /** Somebody leads while a service runs: who followed them may stay. */
  led?: BandLive;
  /** Without the hub: the computer that runs the service has not been heard of late, though others may be (FOLL-5). */
  far?: true;
};

const byTime = (a: BandWord, b: BandWord) => a.c - b.c || (a.id < b.id ? -1 : 1);
const newest = <W extends BandWord>(a: W | undefined, b: W): W => (a && byTime(a, b) > 0 ? a : b);
const newerLive = (a: Of<'live'> | undefined, b: Of<'live'>): Of<'live'> => {
  if (!a) return b;
  if (a.live.plan && a.live.plan === b.live.plan && Math.abs(a.c - b.c) < LATER_MS && a.seq !== b.seq)
    return a.seq > b.seq ? a : b;
  return newest(a, b);
};

export class BandRoom {
  private lead?: Of<'lead'> | Of<'stop'>;
  /** The last places anybody led to: which of them count is known once it is known who led. */
  private gos = new Map<string, Of<'go'>>();
  private changes = new Map<string, Of<'change'>>();
  private took = new Map<string, Of<'took'>>();
  private next?: Of<'next'>;
  private live?: Of<'live'>;
  private seen = new Set<string>();
  readonly crew = new Map<string, BandHereNow>();
  /** The latest time anybody named. */
  clock = 0;

  /** The words that are new here: to be passed on. */
  hear(words: readonly BandWord[], now = Date.now()): BandWord[] {
    const fresh: BandWord[] = [];
    // Before any of them is kept: how old one is shows by the newest.
    for (const w of words) this.clock = Math.max(this.clock, w.c);
    for (const w of words) {
      if (this.seen.has(w.id)) continue;
      this.seen.add(w.id);
      this.keep(w, now);
      fresh.push(w);
    }
    if (this.seen.size > SEEN_MOST)
      for (const id of this.seen) {
        if (this.seen.size <= SEEN_MOST / 2) break;
        if (!this.changes.has(id)) this.seen.delete(id);
      }
    return fresh;
  }

  /** The time of the next word said here: after everything that was heard. */
  tick(now: number): number {
    this.clock = Math.max(now, this.clock + 1);
    return this.clock;
  }

  private keep(w: BandWord, now: number): void {
    const was = this.crew.get(w.dev);
    // One that comes late, with all that was said before, does not make its device be there.
    const heard = now - Math.max(0, this.clock - w.c);
    if (was) was.heard = Math.max(was.heard, heard);
    switch (w.k) {
      case 'lead':
      case 'stop':
        this.lead = newest<Of<'lead'> | Of<'stop'>>(this.lead, w);
        return;
      case 'go':
        this.gos.set(w.id, w);
        if (this.gos.size > GOS_MOST) this.gos.delete([...this.gos.values()].sort(byTime)[0]!.id);
        return;
      case 'change':
        this.changes.set(w.id, w);
        if (this.changes.size > CHANGES_MOST) {
          const old = [...this.changes.values()].sort(byTime)[0]!;
          this.changes.delete(old.id);
        }
        return;
      case 'took':
        this.took.set(w.of, w);
        return;
      case 'next':
        this.next = newest(this.next, w);
        return;
      case 'live':
        this.live = newerLive(this.live, w);
        return;
      case 'here': {
        if (was && byTime(was, w) > 0) return;
        if (w.bye) {
          this.crew.delete(w.dev);
          return;
        }
        const touchedAt = w.touched ? now : was?.touchedAt;
        this.crew.set(w.dev, {
          ...w,
          heard: Math.max(heard, was?.heard ?? heard),
          ...(touchedAt ? { touchedAt } : {}),
        });
        return;
      }
      default:
        return;
    }
  }

  /** What somebody who comes in has to know. */
  all(): BandWord[] {
    return [
      ...[this.lead, this.next, this.live].filter((w) => w !== undefined),
      ...this.gos.values(),
      ...this.changes.values(),
      ...this.took.values(),
      ...[...this.crew.values()].map(({ heard: _h, touchedAt: _t, ...w }) => w),
    ];
  }

  /**
   * What matters of the last minute, to be said again: a word that was under way as a link broke is lost otherwise, and
   * whoever has it knows it by its id.
   */
  recent(): BandWord[] {
    const since = this.clock - AGAIN_MS;
    const go = this.lead?.k === 'lead' ? this.placeOf(this.lead) : undefined;
    return [this.lead, go, this.next, ...this.changes.values(), ...this.took.values()].filter(
      (w) => w !== undefined && w.c >= since,
    ) as BandWord[];
  }

  tidy(now = Date.now()): void {
    const old = this.clock - KEPT_MS;
    for (const m of [this.changes, this.took, this.gos] as Map<string, BandWord>[])
      for (const [k, w] of m) if (w.c < old) m.delete(k);
    for (const [k, h] of this.crew) if (now - h.heard > HERE_FORGOTTEN_MS) this.crew.delete(k);
    if (this.lead && this.lead.c < old) this.lead = undefined;
  }

  /** The changes of a run, first to last. */
  changesOf(run: string): Of<'change'>[] {
    return [...this.changes.values()].filter((w) => w.run === run).sort(byTime);
  }
  tookOf(id: string): Of<'took'> | undefined {
    return this.took.get(id);
  }
  /** Those whoever runs the service has not made part of it yet. */
  open(run: string): Of<'change'>[] {
    return this.changesOf(run).filter((w) => !this.took.has(w.id));
  }

  /** What is so now, as far as anybody here has heard. */
  now(at = Date.now()): BandNow {
    const service = this.live?.live;
    const led = this.ledNow(at);
    const runs = service?.from === 'service';
    const main: BandLive = runs ? this.over(service) : (led ?? { items: [] });
    const run = runs ? service.plan : led?.run;
    const last = run ? this.changesOf(run).at(-1) : undefined;
    const playing = main.pos && main.items.find((x) => x.id === main.pos!.item)?.song;
    const next: BandNext | undefined =
      this.next?.next && this.next.next.song !== playing && (!this.next.run || this.next.run === run)
        ? { ...this.next.next, by: this.next.by, dev: this.next.dev, id: this.next.id }
        : undefined;
    return {
      live: {
        ...main,
        ...(next ? { next } : {}),
        ...(last
          ? { said: { by: last.by, dev: last.dev, item: last.item, what: whatOf(last.change), id: last.id } }
          : {}),
      },
      ...(runs && led ? { led } : {}),
      ...(runs && this.far(at) ? { far: true as const } : {}),
    };
  }

  private far(at: number): boolean {
    const dev = this.live?.dev;
    // The hub says of itself whether it is there, to everyone who hears it.
    if (!dev || dev === 'hub') return false;
    return at - (this.crew.get(dev)?.heard ?? 0) > AWAY_MS;
  }

  /** The running service with what was said and is not part of it yet: everybody plays the new key at once. */
  private over(s: BandLive): BandLive {
    const open = s.plan ? this.open(s.plan) : [];
    if (!open.length) return s;
    return { ...s, changed: merged(open) };
  }

  private placeOf(l: Of<'lead'>): Of<'go'> | undefined {
    let pos: Of<'go'> | undefined;
    // What somebody still said who had been relieved does not count.
    for (const g of this.gos.values())
      if (g.run === l.run && (g.dev === l.dev || g.c < l.c)) pos = newest(pos, g);
    return pos;
  }
  private ledNow(at: number): BandLive | undefined {
    const l = this.lead;
    if (l?.k !== 'lead') return undefined;
    const pos = this.placeOf(l);
    const heard = this.crew.get(l.dev)?.heard;
    return {
      from: 'lead',
      plan: l.plan,
      run: l.run,
      rehearsal: true,
      items: [],
      changed: merged(this.changesOf(l.run)),
      ...(pos
        ? { pos: { item: pos.item, at: pos.at, n: pos.c, ...(pos.section ? { section: pos.section } : {}) } }
        : {}),
      lead: {
        id: l.id,
        by: l.by,
        device: l.dev,
        ...(heard !== undefined && at - heard > AWAY_MS ? { away: true as const } : {}),
      },
    };
  }
}

/** One change after the other, by item. */
export function merged(words: readonly Of<'change'>[]): Record<string, BandSaid> {
  const out: Record<string, BandSaid> = {};
  for (const w of words) out[w.item] = { ...out[w.item], ...w.change };
  return out;
}
export const whatOf = (c: object): NonNullable<BandLive['said']>['what'] => {
  const has = (...k: string[]) => k.some((x) => x in c);
  if (has('key')) return 'key';
  if (has('sections', 'rises', 'extra')) return 'order';
  if (has('skipped')) return 'skip';
  return has('note') ? 'note' : 'other';
};
export type { BandChange };
