import { DEMO, demoHubMode, openHubSocket } from './demo.ts';
import {
  type Bye,
  type ClientMessage,
  type HealthSummary,
  type LibraryDelta,
  type LiveAck,
  type LiveEndedMsg,
  type LiveDeltaMsg,
  type LiveStateMsg,
  type OrdoApp,
  PARAM_ROOM,
  type PairSignal,
  type RoomLive,
  PROTOCOL_VERSION,
  type Role,
  type ServerMessage,
  type TimePong,
  type Welcome,
} from '@ordo/protocol';
import { apiRoom } from './api.ts';
import { Emitter } from './emitter.ts';
import { clock as defaultClock, type HubClock } from './clock.ts';
import { HeldCopy, joinState } from './copies.ts';

/** A client message without the protocol version field (added on send). */
export type ClientMessageBody = ClientMessage extends infer T
  ? T extends unknown
    ? Omit<T, 'v'>
    : never
  : never;

export type RtcSignalIn = {
  t: 'rtc.signal';
  v: 1;
  to: string;
  from: string;
  sdp?: unknown;
  ice?: unknown;
  pair?: PairSignal;
};
/** "Send to preview" relayed by the hub to one idle output (protocol PreviewMsg). */
export type PreviewIn = {
  t: 'preview';
  v: 1;
  to: string;
  from: string;
  presentation?: unknown;
  slideId?: string;
  clear?: boolean;
};

export type HubEvents = {
  status: { connected: boolean };
  welcome: Welcome;
  state: LiveStateMsg;
  delta: LiveDeltaMsg;
  ack: LiveAck;
  ended: LiveEndedMsg;
  library: LibraryDelta;
  health: HealthSummary;
  /** What runs in each room, on a hub with rooms (design/39 §4). */
  rooms: { live: RoomLive[] };
  rtc: RtcSignalIn;
  preview: PreviewIn;
  bye: Bye;
  /**
   * The hub refused this client's credentials (`bye unauthorized` or `forbidden`: an expired session, a
   * revoked token). Not a hub loss: the hub is up and answering. Reconnects back off to AUTH_RETRY_MS and
   * beyond until `resume()` (after a new sign-in) or a welcome.
   */
  auth: { reason: 'unauthorized' | 'forbidden' };
  /** Liveness failed: the socket was discarded without waiting for a close handshake. */
  lost: { sincePongMs: number };
};

export type HubConnectionOptions = {
  role: Role;
  appVersion: string;
  /** Which app the socket belongs to (protocol `Hello.app`): Booth hears of what is shared with Booth only. */
  app?: OrdoApp;
  /** Whose page it is (protocol `Hello.person`): the hub refuses the socket with anyone else's session. */
  person?: string;
  outputId?: string;
  /** A Pulpit Lectern on the stage output's link (protocol `Hello.view`): not the output's own window. */
  view?: 'lectern';
  token?: string;
  clock?: HubClock;
  /** Override for tests. Default: ws(s)://<current host>/ws */
  url?: string;
  /** Ping period while no playlist is live (default 10 s). */
  pingIntervalMs?: number;
  /** Ping period while a playlist is live (default 3 s). */
  livePingIntervalMs?: number;
  /** Declare the connection lost after this long without a pong (default 9 s live, 3 × idle period idle). */
  lostAfterMs?: number;
  /**
   * The resolved copy of the running service this window holds (live-by-ref): the hello and the resyncs name
   * it, and a live state the hub sends without it is joined to it. Default: the connection's own (`hub.copies`).
   */
  copies?: HeldCopy;
};

export const IDLE_PING_MS = 10_000;
export const LIVE_PING_MS = 3000;
export const LIVE_LOST_MS = 9000;
/** A by-name state whose copy is not held asks the hub for the whole state at most this often. */
export const NEED_COPY_RETRY_MS = 2000;
/** First reconnect delay after the hub refused the credentials (doubles up to AUTH_RETRY_MAX_MS). */
export const AUTH_RETRY_MS = 30_000;
export const AUTH_RETRY_MAX_MS = 120_000;
/** How often liveness is judged (independent of the ping period, so loss is noticed within a second). */
const CHECK_MS = 1000;
/**
 * A check tick this much later than its period means this thread itself was blocked (a long task, a GC, a
 * frozen tab): the pongs that arrived meanwhile may still be queued behind the tick, so it does not judge.
 */
