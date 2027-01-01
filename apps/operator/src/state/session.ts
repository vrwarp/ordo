import { api, ApiFailure, DEMO, setApiApp, setApiPerson } from '@ordo/client';
import {
  NO_ROOM,
  type AuthMeRes,
  type MePerson,
  type OrdoApp,
  ROUTES,
  type SessionCap,
} from '@ordo/protocol';
import { create } from 'zustand';
import { thisIsPhone } from '../lib/layout.ts';
import { personHeader } from '../lib/personHeader.ts';
import {
  boothInUse,
  boothLater,
  boothOwed,
  copiesWait,
  type Forget,
  forgetCopies,
  isEnded,
  signedInAs,
  tellShows,
  willForget,
} from './copies.ts';
import { rememberRoom, startRoom } from './roomKey.ts';
import {
  journalClearAll,
  journalFlushNow,
  markBypassBeforeUnload,
  setDraftAuthor,
  setDraftScope,
} from './draftJournal.ts';

const LAST_ROLE = 'ordo.op.lastRole';
/** Beside LAST_ROLE when a person was signed in (design/34 §3.4): whose copy an offline start opens. */
const LAST_PERSON = 'ordo.op.lastPerson';
/** A person signed out here while the hub was away: it hears of it before anything else is asked. */
const SIGN_OUT = 'ordo.op.signOut';
/** Who signed out here last, and when: this person's other tabs leave their pages (`watchOtherTabs`). */
const SIGNED_OUT = { decks: 'ordo.op.signedOut', booth: 'ordo.op.signedOutBooth' };
/** The name of the booth computer this is, as the hub said last: a page that starts without the hub is on one too. */
export const BOOTH = 'ordo.op.boothComputer';
/**
 * Kept from a lock until the next sign-in, for every tab: a session that ended in another way (the PIN was changed, access
 * was taken away) looks the same, and must not be called a lock.
 */
export const LOCKED = 'ordo.op.locked';
/** sessionStorage: "Keep me signed in" as it was chosen on the way to Google (views/auth/arrival.ts). */
export const KEEP_CHOICE = 'ordo.signin.keep';

/** Which of the two front doors this page is. Each entry says so before anything else runs (main.tsx, decks/main.tsx). */
let app: OrdoApp = 'booth';
export function startApp(a: OrdoApp): void {
  app = a;
  setApiApp(a);
  // Decks is a person's own and in no room.
  if (a === 'booth') startRoom();
}
export const thisApp = (): OrdoApp => app;

export const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
export const store = (key: string, value: string | undefined): void => {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* storage unavailable */
  }
};

/**
 * What a session may do in this app, as today's two roles: in Decks everyone edits; in Booth `prepare` is the edit role
 * and `run` the operate role, which the hub has put in `me.role` already.
 */
export function roleOf(me: AuthMeRes | undefined, of: OrdoApp = app): 'operate' | 'edit' | null {
  if (of === 'decks' && me?.person) return me.person.decks ? 'edit' : null;
  return me?.role === 'operate' || me?.role === 'edit' ? me.role : null;
}

/**
 * Whose copies this page keeps on the computer (core/storeKeys.ts `scoped`): in Decks, each person's own. Booth's are
 * the same for everyone who may open Booth, since it holds only what is shared with Booth.
 */
export const scopeOf = (me: AuthMeRes | undefined, of: OrdoApp = app): string =>
  of === 'decks' && me?.person ? me.person.id : '';

/** Whether the library may stay on this computer: not for a person who did not ask to stay signed in. */
export const keepsCopy = (me: AuthMeRes | undefined): boolean =>
  !me?.person || me.person.keep || isBoothPage(me);

/** Booth on the booth computer. Decks there is a person's own, as on any shared computer. */
const isBoothPage = (me: AuthMeRes | undefined): boolean => app === 'booth' && !!me?.boothComputer;

export type { SessionCap };

