/**
 * Who has which slide of a deck open for editing (design/31 W4 "Slide locks"). A courtesy, kept in memory: it
 * keeps two people out of one slide, and nothing depends on it being right, since a save that meets another keeps
 * both versions (`keepBoth`, operator). A hub restart frees every slide. Clients ask over HTTP, in the library
 * process, so the live service's socket carries none of it. Pure but for its clock.
 */

/** A holder not heard from for this long loses its slides. */
export const LOCK_GRACE_MS = 60_000;
/** An editor not heard from for this long is shown as offline. */
export const OFFLINE_MS = 9_000;
/** An ask nobody answered goes. */
const ASK_MS = 60_000;
/** How long a taken slide waits for the last changes of the one who had it. */
const SETTLE_MS = 5_000;
const MAX_EDITORS = 50;
const MAX_DECKS = 2_000;

export type EditingReq = {
  /** The page's id, made at its start. */
  client: string;
  /** What others call this person. */
  name: string;
  /** The slide this page edits; null: none. */
  holds: string | null;
  /** Take the slide even though someone holds it. */
  take?: boolean;
  /** Ask the holder of this slide for it. */
  ask?: string;
  /** Give the held slide to this client. */
  handTo?: string;
  /** Keep the slide: the ask of this client is declined. */
  decline?: string;
  /** The page is going away. */
  leave?: boolean;
  /** The page this one replaced in its tab (a reload): it is gone, though its goodbye may never have come. */
  was?: string;
};

export type EditingRes = {
  /** The slide this client holds after the request; null when it was refused or asked for none. */
  holds: string | null;
  /** Everyone else in the deck. */
  others: { client: string; name: string; slideId?: string; offline?: true }[];
  /** Who asks for the slide this client holds. */
  asks: { client: string; name: string }[];
  /** A slide this client held and someone took, told until this client asks for another. */
  lost?: { slideId: string; by: string };
  /** This client's ask was declined. */
  declined?: true;
  /** The slide was taken from someone who has not answered since: their last words may still be on the way. */
  settling?: true;
};

/** Who an editor is to the access rule: a person's id, or null for a PIN. */
export type EditorWho = string | null;

type Editor = {
  name: string;
  who: EditorWho;
  slide?: string;
  seen: number;
  lost?: { slideId: string; by: string; at: number };
  declined?: boolean;
  /** Took its slide from this client at that time. */
  tookFrom?: { client: string; at: number };
};

export class Editing {
  private decks = new Map<
    string,
    { editors: Map<string, Editor>; asks: Map<string, { slide: string; at: number }> }
  >();
  private now: () => number;
  constructor(now: () => number = () => Date.now()) {
    this.now = now;
  }