export const STALL_MS = 2000;
/**
 * An attempt is given up when its welcome has not come this long after it began: a handshake nobody answers, or an open
 * socket that stays silent, would otherwise hold the connection for minutes. Each attempt given up in a row lets the
 * next one wait this much longer, up to ATTEMPT_MAX_MS, so a hub that is only slow (every screen of a building comes
 * back at once after its restart) is still waited for. A welcome starts over.
 */
export const ATTEMPT_MS = 10_000;
export const ATTEMPT_MAX_MS = 30_000;
/** What a late timer gives the messages that are queued behind it (see `judgeAttempt`). */
export const ATTEMPT_GRACE_MS = 3000;

/**
 * One WebSocket to the hub with hello, clock sync, liveness and automatic reconnect.
 *
 * Liveness is judged by the time since the last pong (or welcome), never by counting sent pings: the
 * clock-seeding burst after welcome does not count, and a slow pong only delays the estimate. While a
 * playlist is live the hub is pinged every 3 s and the connection is declared lost after 9 s without a
 * pong; idle, every 10 s and 30 s. On loss the socket is discarded at once (no close handshake, which
 * never completes on a dead peer), `status { connected: false }` fires and a reconnect is scheduled.
 *
 * A check that runs more than STALL_MS late (this thread was blocked, not the hub) does not judge: pongs that
 * arrived during the stall may be queued behind it. It pings and leaves the judgement for one more live ping
 * period (at most until 9 s + 3 s after the last pong), so a stall shorter than that never drops a live
 * socket, and a dead hub is still lost within 12 s.
 *
 * Until the welcome there is no pong to judge by: the whole attempt has ATTEMPT_MS (see there), and one that is given up
 * is a failed attempt like any other, not a loss: no `status`, no `lost`, and the next one after the usual backoff.
 */
export class HubConnection extends Emitter<HubEvents> {
  private ws?: WebSocket;
  private stopped = false;
  private backoff = 500;
  private pingTimer?: ReturnType<typeof setInterval>;
  /** When this socket's hello was sent (Date.now()): the welcome's clock sample starts there. */
  private helloAt?: number;
  private checkTimer?: ReturnType<typeof setInterval>;
  private burstTimers: ReturnType<typeof setTimeout>[] = [];
  private reconnectTimer?: ReturnType<typeof setTimeout>;
  private attemptTimer?: ReturnType<typeof setTimeout>;
  /** How many attempts in a row were given up without a welcome. */
  private givenUp = 0;
  private lastPong = 0;
  /** When the liveness check last ran, and until when it does not judge after a stall of this thread. */
  private lastCheckAt = 0;
  private judgeAfter = 0;
  private lastSeq?: number;
  private live = false;
  private authRetry = AUTH_RETRY_MS;
  /** The hub refused the credentials; cleared by a welcome or `resume()`. */
  authBlocked = false;
  readonly clock: HubClock;
  connected = false;
  /** The resolved copy this connection holds (see `HubConnectionOptions.copies`). */
  readonly copies: HeldCopy;
  /** When this connection last asked for the whole state because a state named a copy it does not hold. */
  private lastNeedAt = -Infinity;

  private opts: HubConnectionOptions;
  constructor(opts: HubConnectionOptions) {
    super();
    this.opts = opts;
    this.clock = opts.clock ?? defaultClock;
    this.copies = opts.copies ?? new HeldCopy();
  }

  start(): void {
    this.stopped = false;
    // The GitHub Pages demo (demo.ts): with the VM hub, connect as to any hub; without one, stay disconnected.
    if (DEMO) {
      void demoHubMode().then((mode) => {
        if (mode === 'vm' && !this.stopped) this.open();
      });
      return;
    }
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    this.discard();
    this.setConnected(false);
  }

