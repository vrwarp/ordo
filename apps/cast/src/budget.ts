/**
 * The TV's memory (design/46 §7). A Chromecast stops for good when its pictures take too much: it has to be unplugged.
 * So room is asked for before a picture is made; what is spare goes first; and where there is no room the picture is
 * made smaller, or not at all. Pure: it counts bytes and knows no browser.
 */
const MB = 1024 * 1024;

/** What each kind of picture may take, together 96 MB. */
export const SHARES = {
  /** The slide that is up, the next one, and the screen: three at 1920. */
  slides: 24 * MB,
  /** What a slide's build moves, and what lies over a video. */
  pieces: 24 * MB,
  /** Decoded photos. */
  photos: 24 * MB,
  /** The renderer's own: heavy shapes, shadows, outlines of letters. */
  text: 16 * MB,
  /** Copies a transition works on. */
  work: 8 * MB,
} as const;
export type Share = keyof typeof SHARES;

export const bytesOf = (w: number, h: number): number => w * h * 4;

/** Room taken. `close` gives it back, once; `keep`: it is not spare any more. */
export type Hold = { readonly bytes: number; close(): void; keep(): void };
type Held = Hold & { share: Share; letGo?: () => void };

export class Budget {
  private readonly shares: Readonly<Record<Share, number>>;
  /** Oldest first. */
  private readonly held = new Set<Held>();
  private readonly sums = new Map<Share, number>();

  constructor(shares: Readonly<Record<Share, number>> = SHARES) {
    this.shares = shares;
  }

  used(share?: Share): number {
    if (share) return this.sums.get(share) ?? 0;
    let n = 0;
    for (const v of this.sums.values()) n += v;
    return n;
  }

  /**
   * Room for `bytes`, or undefined. `letGo` says that it is spare: it is called when the room is needed for something
   * else, and must close its picture. Nothing is let go of when that would not be enough.
   */
  ask(share: Share, bytes: number, letGo?: () => void): Hold | undefined {
    if (!(bytes >= 0) || bytes > this.free(share)) return undefined;
    for (const h of [...this.held]) {
      if (this.used(share) + bytes <= this.shares[share]) break;
      if (h.share !== share || !h.letGo || !this.held.has(h)) continue;
      const go = h.letGo;
      h.close();
      go();
    }
    const hold: Held = {
      share,
      bytes,
      ...(letGo ? { letGo } : {}),
      keep: () => {
        hold.letGo = undefined;
      },
      close: () => {
        if (this.held.delete(hold)) this.sums.set(share, this.used(share) - bytes);
      },
    };
    this.held.add(hold);
    this.sums.set(share, this.used(share) + bytes);
    return hold;
  }

  /**
   * Room for a picture of `w` x `h`, else for one as large as there is room for, down to `least` of its sides; undefined
   * when there is not even that.
   */
  picture(
    share: Share,
    w: number,
    h: number,
    o: { least?: number; most?: number; letGo?: () => void } = {},
  ): { hold: Hold; w: number; h: number } | undefined {
    const room = Math.min(this.free(share), o.most ?? Number.POSITIVE_INFINITY);
    const k = Math.min(1, Math.sqrt(room / Math.max(1, bytesOf(w, h))));
    if (k < (o.least ?? 1)) return undefined;
    const size =
      k < 1 ? { w: Math.floor(w * k), h: Math.floor(h * k) } : { w: Math.ceil(w), h: Math.ceil(h) };
    if (!(size.w > 0 && size.h > 0)) return undefined;
    const hold = this.ask(share, bytesOf(size.w, size.h), o.letGo);
    return hold && { hold, ...size };
  }

  /** What could be had, with everything spare let go of. */
  private free(share: Share): number {
    let kept = 0;
    for (const h of this.held) if (h.share === share && !h.letGo) kept += h.bytes;
    return this.shares[share] - kept;
  }
}