/** The caps a client knows (the protocol's SessionCap), for reading the hub's answer defensively. */
const KNOWN_CAPS: readonly SessionCap[] = ['full', 'light', 'view'];
const knownCap = (v: unknown): v is SessionCap => KNOWN_CAPS.includes(v as SessionCap);

/**
 * A session's cap (design/28 §3.2, the protocol's `SessionCap`): 'full' (as today: the venue PC, an iPad),
 * 'light' (a phone) or 'view', from `AuthMeRes.cap`. Read defensively, as the hub's data may come from an older
 * or newer build: no cap is 'full' (an older hub, or an uncapped session), an unknown one is 'view' (the
 * narrowest).
 */
export function capOf(me: AuthMeRes | undefined | null): SessionCap {
  const cap: unknown = me?.cap satisfies AuthMeRes['cap'];
  if (cap === undefined || cap === null) return 'full';
  return knownCap(cap) ? cap : 'view';
}

/**
 * The hub grants this cap on sign-in (`AuthMeRes.caps` lists it; absent or malformed: an older hub that grants
 * none).
 */
export function hubGrants(me: AuthMeRes | undefined | null, cap: SessionCap): boolean {
  const caps: unknown = me?.caps satisfies AuthMeRes['caps'];
  if (!Array.isArray(caps) || caps.length > 16) return false;
  return caps.includes(cap);
}

/**
 * Pre-upgrade phones (design/28 owner question 12): a phone that signed in before caps holds an uncapped session
 * (12 h, often with a remembered device) that its polls keep alive. Signed in, on a phone, with a hub that grants
 * `light` and an uncapped session: sign out once, so the next sign-in asks for the cap. `flag` is the
 * sessionStorage mark of RESIGN_KEY: once set, never again in this tab (no loop if the sign-out did not take).
 */
export function phoneMustSignInAgain(
  me: AuthMeRes | undefined | null,
  phone: boolean,
  flag: string | null,
): boolean {
  if (!phone || flag !== null || !me) return false;
  if (me.role !== 'operate' && me.role !== 'edit') return false;
  return hubGrants(me, 'light') && capOf(me) === 'full';
}

/** sessionStorage: 'signed-out' after the one sign-out (the sign-in says why), 'done' once signed in again. */
export const RESIGN_KEY = 'ordo.op.phoneSignIn';

export function readResignFlag(): string | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(RESIGN_KEY);
  } catch {
    return null;
  }
}

/** Store the mark; false where sessionStorage is unavailable (then the phone is never signed out: no loop). */
export function writeResignFlag(value: 'signed-out' | 'done'): boolean {
  try {
    sessionStorage.setItem(RESIGN_KEY, value);
    return sessionStorage.getItem(RESIGN_KEY) === value;
  } catch {
    return false;
  }
}

type SessionState = {
  status: 'loading' | 'ready' | 'offline' | 'error';
  me?: AuthMeRes;
  error?: string;
  /** Role used when the hub is unreachable at startup (fallback after an operator reload). */
  offlineRole?: 'operate' | 'edit';
  /** The person whose copy an offline start opened. */
  offlinePerson?: LastPerson;
  /**
   * Whose sign-in ended here without "Sign out": the sign-in page says why it asks again (design/34 §3.3). With their
   * teams and Booth when they were signed in on this page, which goes on showing what it showed them.
   */
  ended?: LastPerson & Partial<Pick<MePerson, 'teams' | 'booth'>>;
  /** "Sign out" was pressed, and the hub is being told. */
  signingOut?: boolean;
};

/** `keep` is absent on what an older build wrote down. */
export type LastPerson = Pick<MePerson, 'id' | 'name' | 'until'> & {
  keep?: boolean;
  /** They may only look at Booth: an offline start knows it too. */
  looks?: boolean;
};

/** Is this someone who only looks here (Booth: view; design/28 §17.10)? They get the phone's pages on every device. */
export const looksOnly = (s: Pick<SessionState, 'me' | 'offlinePerson'>): boolean =>
  s.me ? capOf(s.me) === 'view' : app === 'booth' && !!s.offlinePerson?.looks;