  /**
   * Reconnect now after the credentials were renewed (a new sign-in): clears the auth back-off. A no-op
   * while connected.
   */
  resume(): void {
    this.authBlocked = false;
    this.authRetry = AUTH_RETRY_MS;
    this.backoff = 500;
    if (this.stopped || this.ws) return;
    clearTimeout(this.reconnectTimer);
    this.open();
  }

  /** Force a reconnect: drop the socket now and reconnect after the backoff. */
  kick(): void {
    this.lose('kicked');
  }

  /**
   * Somebody asks for the connection now: an attempt under way starts anew and a wait for the next one ends. A no-op
   * while connected, and where the hub refused the credentials (`resume()` is for a new sign-in).
   */
  retry(): void {
    if (this.stopped || this.connected || this.authBlocked) return;
    this.discard();
    clearTimeout(this.reconnectTimer);
    this.backoff = 500;
    this.open();
  }

  noteSeq(seq: number): void {
    this.lastSeq = seq;
  }

  /**
   * Whether a playlist is live, which selects the ping period. Learned from the hub's own state
   * messages; callers that know better (the operator in fallback) may set it too.
   */
  setLive(on: boolean): void {
    if (this.live === on) return;
    this.live = on;
    if (this.connected) this.startPinging();
  }

  get isLive(): boolean {
    return this.live;
  }

  /** Milliseconds since the last pong or welcome (Infinity before the first connection). */
  get sincePongMs(): number {
    return this.lastPong ? Date.now() - this.lastPong : Number.POSITIVE_INFINITY;
  }

  get pingIntervalMs(): number {
    return this.live
      ? (this.opts.livePingIntervalMs ?? LIVE_PING_MS)
      : (this.opts.pingIntervalMs ?? IDLE_PING_MS);
  }

  get lostAfterMs(): number {
    if (this.opts.lostAfterMs) return this.opts.lostAfterMs;
    return this.live ? LIVE_LOST_MS : 3 * (this.opts.pingIntervalMs ?? IDLE_PING_MS);
  }

