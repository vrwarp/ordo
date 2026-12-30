/**
 * A deck on a TV over Google Cast (design/46). The TV draws the slides itself: it reads them here, without their notes,
 * with the fonts and files that draw them and the deck's videos as they are played. The laptop leaves the photos here at
 * the size of the screen, and a picture of what the TV cannot draw. The TV has no sign-in: it gets a pass for this one
 * show, which the laptop hands it over the Cast connection and which ends with the show. Everything is in memory: a hub
 * that restarts forgets the passes, and the laptop asks for a new one.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import {
  type FileRef,
  type Font,
  type Presentation,
  playableFile,
  type Slide,
  slideMediaIds,
} from '@ordo/domain';
import { CAST_LOOP_MAX, CAST_PICTURE_MAX, type CastPass } from '@ordo/protocol/cast.ts';
import type { Viewer } from './access.ts';
import { HttpError, notFound } from './errors.ts';
import type { Library } from './library.ts';
import { type CleanDeck, cleanDeck } from './sharing.ts';

/** A pass that nobody sends pictures for ends after this long: a show may stay on one slide through a long sermon. */
const TTL_MS = 12 * 60 * 60_000;
const PASSES_MAX = 20;
/** The pictures of one show, and of all: those left or asked for last stay. */
const PICTURES_EACH = 240;
const BYTES_EACH = 64 * 1024 * 1024;
const BYTES_ALL = 256 * 1024 * 1024;
/** The versions of its deck a pass keeps ready: the one that is shown, and the one before it. */
const DECKS_KEPT = 2;
const NAME = /^[0-9a-z]{8,64}$/;
/**
 * The generated backgrounds that laptops made into videos (design/46 §8). They outlive the show, so that a rehearsal and
 * the service make them once; a hub that restarts forgets them, and they are made again.
 */
const LOOP_TTL_MS = 24 * 60 * 60_000;
const LOOPS_BYTES = 96 * 1024 * 1024;

type Picture = { bytes: Buffer; mime: 'image/png' | 'image/jpeg' };
type Pass = {
  deckId: string;
  /** Who began the show ('': a PIN, or a hub without accounts): the loops they left are theirs alone. */
  who: string;
  /** The loops this TV may ask for. */
  loops: Set<string>;
  /** The TV reads this version of the deck and newer ones: what was taken out of it before is not for the TV. */
  from: number;
  decks: Map<number, CleanDeck>;
  secret: Buffer;
  key: Buffer;
  until: number;
  pictures: Map<string, Picture>;
};

const sha256 = (s: string) => createHash('sha256').update(s).digest();
const ended = () => new HttpError(404, 'cast_ended', 'This show has ended.');

/** What the bytes are, whatever the request says. */
function kindOf(b: Buffer): Picture['mime'] | undefined {
  if (b.length > 8 && b.readUInt32BE(0) === 0x89504e47 && b.readUInt32BE(4) === 0x0d0a1a0a)
    return 'image/png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  return undefined;
}

const sizeOf = (p: Pass) => [...p.pictures.values()].reduce((n, x) => n + x.bytes.length, 0);

export class Casting {
  private passes = new Map<string, Pass>();
  /** By who left it and its name; the one used longest ago first. */
  private loops = new Map<string, { bytes: Buffer; until: number }>();
  private lib: Library;
  private now: () => number;
  constructor(lib: Library, now: () => number = () => Date.now()) {
    this.lib = lib;
    this.now = now;
  }

  private prune(): void {
    for (const [id, p] of this.passes) if (p.until <= this.now()) this.passes.delete(id);
    for (const [k, l] of this.loops) if (l.until <= this.now()) this.loops.delete(k);
  }

  /** `from`: the oldest version of the deck the TV may read. */
  create(deckId: string, from: number, who = ''): CastPass {
    this.prune();
    while (this.passes.size >= PASSES_MAX) this.passes.delete(this.passes.keys().next().value!);
    const [id, secret, key] = [16, 32, 32].map((n) => randomBytes(n).toString('base64url')) as [
      string,
      string,
      string,
    ];
    this.passes.set(id, {
      deckId,
      who,
      loops: new Set(),
      from,
      decks: new Map(),
      secret: sha256(secret),
      key: sha256(key),
      until: this.now() + TTL_MS,
      pictures: new Map(),
    });
    return { id, secret, key };
  }

  /** Whoever began the show may still see its deck, as it was when they asked for the pass (design/34 §6). */
  private stands(p: Pass): boolean {
    const { access } = this.lib;
    if (!access?.on) return true;
    const v: Viewer | undefined = p.who ? access.person(p.who) : { kind: 'pin' };
    return !!v && access.may(v, 'presentation', p.deckId, 'view');
  }

  /** The edit PIN changed: the shows a PIN began end, as its links do. A laptop that may go on asks for a new pass. */
  endOfPins(): void {
    this.endOf('');
  }

  /** Someone was signed out everywhere, suspended or removed. */
  endOf(who: string): void {
    for (const [id, p] of this.passes) if (p.who === who) this.passes.delete(id);
  }

  /** One answer whether it never was, has ended or the secret is wrong. */
  private open(id: string, given: string | undefined, as: 'secret' | 'key'): Pass {
    this.prune();
    const p = this.passes.get(id);
    if (!p || !given || given.length > 200 || !timingSafeEqual(sha256(given), p[as])) throw ended();
    if (!this.stands(p)) {
      this.passes.delete(id);
      throw ended();
    }
    return p;
  }

  check(id: string, secret: string | undefined): number {
    return this.open(id, secret, 'secret').until - this.now();
  }

  /** `key`: checked before the picture is read. */
  mayPut(id: string, key: string | undefined, name: string): void {
    this.open(id, key, 'key');
    if (!NAME.test(name)) throw notFound();
  }