export const useSession = create<SessionState>(() => ({ status: 'loading' }));

/** Whether this browser is a booth computer: what the hub says, or said last while it is away. */
export const isBooth = (s: Pick<SessionState, 'me'>): boolean =>
  s.me ? !!s.me.boothComputer : app === 'booth' && stored(BOOTH) !== null;

/** Booth here opens to run a service, whoever used it last (`lastSignedIn`). */
export const opensToRun = (): boolean => app === 'booth' && isBooth(useSession.getState());

export function currentRole(): 'operate' | 'edit' | null {
  return roleNow(useSession.getState());
}

/** The role of the session, or of the offline start; for a component: `useSession(roleNow)`. */
export const roleNow = (s: Pick<SessionState, 'me' | 'offlineRole'>): 'operate' | 'edit' | null =>
  s.me ? roleOf(s.me) : (s.offlineRole ?? null);

/** Whose copies are open now: the session's, or those an offline start opened. */
export const scopeNow = (): string => {
  const s = useSession.getState();
  return s.me ? scopeOf(s.me) : app === 'decks' ? (s.offlinePerson?.id ?? '') : '';
};

/** Non-empty scope reserved for local-only Guest Decks so guest shows never collide with PIN scope ''. */
export const GUEST_SCOPE = 'guest';

/** Whose copies the page that is open keeps, after their sign-in ended too. */
export const pageScope = (): string => running?.scope ?? scopeNow();

/** The session error while the hub cannot be reached at all (the compact layout words it its own way). */
export const HUB_UNREACHABLE = 'The hub isn’t reachable. Trying again…';

/** Requests of `refreshSession` in the order they were sent: an old answer never replaces a newer one. */
let asked = 0;
let answered = 0;
const isOld = (n: number): boolean => {
  if (n < answered) return true;
  answered = n;
  return false;
};
/** The session has just ended: what the hub said of it before, and is still on its way, is old. */
export const answersAreOld = (): void => {
  answered = asked + 1;
};

/** This page is on its way out: whatever the hub says now is not for it any more. */
let leaving = false;
export const isLeaving = (): boolean => leaving;

/** A phone goes home with its owner and gets lost, so Booth's copy on one ends (design/28 §3.10). The booth computer's stays. */
const onPhone = (): boolean => app === 'booth' && !DEMO && thisIsPhone();
/** How long a phone that has not reached the hub shows what it has. */
const COPY_MS = 14 * 86_400_000;
export const COPY_OLD =
  'This phone has not reached ordo for 14 days, so its copy of the library is gone. Sign in when ordo can be reached.';
/** The last contact is written by the page (lib/freshness.ts); without one the copy is as new as anybody knows. */
const copyIsOld = (): boolean => {
  const at = Number(stored('ordo.op.lastContact') ?? Number.NaN);
  return Number.isFinite(at) && Date.now() - at > COPY_MS;
};
/** Nobody opens Booth's copy on this phone again without signing in. What was typed and not saved waits for them. */
function endPhoneCopy(): void {
  nobodyHere();
  const what: Forget = { ...copiesOf(''), keepDrafts: true };
  // A page that runs would write its copy again: the next one takes it.
  if (running) willForget(what);
  else void forgetCopies(what).catch(() => undefined);
}

/** Asks the hub who is here. */
export async function refreshSession(): Promise<void> {
  await ask(false);
}

let quietly: Promise<boolean> | undefined;
/**
 * The same for a page that goes on as it is unless the answer is another one: whoever is signed in may have lost or been
 * given something meanwhile. False when the hub did not say.
 */
export function askQuietly(): Promise<boolean> {
  quietly ??= ask(true).finally(() => {
    quietly = undefined;
  });
  return quietly;
}

/** The hub refused to save something for what this sign-in is (`forbidden`), which the page would have known: it asks. */
export function askIfRefused(e: unknown): void {
  if (e instanceof ApiFailure && e.status === 403 && e.code === 'forbidden') void askQuietly();
}