  send(m: ClientMessageBody): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN || !this.connected) return false;
    try {
      // A resync says which copy the window holds unless the caller said otherwise (`resolvedId: undefined`: none).
      const body =
        m.t === 'live.resync' && !('resolvedId' in m) && this.copies.id !== undefined
          ? { ...m, resolvedId: this.copies.id }
          : m;
      this.ws.send(JSON.stringify({ ...body, v: PROTOCOL_VERSION }));
    } catch {
      return false;
    }
    return true;
  }

  private url(): string {
    if (this.opts.url) return this.opts.url;
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const q = new URLSearchParams({
      ...(this.opts.token ? { token: this.opts.token } : {}),
      ...(apiRoom() ? { [PARAM_ROOM]: apiRoom()! } : {}),
    }).toString();
    return `${proto}//${location.host}/ws${q ? `?${q}` : ''}`;
  }

  private open(): void {
    if (this.stopped) return;
    let ws: WebSocket;
    try {
      ws = openHubSocket(this.url(), this.opts.app);
    } catch {
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;
    this.allowAttempt(Math.min(ATTEMPT_MAX_MS, ATTEMPT_MS * (this.givenUp + 1)));
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.helloAt = Date.now();
      ws.send(
        JSON.stringify({
          t: 'hello',
          v: PROTOCOL_VERSION,
          role: this.opts.role,
          outputId: this.opts.outputId,
          ...(this.opts.app ? { app: this.opts.app } : {}),
          ...(this.opts.person ? { person: this.opts.person } : {}),
          ...(this.opts.view ? { view: this.opts.view } : {}),
          appVersion: this.opts.appVersion,
          lastSeq: this.lastSeq,
          ...(this.copies.id !== undefined ? { resolvedId: this.copies.id } : {}),
        }),
      );
    };
    ws.onmessage = (ev) => {
      if (this.ws === ws) this.onMessage(ev.data as string);
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = undefined;
      this.clearTimers();
      this.setConnected(false);
      this.scheduleReconnect();
    };
    ws.onerror = () => {
      /* close follows */
    };
  }

  /** Judge this attempt in `ms`. `last`: it was late once already, and is judged now whatever happens. */
  private allowAttempt(ms: number, last = false): void {
    clearTimeout(this.attemptTimer);
    const due = Date.now() + ms;
    this.attemptTimer = setTimeout(() => this.judgeAttempt(Date.now() - due, last), ms);
  }

  /**
   * As in `check`: a timer that comes late says that this thread was blocked or its tab frozen, and the handshake's answer or
   * the welcome may be queued behind it. They are read first. Once per attempt, so a throttled tab judges too.
   */
  private judgeAttempt(late: number, last: boolean): void {
    if (!this.ws || this.connected) return;
    if (late > STALL_MS && !last) {
      this.allowAttempt(ATTEMPT_GRACE_MS, true);
      return;
    }
    this.givenUp++;
    this.discard();
    this.scheduleReconnect();
  }

  private detach(ws: WebSocket): void {
    ws.onopen = null;
    ws.onmessage = null;
    ws.onclose = null;
    ws.onerror = null;
  }

  /** Let go of the socket without a handshake: nothing it does from here on is heard. */
  private discard(): void {
    const ws = this.ws;
    this.ws = undefined;
    this.clearTimers();
    if (!ws) return;
    this.detach(ws);
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  }

  /** Liveness failed (or a kick): discard the socket without a handshake and reconnect. */
  private lose(reason: string): void {
    if (!this.ws) return;
    const since = this.sincePongMs;
    this.discard();
    this.setConnected(false);
    if (reason === 'liveness') this.emit('lost', { sincePongMs: since });
    this.scheduleReconnect();
  }

  private scheduleReconnect(): void {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer);
    if (this.authBlocked) {
      // Refused credentials do not get better by hammering the hub every 5 s (review item 5).
      this.reconnectTimer = setTimeout(() => this.open(), this.authRetry);
      this.authRetry = Math.min(AUTH_RETRY_MAX_MS, this.authRetry * 2);
      return;
    }
    this.reconnectTimer = setTimeout(() => this.open(), this.backoff);
    this.backoff = Math.min(5000, this.backoff * 2);
  }

  private clearTimers(): void {
    clearInterval(this.pingTimer);
    clearInterval(this.checkTimer);
    clearTimeout(this.attemptTimer);
    this.pingTimer = undefined;
    this.checkTimer = undefined;
    for (const t of this.burstTimers) clearTimeout(t);
    this.burstTimers = [];
  }

  private startPinging(): void {
    clearInterval(this.pingTimer);
    this.pingTimer = setInterval(() => this.ping(), this.pingIntervalMs);
    if (!this.checkTimer) {
      this.lastCheckAt = Date.now();
      this.judgeAfter = 0;
      this.checkTimer = setInterval(() => this.check(), CHECK_MS);
    }
  }

  private check(): void {
    const now = Date.now();
    const late = now - this.lastCheckAt - CHECK_MS;
    this.lastCheckAt = now;
    if (!this.ws || !this.connected) return;
    if (late > STALL_MS && !this.judgeAfter) {
      // This thread was blocked, not necessarily the hub: ask again and judge one live ping period later,
      // after the pongs queued behind this tick (if any) have been read, but no later than one live ping
      // period past the usual limit. Once per stall: a tick that is late again right after (timers throttled
      // in a background tab) judges, so liveness is never put off twice.
      const extra = this.opts.livePingIntervalMs ?? LIVE_PING_MS;
      this.judgeAfter = Math.max(now + 1, Math.min(now + extra, this.lastPong + this.lostAfterMs + extra));
      this.ping();
      return;
    }
    if (now < this.judgeAfter) return;
    this.judgeAfter = 0;
    if (this.sincePongMs >= this.lostAfterMs) this.lose('liveness');
  }

  private ping(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify({ t: 'time.ping', v: PROTOCOL_VERSION, c: Date.now() }));
    } catch {
      /* the close event follows */
    }
  }

  private onMessage(raw: string): void {
    let m: ServerMessage;
    try {
      m = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }
    switch (m.t) {
      case 'welcome': {
        this.backoff = 500;
        this.givenUp = 0;
        this.authBlocked = false;
        this.authRetry = AUTH_RETRY_MS;
        this.lastPong = Date.now();
        // The welcome answers the hello: a round trip from the hello's send to this read (not a zero-RTT sample,
        // which won every later min-RTT selection and kept a late-read welcome's error for the whole page).
        this.clock.addSample(this.helloAt ?? Date.now(), m.hubMs, Date.now());
        this.setConnected(true);
        // A burst of pings for a good initial offset (min-RTT selection); they do not count for liveness.
        this.clearTimers();
        for (let i = 0; i < 4; i++) this.burstTimers.push(setTimeout(() => this.ping(), 30 * i));
        this.startPinging();
        this.emit('welcome', m);
        return;
      }
      case 'time.pong': {
        const p = m as TimePong;
        this.lastPong = Date.now();
        this.clock.addSample(p.c, p.s, Date.now());
        return;
      }
      case 'live.state': {
        // A state that came whole with its id is the copy this connection now holds (the same object from here on).
        if (m.state.resolved && m.resolvedId !== undefined) this.copies.hold(m.resolvedId, m.state.resolved);
        const joined = joinState(m, this.copies);
        if (joined === 'need') {
          // By name, but the copy is not held (a stale hello, a cleared store): nothing is applied, the window
          // keeps its last good state and asks for the whole one (without an id, so the hub sends it whole).
          const now = Date.now();
          if (now - this.lastNeedAt >= NEED_COPY_RETRY_MS) {
            this.lastNeedAt = now;
            this.send({ t: 'live.resync', resolvedId: undefined });
          }
          return;
        }
        if (m.state.mode !== 'live') this.copies.clear();
        this.lastSeq = m.seq;
        this.setLive(m.state.mode === 'live');
        this.emit('state', joined.state === m.state ? m : { ...m, state: joined.state });
        return;
      }
      case 'live.delta':
        this.lastSeq = m.seq;
        if (m.event.k === 'goLive') {
          this.setLive(true);
          if (m.resolvedId !== undefined) this.copies.hold(m.resolvedId, m.event.resolved);
        } else if (m.event.k === 'endService') {
          this.setLive(false);
          this.copies.clear();
        }
        this.emit('delta', m);
        return;
      case 'live.ack':
        this.emit('ack', m);
        return;
      case 'live.ended':
        this.emit('ended', m);
        return;
      case 'library.delta':
        this.emit('library', m);
        return;
      case 'health.summary':
        this.emit('health', m);
        return;
      case 'rooms':
        this.emit('rooms', { live: Array.isArray(m.live) ? m.live : [] });
        return;
      case 'rtc.signal':
        this.emit('rtc', m as RtcSignalIn);
        return;
      case 'preview':
        this.emit('preview', m as PreviewIn);
        return;
      case 'bye':
        // Refused credentials: flag it before the close (and its status event) follows, so listeners can
        // tell an auth refusal from a hub loss.
        if (m.reason === 'unauthorized' || m.reason === 'forbidden') {
          const first = !this.authBlocked;
          this.authBlocked = true;
          this.emit('bye', m);
          if (first) this.emit('auth', { reason: m.reason });
          return;
        }
        this.emit('bye', m);
        // On the main thread a stale app reloads itself; inside a worker the host decides (it sees 'bye').
        if (m.reason === 'version' && typeof document !== 'undefined' && typeof location !== 'undefined')
          setTimeout(() => location.reload(), 500);
        // A newer window took this output's place: never reconnect (the window closes itself).
        if (m.reason === 'superseded') this.stop();
        return;
    }
  }

  private setConnected(c: boolean): void {
    if (this.connected === c) return;
    this.connected = c;
    this.emit('status', { connected: c });
  }
}
