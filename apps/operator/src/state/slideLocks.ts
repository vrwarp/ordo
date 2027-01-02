import { api, ApiFailure, appHeaders } from '@ordo/client';
import { newId } from '@ordo/domain';
import { create } from 'zustand';
import { useSession } from './session.ts';

/**
 * Slide locks (design/31 W4): one person edits a slide at a time. This page asks the hub every two seconds, and at
 * once when something changes, which slide it holds and who else is in the deck. A courtesy: with no answer from
 * the hub everyone may edit, and a save that meets another keeps both versions.
 */
const POLL_MS = 2000;
/** With nobody else in the deck. */
const POLL_ALONE_MS = 5000;
/** A holder who does nothing for this long lets go. */
export const IDLE_MS = 60_000;

const NAME_KEY = 'ordo.myName';

export type Other = { client: string; name: string; slideId?: string; offline?: true };
type Answer = {
  holds: string | null;
  others: Other[];
  asks: { client: string; name: string }[];
  lost?: { slideId: string; by: string };
  declined?: true;
  settling?: true;
};

type State = {
  deckId?: string;
  /** The slide this page holds. */
  holds?: string;
  others: Other[];
  asks: { client: string; name: string }[];
  /** A slide just taken from this page, and by whom. */
  lost?: { slideId: string; by: string };
  /** The slide this page asked for. */
  asked?: string;
  declined: boolean;
  /** Taken from someone whose last save is still awaited: not edited yet. */
  settling: boolean;
  name: string;
};

function storedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * A signed-in person goes by their account's name (design/34), also once their sign-in ended over the open deck; anyone
 * else by the one they typed on this device.
 */
function nameNow(): string {
  const { me, offlinePerson, ended } = useSession.getState();
  return (me?.person ?? offlinePerson ?? ended)?.name.slice(0, 40) ?? storedName();
}

export const useLocks = create<State>(() => ({
  others: [],
  asks: [],
  declined: false,
  settling: false,
  name: nameNow(),
}));
useSession.subscribe(() => {
  const name = nameNow();
  if (name !== useLocks.getState().name) useLocks.setState({ name });
});

const client = newId();
/** This page, as the hub knows who has a deck open. */
export const thisEditor = client;
/**
 * The page this one replaced in its tab. A browser may drop the goodbye of a page being reloaded, and its slide would
 * then look like someone else's for a minute. Only a page that went away left its id here: a duplicated tab, which
 * starts with a copy of the storage, has a living one beside it.
 */
const GONE_KEY = 'ordo.goneEditor';
let was = goneEditor();

