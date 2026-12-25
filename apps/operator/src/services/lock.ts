/**
 * Locking the booth computer (design/32 §5): "Lock now", and by itself after a time when nobody uses it. Locking ends the
 * session; the page stays as it is under the sign-in (App keeps the Shell mounted, as when a session runs out), so
 * unsaved work is kept, the output windows go on and the PIN brings everything back.
 *
 * Without the hub nobody can check a PIN. A booth must still open on a Sunday (§3.4), so then the page is covered and
 * opens with a button, from this computer's own copy, as it does after a reload. The session the hub still has is ended
 * as soon as the hub answers, and the PIN is asked for again.
 */
import { api, ApiFailure, uploadingSince } from '@ordo/client';
import { ROUTES } from '@ordo/protocol';
import { create } from 'zustand';
import { confirmDialog } from '../components/Confirm.tsx';
import { journalFlushNow } from '../state/draftJournal.ts';
import { useLive } from '../state/live.ts';
import { roleNow, refreshSession, thisApp, useSession } from '../state/session.ts';
import { toast } from '../state/toasts.ts';
import { flushDebouncedItems } from '../state/unsaved.ts';
import { controller } from './controller.ts';
import { log } from './log.ts';

/** Kept over a reload: this computer was locked, and the hub has not heard of it yet. */
const OWED = 'ordo.op.lockOwed';
/** The last use of any Booth tab of this browser: they share one session, so one tab does not lock another in use. */
const USED = 'ordo.op.lastUse';
/**
 * Kept from a lock until the next sign-in, for every tab: a session that ended in another way (the PIN was changed, access
 * was taken away) looks the same, and must not be called a lock.
 */
const LOCKED = 'ordo.op.locked';
/** The name of the booth computer this is, as the hub said last: a page that starts without the hub locks too. */
const BOOTH = 'ordo.op.boothComputer';
const RETRY_MS = 3000;
/** What waits to be saved gets this long before the session ends. */
const FLUSH_MS = 3000;

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string | undefined): void => {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
};
const owed = (): boolean => stored(OWED) !== null;

type LockState = {
  /** Locked here, and the hub has not ended the session yet: the page is covered whatever the session says. */
  locking: boolean;
};
export const useLock = create<LockState>(() => ({ locking: owed() }));

/** Whether the page is signed out because someone locked it. */
export const lockedHere = (): boolean => useLock.getState().locking || stored(LOCKED) !== null;

type Session = ReturnType<typeof useSession.getState>;
/** Whether this browser is a booth computer: what the hub says, or said last while it is away. */
export const isBooth = (s: Session): boolean =>
  s.me ? !!s.me.boothComputer : thisApp() === 'booth' && stored(BOOTH) !== null;