  /**
   * `who` asks; `mayEdit`: may that editor still change the deck? One who may not any more is gone at once, without the
   * minute of grace: that is for a lost connection, whose changes may still come, and none can come from them.
   */
  handle(
    deck: string,
    r: EditingReq,
    who: EditorWho = null,
    mayEdit: (who: EditorWho) => boolean = () => true,
  ): EditingRes {
    const now = this.now();
    let d = this.decks.get(deck);
    if (!d) {
      if (this.decks.size >= MAX_DECKS) this.sweep(now);
      d = { editors: new Map(), asks: new Map() };
      this.decks.set(deck, d);
    }
    for (const [id, e] of d.editors)
      if (now - e.seen > LOCK_GRACE_MS || (id !== r.client && !mayEdit(e.who))) d.editors.delete(id);
    for (const [id, a] of d.asks) if (now - a.at > ASK_MS || !d.editors.has(id)) d.asks.delete(id);
    if (r.leave) {
      d.editors.delete(r.client);
      d.asks.delete(r.client);
      if (!d.editors.size) this.decks.delete(deck);
      return { holds: null, others: [], asks: [] };
    }
    if (r.was && r.was !== r.client) {
      d.editors.delete(r.was);
      d.asks.delete(r.was);
    }
    let me = d.editors.get(r.client);
    if (!me) {
      if (d.editors.size >= MAX_EDITORS)
        return { holds: null, others: this.list(d.editors, r.client, now), asks: [] };
      me = { name: r.name, who, seen: now };
      d.editors.set(r.client, me);
    }
    me.name = r.name;
    me.who = who;
    me.seen = now;
    // Whoever lost a slide hears it in one answer and saves; asking without that slide says it is done.
    for (const e of d.editors.values())
      if (e.tookFrom?.client === r.client && r.holds !== e.slide) e.tookFrom = undefined;

    if (r.handTo && me.slide) {
      const to = d.editors.get(r.handTo);
      const ask = d.asks.get(r.handTo);
      if (to && ask?.slide === me.slide) {
        to.slide = me.slide;
        to.tookFrom = undefined;
        d.asks.delete(r.handTo);
        me.slide = undefined;
      }
    }
    if (r.decline && me.slide && d.asks.get(r.decline)?.slide === me.slide) {
      d.asks.delete(r.decline);
      const who = d.editors.get(r.decline);
      if (who) who.declined = true;
    }

    // Handing over and asking for the same slide again in one breath is a page that has not heard yet.
    if (!r.handTo) {
      if (r.holds === null) {
        // A slide handed to this client since it last spoke stays its own until it says otherwise.
        if (me.slide && !(r.ask && r.ask === me.slide)) me.slide = undefined;
      } else if (r.holds !== me.slide) {
        const owner = [...d.editors].find(([id, e]) => id !== r.client && e.slide === r.holds);
        if (!owner) {
          me.slide = r.holds;
          me.lost = undefined;
          me.tookFrom = undefined;
        } else if (r.take) {
          owner[1].slide = undefined;
          owner[1].lost = { slideId: r.holds, by: r.name, at: now };
          me.slide = r.holds;
          me.lost = undefined;
          me.tookFrom = { client: owner[0], at: now };
          for (const [id, a] of d.asks) if (a.slide === r.holds) d.asks.delete(id);
        } else {
          me.slide = undefined;
        }
      }
    }
    if (r.ask) {
      if (me.slide !== r.ask) {
        if (!me.declined) d.asks.set(r.client, { slide: r.ask, at: d.asks.get(r.client)?.at ?? now });
      }
    } else {
      d.asks.delete(r.client);
      me.declined = false;
    }
    if (me.slide) d.asks.delete(r.client);

    const settling = !!me.tookFrom && d.editors.has(me.tookFrom.client) && now - me.tookFrom.at < SETTLE_MS;
    const asks = me.slide
      ? [...d.asks].flatMap(([id, a]) =>
          a.slide === me.slide && d.editors.has(id) ? [{ client: id, name: d.editors.get(id)!.name }] : [],
        )
      : [];
    return {
      holds: me.slide ?? null,
      others: this.list(d.editors, r.client, now),
      asks,
      ...(me.lost ? { lost: { slideId: me.lost.slideId, by: me.lost.by } } : {}),
      ...(me.declined ? { declined: true as const } : {}),
      ...(settling ? { settling: true as const } : {}),
    };
  }

  /** Whether another page than `client` has the deck open, or may still have it: one not heard from for a while counts. */
  openElsewhere(deck: string, client: string): boolean {
    const now = this.now();
    return [...(this.decks.get(deck)?.editors ?? [])].some(
      ([id, e]) => id !== client && now - e.seen <= LOCK_GRACE_MS,
    );
  }

  private list(editors: Map<string, Editor>, but: string, now: number): EditingRes['others'] {
    return [...editors]
      .filter(([id]) => id !== but)
      .map(([client, e]) => ({
        client,
        name: e.name,
        ...(e.slide ? { slideId: e.slide } : {}),
        ...(now - e.seen > OFFLINE_MS ? { offline: true as const } : {}),
      }));
  }

  private sweep(now: number): void {
    for (const [id, d] of this.decks)
      if ([...d.editors.values()].every((e) => now - e.seen > LOCK_GRACE_MS)) this.decks.delete(id);
  }
}