  put(id: string, key: string | undefined, name: string, bytes: Buffer): void {
    const p = this.open(id, key, 'key');
    const mime = kindOf(bytes);
    if (!mime || bytes.length > CAST_PICTURE_MAX)
      throw new HttpError(400, 'invalid', 'That is not a picture of a slide.');
    p.pictures.delete(name);
    p.pictures.set(name, { bytes, mime });
    p.until = this.now() + TTL_MS;
    while (p.pictures.size > PICTURES_EACH || sizeOf(p) > BYTES_EACH)
      p.pictures.delete(p.pictures.keys().next().value!);
    // Too much in all: the shows that began first give up theirs, and their laptops send them again when asked.
    let all = [...this.passes.values()].reduce((n, x) => n + sizeOf(x), 0);
    for (const other of this.passes.values()) {
      if (all <= BYTES_ALL) break;
      if (other === p) continue;
      all -= sizeOf(other);
      other.pictures.clear();
    }
  }

  private loop(p: Pass, name: string): Buffer | undefined {
    const k = `${p.who}|${name}`;
    const l = this.loops.get(k);
    if (!l) return undefined;
    this.loops.delete(k);
    this.loops.set(k, l);
    return l.bytes;
  }

  /** Whether the one who shows this deck left this loop before; the TV may have it then. */
  hasLoop(id: string, key: string | undefined, name: string): boolean {
    this.mayPut(id, key, name);
    const p = this.open(id, key, 'key');
    if (!this.loop(p, name)) return false;
    p.loops.add(name);
    return true;
  }

  putLoop(id: string, key: string | undefined, name: string, bytes: Buffer): void {
    this.mayPut(id, key, name);
    const p = this.open(id, key, 'key');
    if (bytes.length > CAST_LOOP_MAX || bytes.length < 12 || bytes.toString('latin1', 4, 8) !== 'ftyp')
      throw new HttpError(400, 'invalid', 'That is not a video of a background.');
    const k = `${p.who}|${name}`;
    this.loops.delete(k);
    this.loops.set(k, { bytes, until: this.now() + LOOP_TTL_MS });
    p.loops.add(name);
    let all = [...this.loops.values()].reduce((n, x) => n + x.bytes.length, 0);
    for (const [old, x] of this.loops) {
      if (all <= LOOPS_BYTES) break;
      all -= x.bytes.length;
      this.loops.delete(old);
    }
  }

  /** For the TV. */
  loopFor(id: string, secret: string | undefined, name: string): Buffer | undefined {
    const p = this.open(id, secret, 'secret');
    return p.loops.has(name) ? this.loop(p, name) : undefined;
  }

  end(id: string, key: string | undefined): void {
    this.open(id, key, 'key');
    this.passes.delete(id);
  }

  picture(id: string, secret: string | undefined, name: string): Picture | undefined {
    const { pictures } = this.open(id, secret, 'secret');
    const p = pictures.get(name);
    if (p) {
      pictures.delete(name);
      pictures.set(name, p);
    }
    return p;
  }

  private deck(p: Pass): Presentation {
    const deck = this.lib.presentations.get(p.deckId);
    if (!deck || deck.archived) throw ended();
    return deck;
  }

  /** The deck as it was at `rev`, cleaned as for a link; undefined when the TV may not read it, or it is not kept. */
  private clean(p: Pass, rev: number, again = false): CleanDeck | undefined {
    const now = this.deck(p);
    if (rev < p.from || rev > now.rev) return undefined;
    let d = again ? undefined : p.decks.get(rev);
    if (!d) {
      let deck = now;
      if (rev !== now.rev)
        try {
          deck = this.lib.revision(p.deckId, rev);
        } catch {
          return undefined;
        }
      d = cleanDeck(this.lib, deck, { notes: false, build: true });
    }
    p.decks.delete(rev);
    p.decks.set(rev, d);
    while (p.decks.size > DECKS_KEPT) p.decks.delete(p.decks.keys().next().value!);
    return d;
  }

  /** A slide of the deck, without its notes. */
  slide(id: string, secret: string | undefined, slideId: string, rev: number): Slide | undefined {
    return this.clean(this.open(id, secret, 'secret'), rev)?.slides.find((s) => s.id === slideId);
  }

  /** The fonts of the deck. A match may have come or gone without the deck changing, so they are looked up each time. */
  fonts(id: string, secret: string | undefined, rev: number): Font[] | undefined {
    return this.clean(this.open(id, secret, 'secret'), rev, true)?.fonts;
  }

  /**
   * A file that draws the deck's slides (a font, a shape's outline), or a video or a sound of it as it is played. No
   * other file: not its photos, which come at the size of the screen, and not an original.
   */
  file(id: string, secret: string | undefined, hash: string): FileRef | undefined {
    const p = this.open(id, secret, 'secret');
    const deck = this.deck(p);
    for (const d of p.decks.values()) if (d.files.has(hash)) return this.lib.files.getFile(hash);
    for (const m of clipIds(deck)) {
      const media = this.lib.media.get(m);
      if (!media || media.kind === 'image') continue;
      const f = playableFile(media);
      if (f?.hash === hash) return f;
    }
    return undefined;
  }
}

/** The media a deck may play: its backgrounds, and what lies or sounds on its slides. */
function clipIds(deck: Presentation): Set<string> {
  const ids = new Set<string>(deck.backgroundMediaId ? [deck.backgroundMediaId] : []);
  for (const s of deck.sections.flatMap((x) => x.slides)) {
    if (s.backgroundMediaId) ids.add(s.backgroundMediaId);
    for (const id of slideMediaIds(s)) ids.add(id);
  }
  return ids;
}
