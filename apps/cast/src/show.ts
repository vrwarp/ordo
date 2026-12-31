import type { CastShot, FromTv, ToTv } from '@ordo/protocol/cast.ts';
import { Budget } from './budget.ts';
import { Drawer, keyOf, type Made, Stale } from './draw.ts';
import { type Hub, NotThere } from './hub.ts';
import { Player } from './player.ts';
import { moveFor, Stage } from './stage.ts';
import { Timer } from './timer.ts';
import { Veil } from './veil.ts';

type Wanted = { n: number; shot: CastShot };
/** A step that was made before this page knew of it is over. */
const LONG_AGO_MS = 1e9;

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

/**
 * What the laptop says, on the TV (design/46): one thing after the other, the newest word first, and the next slide drawn
 * while nothing moves.
 */
export class Show {
  private say: (m: FromTv) => void;
  private stage: Stage;
  private drawer: Drawer;
  private player: Player;
  private timer: Timer;
  private veil = new Veil(byId('veil'));
  private black = byId('black');
  private newest = 0;
  private want?: Wanted;
  private shown?: CastShot;
  private soon?: CastShot;
  private next?: Made;
  private running = false;

  constructor(hub: Hub, say: (m: FromTv) => void) {
    const budget = new Budget();
    this.say = say;
    this.stage = new Stage(byId('under'), byId('over'), budget);
    this.drawer = new Drawer(hub, budget, () => {
      if (this.shown && !this.want) this.want = { n: this.newest, shot: this.shown };
      void this.run();
    });
    this.player = new Player(byId('clip'), byId<HTMLVideoElement>('player'), hub, say, () => this.newest);
    this.timer = new Timer(byId<HTMLCanvasElement>('timer'), budget, () =>
      say({ t: 'failed', n: this.newest, why: 'timer' }),
    );
  }

  hear(m: ToTv): void {
    if (m.t === 'soon') this.soon = m.shot;
    // A laptop that reloaded counts from the time, so its numbers are always higher.
    else if (m.n >= this.newest) {
      this.newest = m.n;
      this.want = m;
      this.soon = undefined;
      // The cover does not wait for the slide.
      if (m.shot.black) this.black.style.opacity = '1';
    }
    void this.run();
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (this.want || this.soon) {
        if (this.want) await this.show(this.want);
        // A countdown has the memory and the time that the next slide would take; that is drawn when it is asked for.
        else if (this.shown?.timer) this.soon = undefined;
        else if (this.stage.moving) await this.still();
        else await this.ahead(this.soon!);
      }
    } finally {
      this.running = false;
    }
  }

  /** Another slide than this is asked for. */
  private elsewhere(shot: CastShot): boolean {
    return !!this.want && this.want.shot.slide !== shot.slide;
  }

  private dropNext(): void {
    this.next?.close();
    this.next = undefined;
  }

  /** Until nothing moves, or there is something to show. */
  private async still(): Promise<void> {
    let over = false;
    void this.stage.still().then(() => {
      over = true;
    });
    while (!over && !this.want) await new Promise((r) => setTimeout(r, 30));
  }

  private failed(e: unknown, shot: CastShot, n?: number): void {
    if (e instanceof Stale) return;
    if (e instanceof NotThere) {
      if (n !== undefined) this.say({ t: 'failed', n, why: e.why === 'pass' ? 'pass' : 'file' });
    } else if (shot.drawn) {
      if (n !== undefined) this.say({ t: 'failed', n, why: 'file' });
    } else this.say({ t: 'cannot', slide: shot.slide, rev: shot.rev });
  }

  private async show(m: Wanted): Promise<void> {
    const heard = performance.now();
    const { shot } = m;
    try {
      // Nothing was drawn ahead beside a countdown: the slide's colours are there at once, and the slide when it is drawn.
      const { key: counts } = this.timer;
      if (shot.glimpse && counts !== undefined && counts !== shot.timer?.key) {
        await this.veil.cover(shot.glimpse);
        if (this.veil.up) this.timer.pause();
      }
      const read = await this.drawer.read(shot);
      const key = keyOf(shot, read.text, this.drawer.round);
      const up = this.stage.shown;
      let made: Made | undefined;
      if (up?.key !== key) {
        if (this.next?.key === key) {
          made = this.next;
          this.next = undefined;
        } else {
          // What was made for another next slide only takes room.
          this.dropNext();
          made = await this.drawer.make(shot, read, { stale: () => this.elsewhere(shot) });
        }
        // Its step and its clip may be of another moment than those it was drawn for.
        made.shot = shot;
      }
      if (this.want !== m) {
        // A newer word about the same slide finds it made.
        if (made && !this.elsewhere(shot)) this.next = made;
        else made?.close();
        return;
      }
      this.want = undefined;
      const { step } = shot;
      const n = step ? step.n : 0;
      const ago = step ? step.ago : LONG_AGO_MS;
      const began = heard - (ago === undefined ? LONG_AGO_MS : ago);
      if (made) await this.change(made, n, up && n === 0 && up.shot.slide !== shot.slide ? undefined : began);
      else {
        up!.shot = shot;
        this.stage.step(n, began);
        this.player.set(shot.clip);
        this.countdown(shot);
      }
      this.veil.lift();
      byId('wait').style.display = 'none';
      this.shown = shot;
      if (!this.want) this.black.style.opacity = shot.black ? '1' : '0';
      this.say({ t: 'shown', n: m.n });
    } catch (e) {
      if (this.want === m) this.want = undefined;
      if (m.n === this.newest) this.failed(e, shot, m.n);
      this.veil.failed(() => {
        if (this.shown) this.countdown(this.shown);
        this.veil.lift();
      });
    }
  }

  private async change(made: Made, n: number, began: number | undefined): Promise<void> {
    const { player, stage } = this;
    const { clip, timer } = made.shot;
    const unseen = this.veil.up;
    if (unseen) await this.veil.whole();
    const ms = unseen ? 0 : moveFor(stage.shown, made).ms;
    const over = this.timer.key !== undefined && this.timer.key !== timer?.key && ms > 0;
    if (over) this.timer.fade(ms);
    const there = stage.put(made, n, began, unseen);
    if (over) await there;
    player.set(clip);
    this.countdown(made.shot, ms);
  }

  private countdown({ timer }: CastShot, ms = 0): void {
    if (timer && this.timer.key !== timer.key) this.dropNext();
    this.timer.set(timer, ms);
  }

  private async ahead(shot: CastShot): Promise<void> {
    try {
      const read = await this.drawer.read(shot);
      const key = keyOf(shot, read.text, this.drawer.round);
      if (key === this.stage.shown?.key || key === this.next?.key) return;
      this.dropNext();
      const made = await this.drawer.make(shot, read, {
        spare: (m) => {
          if (this.next === m) this.next = undefined;
        },
        // Asked for while it is made, it is finished and shown.
        stale: () => (this.want ? this.elsewhere(shot) : this.soon !== shot),
      });
      this.next = made;
    } catch (e) {
      this.failed(e, shot);
    } finally {
      if (this.soon === shot) this.soon = undefined;
    }
  }
}
