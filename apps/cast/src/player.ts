import type { CastClip, FromTv } from '@ordo/protocol/cast.ts';
import type { Hub } from './hub.ts';

/** A clip that is further than this from where it should be is moved; less is not worth the break. */
const OFF_BY_S = 0.4;
/** What the laptop names a moving background: nobody can tell where in it the TV is. */
const BACKGROUND = 'background:';
/** A player that has loaded a video and says nothing of a picture for this long will not. */
const NO_WORD_MS = 1000;
/** From the player's word that a picture is on the screen until it surely is. */
const SURE_MS = 100;
/** So little that nobody sees it, but not nothing: what is not shown at all gets no picture either. */
const HARDLY = '0.01';

/**
 * The TV's one player. A Chromecast has the memory for one video, so the last one is let go of entirely before the next
 * is asked for (design/46 §7).
 */
export class Player {
  private box: HTMLElement;
  private video: HTMLVideoElement;
  private hub: Hub;
  private clip?: CastClip;
  private broken = false;
  /** The screen has a picture of it. */
  private pictured = false;
  /** Which loading this is: what is heard of an earlier one means nothing. */
  private nth = 0;
  /** When the clip was at its beginning, by this page's clock, as the laptop last said. */
  private from = 0;

  constructor(
    box: HTMLElement,
    video: HTMLVideoElement,
    hub: Hub,
    say: (m: FromTv) => void,
    newest: () => number,
  ) {
    this.box = box;
    this.video = video;
    this.hub = hub;
    video.addEventListener('ended', () => {
      if (this.clip) say({ t: 'ended', key: this.clip.key });
    });
    video.addEventListener('error', () => {
      // Without its file the slide shows the clip's still.
      if (!this.clip || !video.hasAttribute('src')) return;
      this.broken = true;
      box.style.opacity = '0';
      say({ t: 'failed', n: newest(), why: 'clip' });
    });
    video.addEventListener('loadeddata', () => this.appearSoon());
  }

  get key(): string | undefined {
    return this.clip?.key;
  }

  private appear(): void {
    if (this.clip?.box && this.pictured && !this.broken) this.box.style.opacity = String(this.clip.opacity);
  }

  /**
   * Not before it has a picture: its still is under it. That it has loaded is not enough on a Chromecast, which shows white
   * for some 100 ms until the picture is there (filmed on an Ultra). One that never says so is shown all the same.
   */
  private appearSoon(): void {
    const { video, nth } = this;
    const now = () => {
      if (this.pictured || this.nth !== nth) return;
      this.pictured = true;
      this.appear();
    };
    if (!('requestVideoFrameCallback' in video)) {
      now();
      return;
    }
    video.requestVideoFrameCallback(() => setTimeout(now, SURE_MS));
    setTimeout(now, NO_WORD_MS);
  }

  private letGo(): void {
    this.clip = undefined;
    this.broken = this.pictured = false;
    this.nth++;
    this.box.style.display = 'none';
    if (!this.video.hasAttribute('src')) return;
    this.video.onloadedmetadata = null;
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  /** What plays now. A video comes in once it has a picture. */
  set(c: CastClip | undefined): void {
    const { video, box } = this;
    // The laptop knows when one that it made has failed: sent again, it is to be tried again.
    const fresh = this.clip?.key !== c?.key || (this.broken && !!c?.made);
    if (fresh) this.letGo();
    if (!c) return;
    this.clip = c;
    if (c.box) {
      const { x, y, w, h, turn } = c.box;
      box.style.left = `${x * 100}%`;
      box.style.top = `${y * 100}%`;
      box.style.width = `${w * 100}%`;
      box.style.height = `${h * 100}%`;
      box.style.transform = turn ? `rotate(${turn}deg)` : '';
      video.style.objectFit = c.fit;
      if (fresh) {
        // Beside a video nothing fades (stage.ts `moveFor`).
        box.style.transition = '';
        box.style.opacity = HARDLY;
      }
      box.style.display = 'block';
    }
    video.loop = c.loop;
    video.volume = c.volume;
    video.muted = c.volume === 0;
    const heard = Date.now();
    /*
     * One that goes on as before is left alone, even where the TV is behind: on a Chromecast a jump takes so long that it
     * is behind again after it, so there would be one, and a break in the movement, with every slide.
     */
    const from = heard - c.at;
    const goesOn =
      !fresh &&
      c.playing &&
      !video.paused &&
      (c.key.startsWith(BACKGROUND) || Math.abs(from - this.from) < OFF_BY_S * 1000);
    this.from = from;
    /** Where it is now, from where it was as this was heard. */
    const place = () => (c.at + (c.playing ? Date.now() - heard : 0)) / 1000;
    const go = () => {
      // Made from its first picture on, which is the still under it: there is no other place it should be.
      if (c.made) return void video.play().catch(() => undefined);
      const long = video.duration;
      const to = c.loop && long > 0 && Number.isFinite(long) ? place() % long : place();
      if (Math.abs(video.currentTime - to) > OFF_BY_S && !(video.ended && to >= long - OFF_BY_S))
        video.currentTime = to;
      if (c.playing) video.play().catch(() => undefined);
      else video.pause();
    };
    if (fresh) video.src = this.hub.url(`${c.made ? 'loops' : 'files'}/${encodeURIComponent(c.hash)}`);
    // The newest word is the one that counts when the clip has loaded.
    video.onloadedmetadata = go;
    if (!fresh && !goesOn && video.readyState >= 1) go();
    if (!fresh) this.appear();
  }
}