/** When the hub last named somebody who is signed in here. */
let namedAt = 0;
async function ask(quiet: boolean, again = false): Promise<boolean> {
  if (leaving) return false;
  const n = ++asked;
  try {
    await finishSignOut();
    // The booth computer opens for a service whatever has failed (design/34 §3.4): a silent hub is one that is away.
    const booth = app === 'booth' && stored(BOOTH) !== null;
    // Decks on a computer that keeps somebody signed in opens from here where the Wi-Fi leads nowhere (design/43).
    const kept = !quiet && app === 'decks' && !!lastSignedIn();
    const me = await (booth || kept
      ? inTime(kept ? KEPT_OPEN_MS : OPEN_MS, (signal) => api<AuthMeRes>(ROUTES.me, { signal }))
      : api<AuthMeRes>(ROUTES.me));
    if (isOld(n) || leaving) return true;
    // Another tab signs out, and this was said before.
    if (!again && stored(SIGN_OUT)) return ask(quiet, true);
    if (
      !quiet &&
      phoneMustSignInAgain(me, thisIsPhone(), readResignFlag()) &&
      writeResignFlag('signed-out')
    ) {
      await logout();
      return true;
    }
    const role = roleOf(me);
    if (role && running && running.scope !== GUEST_SCOPE && running.scope !== scopeOf(me)) {
      // Someone else signed in over this page: nothing on it is theirs. What a PIN's page had typed waits for the PIN; a
      // person's goes, since they are not coming back to a computer that is somebody else's now.
      const theirs = DEMO || !running.scope ? undefined : copiesOf(running.scope);
      if (theirs) willForget(theirs);
      remember(role, me.person);
      await leavePage(theirs);
      return true;
    }
    if (app === 'decks') settleCopies(me, role);
    if (role) {
      namedAt = Date.now();
      remember(role, me.person);
      if (app === 'booth') boothInUse();
      setDraftScope(scopeOf(me));
      setDraftAuthor(me.person?.id);
      setApiPerson(personHeader(app, scopeOf(me)));
    }
    if (me.person) forgetKeepChoice();
    if (onPhone() && !role && stored(LAST_ROLE) !== null) endPhoneCopy();
    const was = useSession.getState();
    if (app === 'decks' && role && !me.person && !(was.me && roleOf(was.me))) tellTabs({ t: 'who?' });
    if (app === 'booth' && !role && !running && !isBoothPage(me) && boothOwed()) void forgetOwedBooth();
    // Nothing is new: nothing on the page is drawn again.
    if (was.status === 'ready' && !was.error && JSON.stringify(was.me) === JSON.stringify(me)) return true;
    useSession.setState({
      status: 'ready',
      me,
      ended:
        me.role || me.person || isBoothPage(me)
          ? undefined
          : (was.ended ?? was.me?.person ?? was.offlinePerson ?? storedPerson()),
      error: undefined,
      offlineRole: undefined,
      offlinePerson: undefined,
    });
    return true;
  } catch (e) {
    // The room this computer was set to is gone (design/39 §4): the page starts in the first one and asks again.
    if (!leaving && e instanceof ApiFailure && e.code === NO_ROOM && app === 'booth') {
      rememberRoom(undefined);
      location.reload();
      return false;
    }
    if (quiet || leaving || isOld(n)) return false;
    if (e instanceof ApiFailure && e.status > 0 && e.status < 500) {
      useSession.setState({ status: 'error', error: e.message });
      return false;
    }
    // Hub unreachable. If this device was signed in before, continue offline from the local cache.
    if (onPhone() && stored(LAST_ROLE) !== null && copyIsOld()) {
      endPhoneCopy();
      useSession.setState({ status: 'error', me: undefined, error: COPY_OLD });
      if (running) startAgain();
      return false;
    }
    const last = lastSignedIn();
    if (last) {
      const scope = app === 'decks' ? (last.person?.id ?? '') : '';
      setDraftScope(scope);
      setDraftAuthor(last.person?.id);
      setApiPerson(personHeader(app, scope));
      useSession.setState({ status: 'offline', offlineRole: last.role, offlinePerson: last.person });
    } else useSession.setState({ status: 'error', error: HUB_UNREACHABLE });
    return false;
  }
}

