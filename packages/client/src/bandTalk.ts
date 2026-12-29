/**
 * How one device of the band talks with all the others (design/44 §4): every word goes to the hub and to each device it is
 * linked to, at once. Whatever comes first counts, and is passed on once by whoever hears it, so that the band stays together
 * when the hub is gone, when one iPad has another Wi-Fi, and when both happen.
 */
import { BandRoom, type BandSay, BandWord, newId } from '@ordo/domain';
import { API_PREFIX, BAND_ROUTES, type BandMsg } from '@ordo/protocol';
import { ApiFailure, api, appHeaders } from './api.ts';
import { BandLink, type LinkOptions } from './bandLink.ts';

/** A device is linked to so many others at most; the words find their way past that. */
const MOST_LINKS = 12;
const HERE_MS = 3000;
/** An introduction that took so long is given up, and tried again after a pause. */
const TRY_MS = 12_000;
const PAUSES_MS = [2000, 10_000, 30_000, 60_000];
/** The hub says something every two seconds. */
const SILENT_MS = 5000;

export type HubPath = {
  /** False: it did not get there, and is said again when the hub is back. */
  send(words: BandWord[]): Promise<boolean>;
  close(): void;
  /** The page is looked at again. */
  wake?(): void;
};
export type HubHears = {
  onHello(m: { words: unknown[]; key?: string; hub: number }): void;
  onWords(words: unknown[]): void;
  onPoke(): void;
  onUp(up: boolean, why?: ApiFailure): void;
  onRooms?(m: Extract<BandMsg, { t: 'rooms' }>): void;
};

export type TalkOptions = {
  me: string;
  by: () => string;
  hub?: (h: HubHears) => HubPath;
  /** What `here` says beside the name. */
  here?: () => Partial<Extract<BandSay, { k: 'here' }>>;
  /** Something may be different now. */
  onChange: () => void;
  /** Words heard here for the first time. */
  onHeard?: (words: BandWord[]) => void;
  onPoke?: () => void;
  onRooms?: HubHears['onRooms'];
  onHub?: (up: boolean, why?: ApiFailure) => void;
  /** The band's key: kept, so that a page that is opened anew without the hub still has it. */
  key?: string;
  onKey?: (key: string) => void;
  make?: LinkOptions['make'];
  /** Without WebRTC there is the hub alone. */
  links?: boolean;
};

export class BandTalk {
  readonly room = new BandRoom();
  hubUp = false;
  /** Hub time less this device's. */
  ahead = 0;
  private o: TalkOptions;
  private key?: string;
  private hub?: HubPath;
  private links = new Map<string, BandLink>();
  private pauses = new Map<string, { n: number; till: number }>();
  /** A code that is shown and waits for the other one's. */
  private shown?: BandLink;
  private beat: ReturnType<typeof setInterval>;
  private over = false;

  constructor(o: TalkOptions) {
    this.o = o;
    this.key = o.key;
    this.hub = o.hub?.({
      onHello: (m) => {
        this.ahead = m.hub - Date.now();
        if (m.key && m.key !== this.key) {
          this.key = m.key;
          o.onKey?.(m.key);
        }
        this.set(true);
        // Whoever left long ago is not here because this device has just come in.
        this.room.clock = Math.max(this.room.clock, m.hub);
        this.heard(m.words);
        // What was said while the hub was away.
        const known = new Set(m.words.map((w) => (w as BandWord).id));
        const news = this.room.all().filter((w) => !known.has(w.id));
        if (news.length) void this.hub?.send(news);
        this.here();
      },
      onWords: (words) => this.heard(words),
      onPoke: () => o.onPoke?.(),
      onUp: (up, why) => this.set(up, why),
      onRooms: (m) => o.onRooms?.(m),
    });
    this.beat = setInterval(() => this.tick(), HERE_MS);
    this.here();
  }

  /** Says a word to everyone, this device first. */
  say(w: BandSay): BandWord {
    const word = {
      ...w,
      id: newId(),
      dev: this.o.me,
      by: this.o.by(),
      c: this.room.tick(Date.now() + this.ahead),
    } as BandWord;
    this.room.hear([word]);
    this.out([word]);
    this.o.onChange();
    return word;
  }

  here(touched = false): void {
    this.say({ k: 'here', ...this.o.here?.(), links: this.linked(), ...(touched ? { touched } : {}) });
  }