/** Writes down what the hub says of this computer, and that someone has signed in after a lock. */
function note(s: Session): void {
  if (thisApp() !== 'booth' || !s.me) return;
  const name = s.me.boothComputer?.name;
  if ((stored(BOOTH) ?? undefined) !== name) store(BOOTH, name);
  if (roleNow(s) && !useLock.getState().locking && !owed()) store(LOCKED, undefined);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Ends the session at the hub; false when the hub did not answer, or not now (it is restarting). A hub that refuses will
 * refuse again: then the page is as signed out as the hub says, and never stays covered with no way back.
 */
async function endSession(): Promise<boolean> {
  try {
    await api(ROUTES.logout, { method: 'POST' });
    return true;
  } catch (e) {
    return e instanceof ApiFailure && e.status >= 400 && e.status < 500 && e.status !== 429;
  }
}

/** The hub has ended the session: the page is as signed out as it says. */
function ended(): void {
  store(OWED, undefined);
  const { me } = useSession.getState();
  // The socket of the ended session may be refused only after someone has signed in again: then it comes back at once
  // with the new one, not at the slow pace of a refused client.
  const core = controller()?.core;
  const off = core?.on('auth', () => {
    off?.();
    if (roleNow(useSession.getState())) core.hubResume();
  });
  // In one step with taking the cover away, so the page never shows in between; the hub's own answer follows.
  if (me) useSession.setState({ me: { ...me, role: null, person: undefined, cap: undefined } });
  useLock.setState({ locking: false });
  void refreshSession();
}

let telling = false;
/** Tells the hub until it has heard, also after the page was opened without it. */
async function tellHub(): Promise<void> {
  if (telling) return;
  telling = true;
  try {
    while (owed()) {
      if (await endSession()) {
        // Started without the hub, the page does not know yet how one signs in here. It stays covered until it does.
        if (!useSession.getState().me) await refreshSession();
        if (useSession.getState().me) return ended();
      }
      await sleep(RETRY_MS);
    }
  } finally {
    telling = false;
  }
}
/** At the start of the page: a lock from before the reload goes on. Returns the end of its watch on the session. */
export function resumeLock(): () => void {
  if (owed()) void tellHub();
  note(useSession.getState());
  return useSession.subscribe(note);
}

/** Whether this browser is a booth computer with someone signed in: what can be locked. */
export function canLock(s: Session = useSession.getState()): boolean {
  return thisApp() === 'booth' && isBooth(s) && roleNow(s) !== null;
}

/** This PC shows the service without the hub: its keys are all there is, so nothing may cover the page. */
const RUNS_ALONE =
  'This computer runs the service without the hub now, so it cannot be locked. Lock it when the service has ended.';

/** Whether it can be locked at this moment; says why not when this computer runs the service alone. */
function mayLock(): boolean {
  if (!canLock() || useLock.getState().locking) return false;
  if (useLive.getState().authority !== 'fallback') return true;
  toast(RUNS_ALONE, 'warn', 8000);
  return false;
}

/** "Lock now". Asks first when that would stop an upload. */
export async function lockNow(): Promise<void> {
  if (!mayLock()) return;
  if (
    uploadingSince() !== undefined &&
    !(await confirmDialog(
      'An upload is running',
      'Locking stops it. To go on with it later, choose the same file again.',
      'Lock',
      true,
    ))
  )
    return;
  if (mayLock()) await lock();
}

async function lock(): Promise<void> {
  // Covered first; then what is being typed goes to the hub, and only then the session.
  useLock.setState({ locking: true });
  store(OWED, '1');
  store(LOCKED, '1');
  await Promise.race([Promise.allSettled([flushDebouncedItems(), journalFlushNow()]), sleep(FLUSH_MS)]);
  await tellHub();
}

/**
 * Opens a locked page while the hub does not answer, from this computer's own copy (design/32 §3.4). It opens to run a
 * service, whoever used it last: nobody can enter the operate PIN now. When the hub is back it refuses the ended session,
 * and the PIN is asked for.
 */
export function openWithoutHub(): void {
  log('warn', 'opened without the PIN: the hub does not answer');
  useSession.setState({
    status: 'offline',
    me: undefined,
    error: undefined,
    offlineRole: 'operate',
    offlinePerson: undefined,
  });
  useLock.setState({ locking: false });
  // The core held still because the hub had refused it; now the hub is gone, and it may have to run a service.
  controller()?.core.hubResume();
}

// ---- locking after a time ----

/** Set by the output services (services/operateServices.ts): this tab shows the outputs. */
let showsOutputs: () => boolean = () => false;
export const setShowsOutputs = (fn: () => boolean): void => {
  showsOutputs = fn;
};

export type IdleInput = {
  now: number;
  /** When someone last used this computer. */
  lastUse: number;
  /** `MeBoothComputer.lockAfterMin`; 0 or absent: never. */
  lockAfterMin?: number;
  /** The hub has said what is live, and is connected: before that nobody knows whether a service runs. */
  known: boolean;
  live: boolean;
  /** This PC runs the service without the hub, or shows the outputs. */
  outputs: boolean;
  /** Since when files have been on their way to the hub, if any are: they would stop. */
  uploading?: number;
};
/** An upload that hangs does not keep the computer open for ever. */
const UPLOAD_MS = 2 * 3_600_000;

/**
 * What the clock does at a tick: `hold`: a service or an upload runs, which counts as use, so that the time starts when it
 * has ended. Not knowing is no use: the time goes on, and is looked at again when the hub is back.
 */
export function idleStep(i: IdleInput): 'lock' | 'hold' | 'wait' {
  if (!i.lockAfterMin || i.lockAfterMin <= 0) return 'wait';
  if (i.live || i.outputs) return 'hold';
  if (i.uploading !== undefined && i.now - i.uploading < UPLOAD_MS) return 'hold';
  if (!i.known) return 'wait';
  return i.now - i.lastUse >= i.lockAfterMin * 60_000 ? 'lock' : 'wait';
}

const INPUT = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
const TICK_MS = 5000;

/** Someone at the computer: not a script's event, nor the move a browser reports when the page moves under the pointer. */
export function isUse(
  e: Pick<Event, 'isTrusted' | 'type'> & { movementX?: number; movementY?: number },
): boolean {
  return e.isTrusted && !(e.type === 'pointermove' && !e.movementX && !e.movementY);
}

/** Watches for use while signed in, and locks a booth computer that has a time set. Returns its removal. */
export function installIdleLock(): () => void {
  let lastUse = Date.now();
  let told = 0;
  const used = (at = Date.now()) => {
    lastUse = at;
    if (at - told < TICK_MS) return;
    told = at;
    store(USED, String(at));
  };
  const tick = () => {
    const now = Date.now();
    const s = useSession.getState();
    if (!canLock(s) || useLock.getState().locking) return;
    const l = useLive.getState();
    const other = Number(stored(USED));
    const step = idleStep({
      now,
      // A clock set back must not make the last use lie in the future for ever.
      lastUse: Math.max(lastUse, other <= now ? other : 0),
      lockAfterMin: s.me?.boothComputer?.lockAfterMin,
      known: l.stateKnown && l.hubConnected,
      live: l.state.mode === 'live',
      outputs: l.authority === 'fallback' || showsOutputs(),
      uploading: uploadingSince(),
    });
    // Told to the other tabs too: one without the outputs does not know that this one shows them.
    if (step === 'hold') used(now);
    else if (step === 'lock') void lock();
  };
  const onInput = (e: Event) => {
    if (!isUse(e)) return;
    // A computer that slept had no ticks: whoever wakes it finds it locked, their first move does not keep it open.
    if (Date.now() - lastUse > 2 * TICK_MS) tick();
    if (!useLock.getState().locking) used();
  };
  for (const t of INPUT) window.addEventListener(t, onInput, { capture: true, passive: true });
  const timer = setInterval(tick, TICK_MS);
  return () => {
    clearInterval(timer);
    for (const t of INPUT) window.removeEventListener(t, onInput, { capture: true });
  };
}
