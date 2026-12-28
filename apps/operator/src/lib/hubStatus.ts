import type { AuthMeRes } from '@ordo/protocol';
import type { Authority, Reconcile } from './liveCore.ts';

/** The slice of the live store the hub status line and the sign-in overlay read. */
export type HubStatusInput = {
  authority: Authority;
  reconcile: Reconcile;
  hubConnected: boolean;
  everConnected: boolean;
  hubRefused?: 'unauthorized' | 'forbidden';
  /** This PC started the service without the hub and keeps it to End service. */
  held?: boolean;
  /** The hub is gone, and the computer with the room's screens runs the service. */
  waiting?: boolean;
  /** It runs on this computer by choice ("This computer only", design/39 §4): nothing is wrong. */
  alone?: boolean;
};

export type HubStatus = {
  text: string;
  dot: 'green' | 'amber' | 'red';
  /** The operator is the fallback authority (the outputs run from this PC). */
  fallback: boolean;
  /** The hub refused this operator's session and it is not connected. */
  refused: boolean;
};

/**
 * The top bar's hub line (design/15 "Session expiry"). The authority comes first: while this PC runs the
 * outputs, a session refusal must not read as "the screens stay on the hub" (they do not), and the hand-back
 * phases keep their wording because they are what the volunteer waits for after signing in.
 */
export function hubStatus(l: HubStatusInput): HubStatus {
  const fallback = l.authority === 'fallback';
  const refused = !!l.hubRefused && !l.hubConnected;
  const dot =
    (fallback && !(l.alone && l.hubConnected)) || refused ? 'amber' : l.hubConnected ? 'green' : 'red';
  let text: string;
  if (fallback && l.held) {
    text = l.hubConnected
      ? l.alone
        ? 'Running on this computer only'
        : 'Running from this computer (hub back; takes over after End service)'
      : `Running ${l.alone ? 'on this computer only' : 'from this computer'} (hub not reachable)`;
  } else if (fallback) {
    if (l.reconcile === 'conflict') text = 'Hub back: choose which service to keep';
    else if (l.reconcile === 'adopting' || l.reconcile === 'awaitState' || l.hubConnected)
      text = 'Hub back: handing over…';
    else if (refused) text = 'Running from this computer: session ended; sign in to hand back to the hub';
    else text = 'Hub not reachable: running from this computer';
  } else if (refused) text = 'Session ended: sign in again (the screens stay on the hub)';
  else if (l.hubConnected) text = 'Hub connected';
  else if (l.waiting) text = 'Hub not reachable: the computer with the screens runs the service';
  else if (l.everConnected) text = 'Hub reconnecting…';
  else text = 'Connecting…';
  return { text, dot, fallback, refused };
}

const STILL_THERE = 'What was open is still there, and the screens go on as they are.';

/** The sign-in overlay's banner: what the outputs are doing meanwhile, and what signing in does. */
export function sessionEndedMessage(fallback: boolean): string {
  return fallback
    ? 'Your session ended while this computer is running the screens. They keep running from this computer, and the keyboard, Stream Deck, and MIDI keep working. Sign in (between songs) to hand the service back to the hub.'
    : 'Your session ended. Sign in again to keep operating. The screens keep showing the service from the hub.';
}

/**
 * The same for whoever is here now: on a hub with accounts someone may be signed in and have lost Booth, and a booth
 * computer may have been `locked` (design/34). That is said of Booth only: Decks has a sign-in of its own. Why a PIN's
 * sign-in ended the hub does not say, so neither does this.
 */
export function signedOutMessage(me: AuthMeRes | undefined, fallback: boolean, locked = false): string {
  if (!fallback && locked) return `Booth is locked on this computer. ${STILL_THERE}`;
  if (!fallback && me?.boothComputer) {
    const pin = me.boothComputer.pin;
    if (me.person)
      return `Booth is no longer part of your access. ${pin ? 'Enter the booth PIN, or ask an admin.' : 'Ask an admin if you need it.'} ${STILL_THERE}`;
    return `Your sign-in on this computer has ended. ${pin ? 'The booth PIN may have been changed: ask an admin if yours does not work. ' : ''}${STILL_THERE}`;
  }
  if (!me?.person) return sessionEndedMessage(fallback);
  const lost =
    me.role === 'edit'
      ? 'Your access no longer lets you run the service.'
      : 'Booth is no longer part of your access.';
  return fallback
    ? `${lost} This computer is still running the screens, and the keyboard, Stream Deck, and MIDI keep working. Someone who can run services can sign in here to hand the service back to the hub.`
    : `${lost} The screens keep showing the service from the hub.`;
}