  /** So many others would still be heard without the hub. */
  linked(): number {
    let n = 0;
    for (const l of this.links.values()) if (l.state === 'on') n++;
    return n;
  }

  /** The page is looked at again: what slept meanwhile is not waited for. */
  wake(): void {
    this.hub?.wake?.();
    this.pauses.clear();
    this.tick();
  }

  close(): void {
    if (this.over) return;
    this.say({ k: 'here', bye: true });
    this.over = true;
    clearInterval(this.beat);
    for (const l of this.links.values()) l.close();
    this.shown?.close();
    // The good-bye is on its way.
    setTimeout(() => this.hub?.close(), 50);
  }

  // ---- by code, without the hub (CONN-7) ----
  /** The text of a code for another device to read. */
  async showCode(): Promise<string> {
    this.shown?.close();
    const l = this.link(() => l);
    this.shown = l;
    return l.offer();
  }
  /** What the other one shows. The answer is a code to show it in turn; `done`: that was the answer. */
  async readCode(text: string): Promise<{ show: string } | { done: true } | undefined> {
    if (this.shown && (await this.shown.accept(text))) {
      this.keep(this.shown);
      this.shown = undefined;
      return { done: true };
    }
    const l = this.link(() => l);
    const answer = await l.answer(text).catch(() => undefined);
    if (!answer) {
      l.close();
      return undefined;
    }
    this.keep(l);
    return { show: answer };
  }

  // ---- what is heard ----
  private read(words: readonly unknown[]): BandWord[] {
    return words.flatMap((w) => {
      const r = BandWord.safeParse(w);
      return r.success ? [r.data] : [];
    });
  }
  private heard(words: readonly unknown[], from?: BandLink): void {
    const fresh = this.room.hear(this.read(words));
    if (!fresh.length) return;
    this.out(fresh, from);
    for (const w of fresh) if (w.k === 'rtc' && w.to === this.o.me) void this.introduced(w);
    this.o.onHeard?.(fresh);
    this.o.onChange();
  }
  private out(words: BandWord[], from?: BandLink): void {
    if (this.over) return;
    // What came from the hub everyone has who has the hub; who has not is linked to somebody who has.
    if (this.hub && this.hubUp && (from || words.some((w) => w.dev === this.o.me))) void this.hub.send(words);
    const text = JSON.stringify(words);
    for (const l of this.links.values()) if (l !== from) l.send(text);
  }
  private set(up: boolean, why?: ApiFailure): void {
    if (this.over || (up === this.hubUp && !why)) return;
    this.hubUp = up;
    this.o.onHub?.(up, why);
    this.o.onChange();
  }

  // ---- links ----
  private tick(): void {
    if (this.over) return;
    this.room.tidy();
    this.here();
    const again = this.room.recent();
    if (again.length) this.out(again);
    if (!this.mayLink()) return;
    const now = Date.now();
    for (const [other, l] of this.links)
      if (l.state === 'connecting' && now - l.since > TRY_MS) {
        this.links.delete(other);
        l.close();
        this.later(other);
      }
    const near = [...this.room.crew.values()]
      .filter((h) => h.dev !== this.o.me && now - h.heard < 3 * HERE_MS)
      .sort((a, b) => (a.dev < b.dev ? -1 : 1));
    for (const { dev } of near) {
      if (this.links.size >= MOST_LINKS) break;
      // One of the two asks, always the same one.
      if (this.links.has(dev) || this.o.me > dev || now < (this.pauses.get(dev)?.till ?? 0)) continue;
      void this.ask(dev);
    }
  }
  private mayLink(): boolean {
    return (
      this.o.links !== false &&
      !!this.key &&
      (!!this.o.make || (typeof RTCPeerConnection !== 'undefined' && globalThis.isSecureContext))
    );
  }
  private later(other: string): void {
    const n = this.pauses.get(other)?.n ?? 0;
    this.pauses.set(other, { n: n + 1, till: Date.now() + PAUSES_MS[Math.min(n, PAUSES_MS.length - 1)]! });
  }
  private link(me: () => BandLink): BandLink {
    return new BandLink({
      me: this.o.me,
      key: () => this.key,
      ...(this.o.make ? { make: this.o.make } : {}),
      onText: (text) => {
        const words: unknown = JSON.parse(text);
        if (Array.isArray(words)) this.heard(words, me());
      },
      onState: (s) => {
        const l = me();
        if (s === 'on') {
          this.keep(l);
          this.pauses.delete(l.other!);
          l.send(JSON.stringify(this.room.all()));
          this.here();
        } else if (l.other && this.links.get(l.other) === l) {
          this.links.delete(l.other);
          this.later(l.other);
        }
        if (!this.over) this.o.onChange();
      },
    });
  }
  private keep(l: BandLink): void {
    if (!l.other) return;
    const was = this.links.get(l.other);
    this.links.set(l.other, l);
    if (was && was !== l) was.close();
  }
  private async ask(other: string): Promise<void> {
    const l = this.link(() => l);
    l.other = other;
    this.links.set(other, l);
    try {
      this.say({ k: 'rtc', to: other, half: await l.offer(), answer: false });
    } catch {
      l.close();
    }
  }
  private async introduced(w: Extract<BandWord, { k: 'rtc' }>): Promise<void> {
    if (!this.mayLink()) return;
    if (w.answer) {
      await this.links
        .get(w.dev)
        ?.accept(w.half)
        .catch(() => false);
      return;
    }
    const l = this.link(() => l);
    const half = await l.answer(w.half).catch(() => undefined);
    if (!half || l.other !== w.dev) return l.close();
    this.keep(l);
    this.say({ k: 'rtc', to: w.dev, half, answer: true });
  }
}

