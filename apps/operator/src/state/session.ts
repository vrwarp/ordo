import { api, ApiFailure, setApiApp } from '@ordo/client';
import { type AuthMeRes, type MePerson, type OrdoApp, ROUTES, type SessionCap } from '@ordo/protocol';
import { create } from 'zustand';
import { thisIsPhone } from '../lib/layout.ts';
import { type Forget, forgetCopies } from './copies.ts';
import { journalFlushNow, markBypassBeforeUnload, setDraftScope } from './draftJournal.ts';

const LAST_ROLE = 'ordo.op.lastRole';
/** Beside LAST_ROLE when a person was signed in (design/32 §3.4): whose copy an offline start opens. */
const LAST_PERSON = 'ordo.op.lastPerson';
/** A person signed out here while the hub was away: it hears of it before anything else is asked. */
const SIGN_OUT = 'ordo.op.signOut';

/** Which of the two front doors this page is. Each entry says so before anything else runs (main.tsx, decks/main.tsx). */
let app: OrdoApp = 'booth';
export function startApp(a: OrdoApp): void {
  app = a;
  setApiApp(a);
}
export const thisApp = (): OrdoApp => app;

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
  !me?.person || me.person.keep || !!me.boothComputer;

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
   * Whose sign-in ended here without "Sign out": the sign-in page says why it asks again (design/32 §3.3). With their
   * teams and Booth when they were signed in on this page, which goes on showing what it showed them.
   */
  ended?: LastPerson & Partial<Pick<MePerson, 'teams' | 'booth'>>;
};

/** `keep` is absent on what an older build wrote down. */
export type LastPerson = Pick<MePerson, 'id' | 'name' | 'until'> & { keep?: boolean };

export const useSession = create<SessionState>(() => ({ status: 'loading' }));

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

/** The session error while the hub cannot be reached at all (the compact layout words it its own way). */
export const HUB_UNREACHABLE = 'The hub is unreachable. Retrying…';

/** Requests of `refreshSession` in the order they were sent: an old answer never replaces a newer one. */
let asked = 0;
let answered = 0;
const isOld = (n: number): boolean => {
  if (n < answered) return true;
  answered = n;
  return false;
};

export async function refreshSession(): Promise<void> {
  const n = ++asked;
  try {
    await finishSignOut();
    const me = await api<AuthMeRes>(ROUTES.me);
    if (isOld(n)) return;
    if (phoneMustSignInAgain(me, thisIsPhone(), readResignFlag()) && writeResignFlag('signed-out')) {
      await logout();
      return;
    }
    const role = roleOf(me);
    if (role && running && running.scope !== scopeOf(me)) {
      // Someone else signed in over this page: nothing on it is theirs. The drafts stay with whoever wrote them.
      remember(role, me.person);
      await journalFlushNow();
      markBypassBeforeUnload(true);
      location.reload();
      return;
    }
    if (role) {
      remember(role, me.person);
      setDraftScope(scopeOf(me));
    }
    const was = useSession.getState();
    useSession.setState({
      status: 'ready',
      me,
      ended:
        me.role || me.person || me.boothComputer
          ? undefined
          : (was.ended ?? was.me?.person ?? was.offlinePerson ?? storedPerson()),
      error: undefined,
      offlineRole: undefined,
      offlinePerson: undefined,
    });
  } catch (e) {
    if (isOld(n)) return;
    if (e instanceof ApiFailure && e.status > 0 && e.status < 500) {
      useSession.setState({ status: 'error', error: e.message });
      return;
    }
    // Hub unreachable. If this device was signed in before, continue offline from the local cache.
    const last = lastSignedIn();
    if (last) {
      setDraftScope(app === 'decks' ? (last.person?.id ?? '') : '');
      useSession.setState({ status: 'offline', offlineRole: last.role, offlinePerson: last.person });
    } else useSession.setState({ status: 'error', error: HUB_UNREACHABLE });
  }
}

function remember(role: 'operate' | 'edit', p: MePerson | undefined): void {
  try {
    localStorage.setItem(LAST_ROLE, role);
    if (p) {
      const last: LastPerson = { id: p.id, name: p.name, until: p.until, keep: p.keep };
      localStorage.setItem(LAST_PERSON, JSON.stringify(last));
    } else localStorage.removeItem(LAST_PERSON);
  } catch {
    /* storage unavailable */
  }
}

function storedPerson(): LastPerson | undefined {
  try {
    const raw = localStorage.getItem(LAST_PERSON);
    return raw ? (JSON.parse(raw) as LastPerson) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Who was signed in here last. In Decks a person's copy opens until their session's last day (design/32 §3.3). Booth's
 * opens after it too: it may be the computer that runs the service, and a session never ends one.
 */
function lastSignedIn(): { role: 'operate' | 'edit'; person?: LastPerson } | undefined {
  try {
    const role = localStorage.getItem(LAST_ROLE);
    if (role !== 'operate' && role !== 'edit') return undefined;
    const person = storedPerson();
    if (!person) return { role };
    if (app === 'decks' && !(Date.parse(person.until) > Date.now())) return undefined;
    return { role, person };
  } catch {
    return undefined;
  }
}

/** The core that runs in this page (services/controller.ts), if any. */
type Running = {
  /** Whose copies it keeps (`scopeOf`). */
  scope: string;
  /** Stop it, so that it writes nothing more; says whether a service was running on this computer. */
  stop(): { serviceRuns: boolean };
};
let running: Running | undefined;
export const setRunning = (r: Running | undefined): void => {
  running = r;
};

/** Ends the session at the hub. True once there is none: a hub that answered has none left for this browser. */
async function endSession(): Promise<boolean> {
  try {
    await api(ROUTES.logout, { method: 'POST' });
    return true;
  } catch (e) {
    return e instanceof ApiFailure && e.status > 0 && e.status < 500;
  }
}

/**
 * Someone signed out here while the hub did not answer. Their sign-in is a cookie no script can remove, so the hub ends
 * it now; until it answers this page is as if the hub were away, or the next person would find them signed in.
 */
async function finishSignOut(): Promise<void> {
  try {
    if (!localStorage.getItem(SIGN_OUT)) return;
  } catch {
    return;
  }
  if (!(await endSession())) throw new Error('signed out, but the hub does not know yet');
  localStorage.removeItem(SIGN_OUT);
}

/**
 * Sign out and start again. A person's copies leave the computer with them (design/32 §3.3); a PIN session, and the
 * booth computer, keep theirs as before.
 */
export async function logout(): Promise<void> {
  const s = useSession.getState();
  const person = !!(s.me?.person ?? s.offlinePerson);
  const booth = !!s.me?.boothComputer;
  const scope = scopeNow();
  const ended = await endSession();
  try {
    if (!ended && person) localStorage.setItem(SIGN_OUT, '1');
    localStorage.removeItem(LAST_ROLE);
    localStorage.removeItem(LAST_PERSON);
  } catch {
    /* ignore */
  }
  if (person && !booth) {
    const serviceRuns = running?.stop().serviceRuns ?? false;
    // A service running here goes on after the next sign-in, as it does today: Booth's copies stay until it ended.
    const what: Forget = { scope, service: app === 'booth' };
    if (!(what.service && serviceRuns)) await forgetCopies(what).catch(() => undefined);
  }
  location.hash = thisApp() === 'decks' ? '#/' : '#/live';
  location.reload();
}
