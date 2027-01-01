import { ApiFailure } from '@ordo/client';

/*
 * Decks without its socket (design/17 "Decks without live updates"): a network that lets no WebSocket through still lets Decks load and save,
 * so what others change is asked for over HTTP. Not Booth and not the screens: a service has the fallback bus.
 */

/** After the socket is gone. A hub that only started again is back on its socket by then. */
export const POLL_FIRST_MS = 1000;
export const POLL_EVERY_MS = 15_000;
/** The longest wait after questions that got no answer. */
export const POLL_MAX_MS = 60_000;
/** An answer that came while something was saved here is thrown away, and asked for again. */
export const POLL_AGAIN_MS = 1000;
/** Without an answer for this long the hub is said not to answer. The question stands: a long answer may be on its way. */
export const POLL_SILENT_MS = 5000;
export const POLL_GIVE_UP_MS = 30_000;

export type ChangesPollDeps = {
  /** Asks the hub and takes what it says. `again`: what it said was old. Rejects when no hub answered. */
  read(signal: AbortSignal): Promise<'taken' | 'again'>;
  /** The hub answers that this session is over. */
  onRefused(): void;
  onChange(): void;
  now(): number;
};

/** An answer of the hub's own, if only a refusal; not one of a proxy that stands before a hub that is gone. */
const fromHub = (e: unknown): e is ApiFailure =>
  e instanceof ApiFailure && e.status >= 400 && e.status < 500 && !e.code.startsWith('http_');

export class ChangesPoll {
  /** Whether the hub answers requests while its socket is down; undefined: not known, or the socket is up. */
  answers?: boolean;
  private on = false;
  private hidden = false;
  private timer?: ReturnType<typeof setTimeout>;
  private asking?: AbortController;
  private askedAt = -Infinity;
  private wait = POLL_FIRST_MS;
  private d: ChangesPollDeps;
  constructor(d: ChangesPollDeps) {
    this.d = d;
  }

  /** The socket is down. */
  start(): void {
    if (this.on) return;
    this.on = true;
    this.askedAt = this.d.now();
    this.wait = POLL_FIRST_MS;
    this.plan();
  }

  /** The socket is back, or nobody is signed in: what is on its way is not taken any more. */
  stop(): void {
    this.on = false;
    clearTimeout(this.timer);
    this.asking?.abort();
    this.asking = undefined;
    this.say(undefined);
  }

  /** A page nobody sees asks nothing; seen again it asks at once if it is time. */
  setHidden(hidden: boolean): void {
    if (this.hidden === hidden) return;
    this.hidden = hidden;
    this.plan();
  }

  /** Asks now: somebody wants to know, or a save says otherwise than the last answer. */
  soon(): void {
    if (!this.on || this.asking) return;
    clearTimeout(this.timer);
    void this.ask();
  }

  private plan(): void {
    clearTimeout(this.timer);
    if (!this.on || this.hidden || this.asking) return;
    this.timer = setTimeout(() => void this.ask(), Math.max(0, this.askedAt + this.wait - this.d.now()));
  }

  private say(answers: boolean | undefined): void {
    if (this.answers === answers) return;
    this.answers = answers;
    this.d.onChange();
  }

  private async ask(): Promise<void> {
    const mine = new AbortController();
    this.asking = mine;
    this.askedAt = this.d.now();
    const silent = setTimeout(() => this.asking === mine && this.say(false), POLL_SILENT_MS);
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    let answers = true;
    let next = POLL_EVERY_MS;
    try {
      const said = await Promise.race([
        this.d.read(mine.signal),
        new Promise<never>((_, reject) => {
          giveUp = setTimeout(() => {
            mine.abort();
            reject(new Error('no answer'));
          }, POLL_GIVE_UP_MS);
        }),
      ]);
      if (said === 'again') next = POLL_AGAIN_MS;
    } catch (e) {
      answers = fromHub(e);
      next = Math.min(POLL_MAX_MS, Math.max(POLL_EVERY_MS, this.wait) * 2);
      if (this.asking === mine && answers && (e as ApiFailure).status === 401) this.d.onRefused();
    } finally {
      clearTimeout(silent);
      clearTimeout(giveUp);
    }
    // Stopped meanwhile.
    if (this.asking !== mine) return;
    this.asking = undefined;
    this.askedAt = this.d.now();
    this.wait = next;
    this.say(answers);
    this.plan();
  }
}