/** The hub's side of it: a stream down, short requests up. */
export function hubPath(h: HubHears, device: string): HubPath {
  let over = false;
  let stop: AbortController | undefined;
  let last = 0;
  /** When it last heard anything, and not only asked. */
  let heard = 0;
  let tries = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  const open = async () => {
    if (over) return;
    stop = new AbortController();
    const mine = stop;
    last = Date.now();
    const quiet = setInterval(() => {
      if (Date.now() - last > SILENT_MS) mine.abort();
    }, 500);
    let why: ApiFailure | undefined;
    try {
      const res = await fetch(`${API_PREFIX}${BAND_ROUTES.live}?device=${encodeURIComponent(device)}`, {
        headers: appHeaders(),
        signal: mine.signal,
        cache: 'no-store',
      });
      if (!res.ok || !res.body) {
        const b = (await res.json().catch(() => ({}))) as { error?: { code: string; message: string } };
        why = new ApiFailure(res.status, b.error?.code ?? 'http', b.error?.message ?? '');
        throw why;
      }
      tries = 0;
      const from = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      for (let r = await from.read(); !r.done; r = await from.read()) {
        last = heard = Date.now();
        text += r.value;
        for (let i = text.indexOf('\n\n'); i >= 0; i = text.indexOf('\n\n')) {
          const m = /^data: (.*)$/m.exec(text.slice(0, i));
          text = text.slice(i + 2);
          if (!m) continue;
          const msg = JSON.parse(m[1]!) as BandMsg;
          if (msg.t === 'hello') h.onHello(msg);
          else if (msg.t === 'words') h.onWords(msg.words);
          else if (msg.t === 'poke') h.onPoke();
          else if (msg.t === 'rooms') h.onRooms?.(msg);
          else h.onUp(true);
        }
      }
    } catch {
      // Gone, silent, or never there.
    }
    clearInterval(quiet);
    if (over || stop !== mine) return;
    h.onUp(false, why);
    clearTimeout(again);
    again = setTimeout(() => void open(), Math.min(500 * 2 ** tries++, 8000));
  };
  void open();
  // One request at a time, with all that was said meanwhile: in order, and no more of them than the hub can answer.
  let waits: BandWord[] = [];
  let busy: Promise<boolean> | undefined;
  const flush = async (): Promise<boolean> => {
    let ok = true;
    while (waits.length && ok) {
      const words = waits.splice(0, 500);
      ok = await api(BAND_ROUTES.say, { method: 'POST', json: { words } }).then(
        () => true,
        (e: unknown) => {
          // It listens still and did not get this: asked anew, it hears all it does not know.
          if (!(e instanceof ApiFailure) || !e.status || e.status >= 500) stop?.abort();
          return false;
        },
      );
    }
    waits = [];
    busy = undefined;
    return ok;
  };
  return {
    send: (words) => {
      waits.push(...words);
      busy ??= Promise.resolve().then(flush);
      return busy;
    },
    wake: () => {
      if (Date.now() - heard < SILENT_MS / 2) return;
      const old = stop;
      stop = undefined;
      old?.abort();
      clearTimeout(again);
      tries = 0;
      void open();
    },
    close: () => {
      over = true;
      clearTimeout(again);
      stop?.abort();
    },
  };
}