/**
 * Opens Booth on a booth computer while nobody can check a PIN (design/34 §3.4). It opens to run a service, whoever used
 * it last, and does so by itself after a reload.
 */
export function startWithoutHub(): void {
  remember('operate', undefined);
  useSession.setState({
    status: 'offline',
    me: undefined,
    error: undefined,
    offlineRole: 'operate',
    offlinePerson: undefined,
  });
}

function remember(role: 'operate' | 'edit', p: MePerson | undefined): void {
  const last: LastPerson | undefined = p && {
    id: p.id,
    name: p.name,
    until: p.until,
    keep: p.keep,
    looks: p.booth === 'view',
  };
  store(LAST_ROLE, role);
  store(LAST_PERSON, last && JSON.stringify(last));
}
function nobodyHere(): void {
  store(LAST_ROLE, undefined);
  store(LAST_PERSON, undefined);
}

function storedPerson(): LastPerson | undefined {
  try {
    const raw = stored(LAST_PERSON);
    return raw ? (JSON.parse(raw) as LastPerson) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Who was signed in here last. In Decks a person's copy opens until their session's last day (design/34 §3.3). Booth's
 * opens after it too: it may be the computer that runs the service, and a session never ends one. The booth computer opens
 * to run it, also when it was used last to prepare (§3.4); signed out, it asks first (App.tsx).
 */
function lastSignedIn(): { role: 'operate' | 'edit'; person?: LastPerson } | undefined {
  const last = stored(LAST_ROLE);
  if (last !== 'operate' && last !== 'edit') return undefined;
  const role = app === 'booth' && stored(BOOTH) !== null ? 'operate' : last;
  const person = storedPerson();
  if (!person) return { role };
  if (app === 'decks' && (isEnded(person.id) || !(Date.parse(person.until) > Date.now()))) return undefined;
  return { role, person };
}

/** Booth's copies waited for a service to end (`boothLater`), and no tab runs one now. */
async function forgetOwedBooth(): Promise<void> {
  if ((await serviceElsewhere()) || running || stored(LAST_ROLE) !== null) return;
  // Written down again as something to do now, which is finished even when this page is closed.
  boothInUse();
  await forgetCopies(copiesOf('')).catch(() => undefined);
}

/** The core that runs in this page (services/controller.ts), if any. */
type Running = {
  /** Whose copies it keeps (`scopeOf`). */
  scope: string;
  /** Whether a service is on: Booth's copies are in use. */
  serviceRuns?(): boolean;
  /** Stop it, so that it writes nothing more; says whether a service was running on this computer. */
  stop(): { serviceRuns: boolean };
};
let running: Running | undefined;
let owner: Pick<MePerson, 'id' | 'name'> | undefined;
export const setRunning = (r: Running | undefined): void => {
  const s = useSession.getState();
  running = r;
  owner = r?.scope ? (s.me?.person ?? s.offlinePerson) : undefined;
};
/** Whose page is open here, after their sign-in ended too; nobody's in Booth, and after a PIN. */
export const pageOwner = (): Pick<MePerson, 'id' | 'name'> | undefined => owner;

/**
 * The show this page runs (services/show.ts), if any: ends it, and is done when its window has closed. A show belongs to
 * whoever signed in, so it ends with leaving (design/34 §3.3).
 */
let endShow: (() => Promise<void>) | undefined;
export const setShowEnd = (fn: (() => Promise<void>) | undefined): void => {
  endShow = fn;
};
export const runsShow = (): boolean => !!endShow;

/** The person whose copies this page has forgotten: once is enough, however often the hub is asked. */
let forgot: string | undefined;
/**
 * In Decks, once the hub has said who is signed in here: the copies of a person whose sign-in ended go, and so does what
 * waited for anyone but the one here now (state/copies.ts). Booth's stay: it may be what runs the service (design/34 §3.4).
 * Not waited for: the page opens meanwhile, and what is not done when it closes is done by the next one.
 */
function settleCopies(me: AuthMeRes, role: 'operate' | 'edit' | null): void {
  // The demo's sample people are one visitor, and the work of each stays with whose it was.
  if (DEMO || running?.scope === GUEST_SCOPE) return;
  const now = me.person?.id;
  const starts = !running;
  const before = running?.scope || storedPerson()?.id;
  if (before && (!role || before !== now) && forgot !== before) {
    // With a core running, the page tells it (services/controller.ts), or it would write its copy again.
    if (starts) forgot = before;
    // When somebody else is here, `signedInAs` takes all of it.
    void copiesWait(before, starts && (before === now || !(role || now))).catch(() => undefined);
  }
  if (!role && !now) return;
  forgot = role ? undefined : forgot;
  void signedInAs(now ?? '', !!role, starts).catch(() => undefined);
}

/** What signing out of this app deletes: Decks' copies are each person's own, Booth's are one for all. */
const copiesOf = (scope: string): Forget => ({ scope, service: app === 'booth' });

/**
 * Leaves a page that is somebody else's, or nobody's, now: stops all it runs and starts it again. Without `forget` what
 * is typed and not saved waits here, with the copies.
 */
async function leavePage(forget: Forget | undefined): Promise<void> {
  leaving = true;
  // Before anything is waited for: a page that is closed meanwhile leaves the rest to the next one.
  if (forget) willForget(forget);
  if (forget?.scope) tellShows({ who: forget.scope });
  const kept = forget ? undefined : journalFlushNow();
  if (typeof document !== 'undefined') document.documentElement.style.visibility = 'hidden';
  markBypassBeforeUnload(true);
  const core = running;
  running = undefined;
  // One that a PIN began goes on without its sign-in, as ever: the next page takes it up (services/show.ts).
  if (core?.scope || forget?.scope) await limited(endShow?.());
  const serviceRuns = core?.stop().serviceRuns;
  await limited(kept);
  // A service that goes on after the next sign-in, as ever: Booth's copies stay until it has ended.
  if (forget?.service && serviceRuns) boothLater();
  else if (forget) {
    // The address of a deck of theirs says nothing to whoever comes next.
    location.hash = HOME[app];
    // What is queued, or it would be written after the drafts were deleted.
    await limited(journalClearAll());
    await limited(forgetCopies(forget));
  }
  startAgain();
}
const HOME = { decks: '#/', booth: '#/live' };
function startAgain(): void {
  location.reload();
  // Should the browser not do it, the page is still one that asks who is here.
  leaving = false;
}
/** A browser that does not answer must not hold up the leaving. What is left is finished by the next page (copies.ts). */
const limited = (p: Promise<void> | undefined): Promise<unknown> =>
  Promise.race([p?.catch(() => undefined), new Promise((r) => setTimeout(r, 2000))]);

// ---- the other tabs ----

/** `keep`: the copies stay on this computer, those of a PIN and of a service that runs. */
type SignedOut = { scope: string; at: number; keep?: boolean };
/** What the tabs of one app tell each other. Not only by what is stored: a browser may refuse to store anything. */
export type TabMsg =
  /** Somebody signed out, and their pages close. */
  | ({ t: 'out' } & SignedOut)
  /** The booth computer was locked, or signed out: its pages are covered (services/lock.ts). */
  | { t: 'lock'; at: number }
  /** Somebody signed in with a PIN, which is written down nowhere: ask who is here. */
  | { t: 'who?' }
  /** Whether a service runs in another tab, and that it does. */
  | { t: 'service?' }
  | { t: 'service' };
/** Something said this long ago has just happened: nobody can have signed in since. */
export const JUST_NOW_MS = 2000;
const ANSWER_MS = 250;

let channel: BroadcastChannel | undefined;
/** One for the page, so that it does not hear itself. Under one address the other app has its own. */
const tabs = (): BroadcastChannel | undefined => {
  if (typeof BroadcastChannel === 'undefined') return undefined;
  channel ??= new BroadcastChannel(`ordo-tabs-${app}`);
  return channel;
};
export const tellTabs = (m: TabMsg): void => tabs()?.postMessage(m);
export function onTabs(fn: (m: TabMsg) => void): () => void {
  const ch = tabs();
  const heard = (e: MessageEvent<TabMsg>) => fn(e.data);
  ch?.addEventListener('message', heard);
  return () => ch?.removeEventListener('message', heard);
}

/** A service this tab knows nothing of: another one runs it, without the hub. */
async function serviceElsewhere(): Promise<boolean> {
  let found = false;
  const off = onTabs((m) => {
    if (m.t === 'service') found = true;
  });
  tellTabs({ t: 'service?' });
  await new Promise((r) => setTimeout(r, ANSWER_MS));
  off();
  return found;
}

/**
 * The tabs of a browser share one sign-in. When a person signs out in one, the others show what is theirs to whoever sits
 * down next, so they leave too; and in Decks, when somebody signs in, they ask who it is. A tab the browser had put to
 * sleep hears of neither, and looks when it is back. In Booth a tab with a service stays, and so do those of a booth
 * computer, under the sign-in (services/lock.ts).
 */
export function watchOtherTabs(): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const since = Date.now();
  const look = (out = signedOutHere(), justNow = false) => {
    if (leaving || running?.scope === GUEST_SCOPE) return;
    if (running && out?.scope === running.scope && out.at >= since && (app === 'booth' || out.scope)) {
      const again = app === 'booth' ? stored(LAST_ROLE) !== null : storedPerson()?.id === out.scope;
      // Of a tab with a service, also when it has ended: somebody has signed in again, and this page knows who.
      if (app === 'booth' && (running.serviceRuns?.() || (again && namedAt > out.at))) return;
      // Signed in again meanwhile: the copies are in use.
      void leavePage(out.keep || (again && !justNow) ? undefined : copiesOf(out.scope));
      return;
    }
    if (app === 'booth') return;
    const s = useSession.getState();
    if (s.status !== 'loading' && storedPerson()?.id !== (s.me?.person ?? s.offlinePerson)?.id)
      void refreshSession();
  };
  const off = onTabs((m) => {
    if (m.t === 'out') look(m, Date.now() - m.at < JUST_NOW_MS);
    else if (m.t === 'who?') {
      if (app === 'decks' && useSession.getState().status !== 'loading') void refreshSession();
    } else if (m.t === 'service?' && running?.serviceRuns?.()) tellTabs({ t: 'service' });
  });
  const onStorage = (e: StorageEvent) => {
    if (e.key === SIGNED_OUT[app] || e.key === LAST_PERSON) look();
  };
  const onPage = () => look();
  const onVisible = () => {
    if (document.visibilityState === 'visible') look();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener('pageshow', onPage);
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    off();
    window.removeEventListener('storage', onStorage);
    window.removeEventListener('pageshow', onPage);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
function signedOutHere(): SignedOut | undefined {
  try {
    return JSON.parse(stored(SIGNED_OUT[app]) ?? 'null') ?? undefined;
  } catch {
    return undefined;
  }
}

/** The next person starts with the box off, whatever the one before chose. */
function forgetKeepChoice(): void {
  try {
    sessionStorage.removeItem(KEEP_CHOICE);
  } catch {
    /* storage unavailable: then nothing was chosen either */
  }
}

/** How long a hub that says nothing is waited for: by whoever signs out and wants to go, and by who opens the booth. */
const SIGN_OUT_MS = 5000;
const OPEN_MS = 10_000;
const KEPT_OPEN_MS = 6000;
/** Given up for good: an answer that came later would take the cookie of whoever has signed in since. */
function inTime<T>(ms: number, asks: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silent = new Promise<never>((_, failed) => {
    timer = setTimeout(() => {
      stop.abort();
      failed(new TypeError('The hub does not answer'));
    }, ms);
  });
  return Promise.race([asks(stop.signal), silent]).finally(() => clearTimeout(timer));
}

/**
 * Ends the session at the hub. True once there is none: a hub that refuses will refuse again, and has none left for this
 * browser; one that is only busy, or restarting, has not ended it. `wait`: for as long as it takes, as before accounts.
 */
export async function endSession(wait = false): Promise<boolean> {
  const tell = (signal?: AbortSignal) => api(ROUTES.logout, { method: 'POST', signal });
  try {
    await (wait ? tell() : inTime(SIGN_OUT_MS, tell));
    return true;
  } catch (e) {
    return e instanceof ApiFailure && e.status >= 400 && e.status < 500 && e.status !== 429;
  }
}

/**
 * Someone signed out here while the hub did not answer. Their sign-in is a cookie no script can remove, so the hub ends
 * it now; until it answers this page is as if the hub were away, or the next person would find them signed in.
 */
export async function finishSignOut(): Promise<void> {
  if (!stored(SIGN_OUT)) return;
  if (!(await endSession())) throw new TypeError('signed out, but the hub does not know yet');
  store(SIGN_OUT, undefined);
}

/** Without accounts signing out is as it was: one that the hub does not hear of has not happened. */
export const hasAccounts = (): boolean => {
  const s = useSession.getState();
  return !!(s.me?.accounts ?? s.me?.person ?? s.offlinePerson);
};

/** Signing out here deletes what this computer keeps of a person, the unsaved work of earlier visits included. */
export const signOutForgets = (): boolean => {
  const s = useSession.getState();
  if (onPhone() && s.me) return true;
  return !!(s.me?.person ?? s.offlinePerson) && !(app === 'booth' && isBooth(s));
};

/**
 * Sign out and start again. A person's copies leave the computer with them (design/34 §3.3), a show with whoever ran it; a
 * PIN session, and Booth on the booth computer, keep their copies as before. All that the next page and the other tabs
 * have to know is written before anything is waited for: the page may be closed at any moment, and the hub may be silent.
 */
export async function logout(): Promise<void> {
  if (leaving) return;
  leaving = true;
  const s = useSession.getState();
  const scope = scopeNow();
  const accounts = hasAccounts();
  const booth = app === 'booth' && isBooth(s);
  const forgets = signOutForgets();
  let forget = forgets && !(app === 'booth' && running?.serviceRuns?.()) ? copiesOf(scope) : undefined;
  if (forget) willForget(forget);
  else if (forgets) boothLater();
  if (accounts) {
    store(SIGN_OUT, '1');
    nobodyHere();
    useSession.setState({ signingOut: true });
  }
  if (accounts && booth) {
    // What a lock leaves: the pages of this computer are covered, and open again with the PIN.
    store(LOCKED, '1');
    tellTabs({ t: 'lock', at: Date.now() });
  }
  const told = endSession(!accounts);
  if (forget && app === 'booth' && (await serviceElsewhere())) {
    boothLater();
    forget = undefined;
  }
  // Not those of the booth computer, which are covered.
  if (forget || (accounts && app === 'booth' && !booth)) {
    const out: SignedOut = { scope, at: Date.now(), keep: forget ? undefined : true };
    tellTabs({ t: 'out', ...out });
    store(SIGNED_OUT[app], JSON.stringify(out));
  }
  if (await told) store(SIGN_OUT, undefined);
  forgetKeepChoice();
  nobodyHere();
  location.hash = HOME[app];
  if (app === 'decks' || forget) return leavePage(forget);
  if (forgets) running?.stop();
  startAgain();
}
