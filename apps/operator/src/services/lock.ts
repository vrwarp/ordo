/**
 * Locking the booth computer (design/34 §5): "Lock now", and by itself after a time when nobody uses it. Locking ends the
 * session; the page stays as it is under the sign-in (App keeps the Shell mounted, as when a session runs out), so
 * unsaved work is kept, the output windows go on and the PIN brings everything back.
 *
 * Without the hub nobody can check a PIN. A booth must still open on a Sunday (§3.4), so then the page is covered and
 * opens with a button, from this computer's own copy, as it does after a reload. The session the hub still has is ended
 * as soon as the hub answers, and the PIN is asked for again.
 */
import { uploadingSince } from '@ordo/client';
import { create } from 'zustand';
import { confirmDialog } from '../components/Confirm.tsx';
import { journalFlushNow } from '../state/draftJournal.ts';
import { useLive } from '../state/live.ts';
import {
  answersAreOld,
  BOOTH,
  endSession,
  isBooth,
  isLeaving,
  JUST_NOW_MS,
  LOCKED,
  onTabs,
  refreshSession,
  roleNow,
  startWithoutHub,
  store,
  stored,
  tellTabs,
  thisApp,
  useSession,
} from '../state/session.ts';
import { toast } from '../state/toasts.ts';
import { flushDebouncedItems } from '../state/unsaved.ts';
import { controller } from './controller.ts';
import { log } from './log.ts';

/** Kept over a reload: this computer was locked, and the hub has not heard of it yet. */
const OWED = 'ordo.op.lockOwed';
/** The last use of any Booth tab of this browser: they share one session, so one tab does not lock another in use. */
const USED = 'ordo.op.lastUse';
const RETRY_MS = 3000;
/** What waits to be saved gets this long before the session ends. */
const FLUSH_MS = 3000;
/** The tab in which it was locked has told the hub by then; if not it was closed, and another one does it. */
const TOLD_MS = 10_000;

export { isBooth };
const owed = (): boolean => stored(OWED) !== null;

type LockState = {
  /** Locked here, and the hub has not ended the session yet: the page is covered whatever the session says. */
  locking: boolean;
};
export const useLock = create<LockState>(() => ({ locking: owed() }));

/** Whether the page is signed out because someone locked it. */
export const lockedHere = (): boolean => useLock.getState().locking || stored(LOCKED) !== null;

type Session = ReturnType<typeof useSession.getState>;

/** Writes down what the hub says of this computer, and that someone has signed in after a lock. */
function note(s: Session): void {
  if (thisApp() !== 'booth' || !s.me || isLeaving()) return;
  const name = s.me.boothComputer?.name;
  if ((stored(BOOTH) ?? undefined) !== name) store(BOOTH, name);
  if (roleNow(s) && !useLock.getState().locking && !owed()) store(LOCKED, undefined);
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** The hub has ended the session: the page is as signed out as it says. */
function ended(): void {
  store(OWED, undefined);
  answersAreOld();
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
/** Tells the hub until it has heard, also after the page was opened without it. `told`: another tab has told it. */
async function tellHub(told = false): Promise<void> {
  if (telling) return;
  telling = true;
  const wasOwed = owed();
  try {
    for (;;) {
      // Never twice when another tab was first: it could end the session of whoever has signed in since.
      told ||= (wasOwed && !owed()) || (await endSession());
      if (told) {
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

/** What is being typed goes to the hub, or is kept here, before the session ends. */
const saveFirst = () =>
  Promise.race([Promise.allSettled([flushDebouncedItems(), journalFlushNow()]), sleep(FLUSH_MS)]);

/**
 * Locked, or signed out, in another tab of this booth computer. They share one session, so this page is covered at once,
 * whether the hub is there to say so or not.
 */
async function lockedElsewhere(): Promise<void> {
  // A page that runs the service alone keeps its keys (`RUNS_ALONE`): the hub refuses it when it is back.
  if (!canLock() || useLock.getState().locking || useLive.getState().authority === 'fallback') return;
  useLock.setState({ locking: true });
  await saveFirst();
  // What one tab writes down the others may read a moment later.
  for (let t = 0; t === 0 || (owed() && t < TOLD_MS); t += 250) await sleep(250);
  await tellHub(!owed());
}

/** At the start of the page: a lock from before the reload goes on. Returns the end of its watch on session and tabs. */
export function resumeLock(): () => void {
  if (owed()) void tellHub();
  note(useSession.getState());
  const onStorage = (e: StorageEvent) => {
    if (e.key !== OWED && e.key !== LOCKED) return;
    if (stored(e.key) !== null) void lockedElsewhere();
    // Somebody has signed in there: the cover goes here too, and with it the card over a service (App.tsx, `mayNotRun`).
    else if (e.key === LOCKED && !useLock.getState().locking && roleNow(useSession.getState()) !== 'operate')
      void refreshSession();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  const offs = [
    useSession.subscribe(note),
    onTabs((m) => {
      if (m.t === 'lock' && (Date.now() - m.at < JUST_NOW_MS || stored(LOCKED) !== null))
        void lockedElsewhere();
    }),
  ];
  return () => {
    for (const off of offs) off();
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** Whether this browser is a booth computer with someone signed in: what can be locked. */
export function canLock(s: Session = useSession.getState()): boolean {
  return thisApp() === 'booth' && isBooth(s) && roleNow(s) !== null;
}

/** This PC shows the service without the hub: its keys are all there is, so nothing may cover the page. */
const RUNS_ALONE =
  'This computer is currently running the service without the hub, so it can’t be locked. Lock it after the service ends.';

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
      'Locking stops the upload. To resume it later, choose the same file again.',
      'Lock',
      true,
    ))
  )
    return;
  if (mayLock()) await lock();
}

async function lock(): Promise<void> {
  // Covered first, in every tab; then what is being typed goes to the hub, and only then the session.
  useLock.setState({ locking: true });
  store(OWED, '1');
  store(LOCKED, '1');
  tellTabs({ t: 'lock', at: Date.now() });
  await saveFirst();
  await tellHub();
}

/**
 * Opens a locked page while the hub does not answer, from this computer's own copy (design/34 §3.4). It opens to run a
 * service, whoever used it last: nobody can enter the operate PIN now. When the hub is back it refuses the ended session,
 * and the PIN is asked for.
 */
export function openWithoutHub(): void {
  log('warn', 'opened without the PIN: the hub does not answer');
  startWithoutHub();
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
