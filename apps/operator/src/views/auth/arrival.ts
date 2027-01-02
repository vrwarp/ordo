import { create } from 'zustand';
import { KEEP_CHOICE } from '../../state/session.ts';

/**
 * What the address brought along to sign in with (design/34 §3): a one-time link, an invitation, the way back from Google,
 * or the second window of a sign-in. Read once, as the page starts and before anything else looks at the address: a
 * secret is taken out of the address bar and the history first, and is then only in this page's memory. A reload in the
 * middle finds the address without it, and the page asks to open the link again.
 */
export type Arrival =
  | { kind: 'signin'; secret?: string }
  | { kind: 'join'; secret?: string }
  | { kind: 'join-as' }
  | { kind: 'error'; code: string; email?: string }
  /** An assistant asks to read ordo (design/52): the question, or why there is none. */
  | { kind: 'assistant'; id: string }
  /** A link an assistant gave: to add pictures for its slides. */
  | { kind: 'picture'; secret?: string }
  /** Opened from a page that must stay as it is (a running service): it signs in and says to go back. */
  | { kind: 'window' };

/** The address of the second window (`Arrival` 'window'). */
export const WINDOW_HASH = '#/signin-window';

export function parseArrival(hash: string): Arrival | undefined {
  const [kind, a = '', b = ''] = hash.replace(/^#\/?/, '').split('?')[0]!.split('/');
  switch (kind) {
    case 'signin':
    case 'join':
    case 'picture':
      return { kind, ...(/^[\w-]{10,200}$/.test(a) ? { secret: a } : {}) };
    case 'assistant':
      return { kind, id: /^[\w-]{1,60}$/.test(a) ? a : 'bad-request' };
    case 'join-as':
    case 'signin-window':
      return { kind: kind === 'join-as' ? kind : 'window' };
    case 'signin-error': {
      const email = addressOf(b);
      return { kind: 'error', code: /^[a-z_]{1,40}$/.test(a) ? a : 'failed', ...(email ? { email } : {}) };
    }
    default:
      return undefined;
  }
}

/** Anyone can write a link to the error page: what is shown as someone's address has to look like one. */
function addressOf(part: string): string | undefined {
  try {
    const s = decodeURIComponent(part);
    return s.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+$/.test(s) ? s : undefined;
  } catch {
    return undefined;
  }
}

export const useArrival = create<{ now?: Arrival }>(() => ({}));

// ---- what this tab remembers on its way to Google and back (its own sessionStorage; never a secret) ----
const FLOW_MS = 15 * 60_000;
/** Where the page was: the way back from Google ends at the app's start page. */
const PLACE = 'ordo.signin.place';
/** This tab is the second window of a sign-in. */
const WINDOW = 'ordo.signin.window';

function note(key: string, value: string | undefined): void {
  try {
    if (value === undefined) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify([Date.now(), value]));
  } catch {
    /* storage unavailable: the start page then, and the tick as it is at first */
  }
}
function noted(key: string): string | undefined {
  try {
    const [at, v] = JSON.parse(sessionStorage.getItem(key) ?? '[]') as [number?, unknown?];
    return typeof v === 'string' && Date.now() - Number(at) < FLOW_MS ? v : undefined;
  } catch {
    return undefined;
  }
}

/** Is this a page to come back to after Google? A question of an assistant is: whoever answers it signs in first. */
const isPlace = (hash: string) => (parseArrival(hash)?.kind ?? 'assistant') === 'assistant';
const isStart = (hash: string) => hash === '' || hash === '#' || hash === '#/';
/** On the way to Google: come back to where this page is now. */
export function rememberPlace(): void {
  if (!isStart(location.hash) && isPlace(location.hash)) note(PLACE, location.hash);
}
function takePlace(): string {
  const p = noted(PLACE);
  note(PLACE, undefined);
  return p?.startsWith('#/') && isPlace(p) ? p : '#/';
}
/** "Keep me signed in", to have it as it was chosen when Google is asked again. */
export const keepChoice = (): boolean | undefined => {
  const v = noted(KEEP_CHOICE);
  return v === undefined ? undefined : v === '1';
};
export const rememberKeep = (on: boolean): void => note(KEEP_CHOICE, on ? '1' : '0');

const rewrite = (hash: string) =>
  history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);

/** Reads the address (see the top). `back`: the address to put in its place when the page was at another one before. */
function take(back?: string): Arrival | undefined {
  const a = parseArrival(location.hash);
  if (!a) return undefined;
  if (back !== undefined) rewrite(back);
  else if ('secret' in a) rewrite(`#/${a.kind}`);
  if (a.kind === 'window') note(WINDOW, '1');
  return a;
}

/** The question of an assistant that this tab went to sign in for; it goes along to the other app. */
export const askedBefore = (): string => {
  const p = noted(PLACE);
  return p && parseArrival(p)?.kind === 'assistant' ? p : '';
};

/** Done with it, signed in or not: the page goes on to where it was, or to its start. */
export function leaveArrival(): void {
  note(WINDOW, undefined);
  if (parseArrival(location.hash) || isStart(location.hash)) rewrite(takePlace());
  useArrival.setState({ now: undefined });
}

/** Called when the module loads; a function for the tests. */
export function startArrivals(): () => void {
  let now = take();
  if (!now && noted(WINDOW)) now = { kind: 'window' };
  else if (!now && isStart(location.hash) && noted(PLACE)) {
    rewrite(takePlace());
    now = take();
  }
  useArrival.setState({ now });
  // A link pasted into a page that is open already. This listener is the first, so the page itself never sees the
  // address change: what is open stays open under the sign-in.
  const onHash = (e: HashChangeEvent) => {
    const old = e.oldURL.includes('#') ? e.oldURL.slice(e.oldURL.indexOf('#')) : '#/';
    const a = take(parseArrival(old) ? undefined : old);
    if (a) useArrival.setState({ now: a });
  };
  window.addEventListener('hashchange', onHash);
  return () => window.removeEventListener('hashchange', onHash);
}
if (typeof window !== 'undefined' && typeof location !== 'undefined' && typeof history !== 'undefined')
  startArrivals();