function goneEditor(): string | undefined {
  try {
    const id = sessionStorage.getItem(GONE_KEY) ?? undefined;
    sessionStorage.removeItem(GONE_KEY);
    return id;
  } catch {
    return undefined;
  }
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastEdit = 0;
let hooks: { onLost?: () => Promise<unknown> | void } = {};
/** The hub has no such route (an older one), or refuses: no locks. */
let off = false;
let seq = 0;

export function setMyName(name: string): void {
  if (useSession.getState().me?.person) return;
  const n = name.trim().slice(0, 40);
  try {
    localStorage.setItem(NAME_KEY, n);
  } catch {
    /* private mode */
  }
  useLocks.setState({ name: n });
}

async function ask(extra: Record<string, unknown> = {}): Promise<void> {
  const s = useLocks.getState();
  if (!s.deckId || off) return;
  clearTimeout(timer);
  const deck = s.deckId;
  const mine = ++seq;
  const idle = !!s.holds && Date.now() - lastEdit > IDLE_MS;
  const body = {
    client,
    name: s.name,
    holds: idle ? null : (s.holds ?? null),
    ...(s.asked ? { ask: s.asked } : {}),
    ...(was ? { was } : {}),
    ...extra,
  };
  try {
    const r = await api<Answer>(`/presentations/${encodeURIComponent(deck)}/editing`, {
      method: 'POST',
      json: body,
    });
    was = undefined;
    if (useLocks.getState().deckId !== deck || mine !== seq) return;
    apply(r);
  } catch (e) {
    if (e instanceof ApiFailure && (e.status === 404 || e.status === 403)) off = true;
    if (useLocks.getState().deckId !== deck || mine !== seq) return;
  }
  const now = useLocks.getState();
  clearTimeout(timer);
  timer = setTimeout(() => void ask(), now.settling ? 400 : now.others.length ? POLL_MS : POLL_ALONE_MS);
}

function apply(r: Answer): void {
  const s = useLocks.getState();
  const wasTaken = !!r.lost && s.holds === r.lost.slideId;
  const got = r.holds ?? undefined;
  if (got && got !== s.holds) lastEdit = Date.now();
  useLocks.setState({
    holds: got,
    others: Array.isArray(r.others) ? r.others : [],
    asks: Array.isArray(r.asks) ? r.asks : [],
    ...(r.lost && wasTaken ? { lost: r.lost } : {}),
    ...(got && got === s.asked ? { asked: undefined, declined: false } : {}),
    ...(r.declined ? { asked: undefined, declined: true } : {}),
    settling: !!r.settling,
  });
  // The taker waits until this page has saved and speaks again without the slide.
  if (wasTaken) void Promise.resolve(hooks.onLost?.()).then(() => ask());
}

/** Start with a deck open in the editor; the returned function leaves it. `onLost`: save what is unsaved now. */
export function enterDeck(deckId: string, h: { onLost?: () => Promise<unknown> | void } = {}): () => void {
  hooks = h;
  off = false;
  useLocks.setState({
    deckId,
    holds: undefined,
    others: [],
    asks: [],
    lost: undefined,
    asked: undefined,
    declined: false,
    settling: false,
  });
  void ask();
  const bye = () => {
    const d = useLocks.getState().deckId;
    if (!d || off) return;
    // Outlives the page (a closed tab frees its slide at once).
    void fetch(`/api/v1/presentations/${encodeURIComponent(d)}/editing`, {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', ...appHeaders() },
      body: JSON.stringify({ client, name: '', holds: null, leave: true }),
    }).catch(() => undefined);
  };
  const onHide = () => {
    try {
      sessionStorage.setItem(GONE_KEY, client);
    } catch {
      /* private mode */
    }
    bye();
  };
  // Back from the browser's page cache: this page lives on.
  const onShow = () => void goneEditor();
  window.addEventListener('pagehide', onHide);
  window.addEventListener('pageshow', onShow);
  return () => {
    window.removeEventListener('pagehide', onHide);
    window.removeEventListener('pageshow', onShow);
    clearTimeout(timer);
    seq++;
    bye();
    useLocks.setState({
      deckId: undefined,
      holds: undefined,
      others: [],
      asks: [],
      asked: undefined,
      lost: undefined,
    });
  };
}

/** The slides an edit of one changes along with it: a song's repeats (design/31 W14). The editor says which. */
let alsoChanged: (slideId: string) => readonly string[] = () => [];
export function setAlsoChanged(fn: typeof alsoChanged): void {
  alsoChanged = fn;
}

/** Who else holds a slide of the open deck, or one that changes with it. */
export function heldBy(slideId: string | undefined, s: State = useLocks.getState()): Other | undefined {
  if (!slideId || !s.others.some((o) => o.slideId)) return undefined;
  const own = s.others.find((o) => o.slideId === slideId);
  if (own) return own;
  const also = alsoChanged(slideId);
  return s.others.find((o) => o.slideId && also.includes(o.slideId));
}

/** Who edits a slide of a deck that is not open here. Undefined too when the hub does not say (nobody is kept out then). */
export async function editorOf(deckId: string): Promise<Other | undefined> {
  const path = `/presentations/${encodeURIComponent(deckId)}/editing`;
  // Asking is being in the deck: in as somebody else than this page's editor, and out again.
  const me = { client: newId(), name: useLocks.getState().name, holds: null };
  try {
    const r = await api<Answer>(path, { method: 'POST', json: me });
    void api(path, { method: 'POST', json: { ...me, leave: true } }).catch(() => undefined);
    return Array.isArray(r.others) ? r.others.find((o) => o.slideId) : undefined;
  } catch {
    return undefined;
  }
}

/** An edit of a slide of deck `deckId` by this page: it takes the slide, unless someone has it. */
export function touchSlide(deckId: string, slideId: string): void {
  const s = useLocks.getState();
  if (s.deckId !== deckId) return;
  lastEdit = Date.now();
  if (s.holds === slideId || heldBy(slideId, s)) return;
  useLocks.setState({ holds: slideId, lost: undefined, declined: false });
  void ask();
}

/** The slide shown changed: a slide held before is free again. */
export function leaveSlide(slideId: string | undefined): void {
  const s = useLocks.getState();
  if (s.asked && s.asked !== slideId) useLocks.setState({ asked: undefined });
  if (s.declined || s.lost) useLocks.setState({ declined: false, lost: undefined });
  if (!s.holds || s.holds === slideId) return;
  useLocks.setState({ holds: undefined });
  void ask();
}

export function takeOver(slideId: string): void {
  useLocks.setState({ asked: undefined, declined: false, lost: undefined });
  void ask({ holds: slideId, take: true, ask: undefined });
}

export function askFor(slideId: string): void {
  useLocks.setState({ asked: slideId, declined: false });
  void ask({ holds: null });
}

export function handOver(to: string): void {
  useLocks.setState({ holds: undefined, asks: [] });
  void ask({ handTo: to });
}

export function decline(who: string): void {
  useLocks.setState((s) => ({ asks: s.asks.filter((a) => a.client !== who) }));
  void ask({ decline: who });
}
