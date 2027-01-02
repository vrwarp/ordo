import { type ReactNode, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { controller } from '../services/controller.ts';
import { type HubSaid, useHubSaid } from '../state/hubSaid.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { Dialog } from './Dialog.tsx';

/** Whether any deck of this page is not saved yet. `phone`: nothing goes into a deck there until Done (design/28 §17.4). */
export type Unsaved = 'none' | 'some' | 'phone';
export function useUnsavedDeck(phone = false): Unsaved {
  const some = useUnsaved((s) => Object.values(s.items).some((it) => it.kind === 'presentation'));
  return phone ? 'phone' : some ? 'some' : 'none';
}

/** The words of Decks' top bar, which has no saved state of its own. */
export function barWord(said: HubSaid, unsaved: Unsaved): string {
  if (said === 'paused') return 'Updates paused';
  return unsaved === 'some' ? 'Offline · Not saved yet' : 'Offline';
}

/** How long "Try again now" waits for an answer before it says that there was none. */
const TRY_MS = 4000;

/**
 * Where the words about saving are, in Decks: the same place says what is wrong with the connection, with a (?) that explains it.
 * `word`: what is said now, drawn by `children`. `off`: the words are about something else (signed out, a deck that is closed).
 */
export function HubSaidAround({
  word,
  phone,
  off = false,
  view = false,
  children,
}: {
  word: string;
  phone?: boolean;
  off?: boolean;
  /** The deck is open to look at only: nothing of this person's is at stake. */
  view?: boolean;
  children?: ReactNode;
}) {
  const now = useHubSaid();
  const said = off ? undefined : now;
  const [open, setOpen] = useState(false);
  const why = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLSpanElement>(null);
  const shut = () => {
    setOpen(false);
    // The button is gone when the connection is back.
    requestAnimationFrame(() => (why.current ?? box.current)?.focus({ preventScroll: true }));
  };
  // Typing makes "Saved" "Saving…" and back every few seconds: that is not read out.
  const aloud = said && (said === 'paused' ? 'Updates paused' : word);
  return (
    <>
      <span ref={box} className="hub-said" data-hub-away={said} tabIndex={-1}>
        {children}
        {said && (
          <button
            ref={why}
            type="button"
            className="hub-why"
            aria-label={`${said === 'paused' ? 'Updates paused' : 'Offline'}: what this means`}
            aria-haspopup="dialog"
            title="What this means"
            onClick={() => setOpen(true)}
          >
            ?
          </button>
        )}
      </span>
      <span className="sr-only" role="status" data-hub-aloud>
        {aloud}
      </span>
      {open &&
        createPortal(<HubSaidDialog said={now} phone={phone} view={view} onClose={shut} />, document.body)}
    </>
  );
}

const TITLES = { paused: 'Live updates are paused', offline: 'You’re offline' } as const;

/** Whether the work is safe, and where it is. */
export function workWords(said: HubSaid | undefined, unsaved: Unsaved): string {
  if (unsaved === 'phone')
    return said === 'offline'
      ? 'Your changes stay on this phone until you’re back online and tap Done.'
      : 'Your changes stay on this phone until you tap Done, as always. Done works now.';
  if (said === 'offline')
    return unsaved === 'some'
      ? 'Your latest changes are not saved to ordo yet. They are kept on this computer, and will be saved when you’re back online.'
      : 'Everything you did is saved. New changes will be kept on this computer, and saved when you’re back online.';
  return unsaved === 'some'
    ? 'Your latest changes are being saved now.'
    : 'Everything you did is saved, and new changes are saved as usual.';
}

/** What is said of a deck that somebody can only look at. */
export const viewWords = (said: HubSaid | undefined): string =>
  said === 'offline'
    ? 'You see it as it was when you were last connected. What others change shows when you’re back online.'
    : said === 'paused'
      ? 'What others change takes up to 15 seconds to show up.'
      : 'What others change shows at once again.';

function HubSaidDialog({
  said,
  phone,
  view,
  onClose,
}: {
  said: HubSaid | undefined;
  phone?: boolean;
  view?: boolean;
  onClose: () => void;
}) {
  const unsaved = useUnsavedDeck(phone);
  const [trying, setTrying] = useState<'now' | 'done'>();
  useEffect(() => {
    if (trying !== 'now') return;
    const t = setTimeout(() => setTrying('done'), TRY_MS);
    return () => clearTimeout(t);
  }, [trying]);
  return (
    <Dialog
      title={said ? TITLES[said] : 'You’re connected again'}
      onClose={onClose}
      width={480}
      footer={
        <>
          {said && (
            <button
              type="button"
              disabled={trying === 'now'}
              onClick={() => {
                setTrying('now');
                controller()?.core.hubRetry();
              }}
            >
              {trying === 'now' ? 'Trying…' : 'Try again now'}
            </button>
          )}
          <button type="button" className="primary" onClick={onClose}>
            OK
          </button>
        </>
      }
    >
      <div className="hub-words" data-hub-words={said ?? 'back'}>
        {said === 'paused' && (
          <p>
            Decks reaches ordo, but not over the connection that brings live updates. Some networks block it.
          </p>
        )}
        {said === 'offline' && (
          <p>Decks can’t reach ordo. The network may be down, or ordo may be restarting.</p>
        )}
        <h4>{view ? 'This deck' : 'Your work'}</h4>
        <p>{view ? viewWords(said) : workWords(said, unsaved)}</p>
        {said && (
          <>
            <h4>What still works</h4>
            <p>
              {view
                ? said === 'paused'
                  ? 'Looking at decks and presenting them work as usual.'
                  : 'You can keep looking at it. Decks marked “On this computer” can be presented as usual.'
                : said === 'paused'
                  ? 'Editing and presenting work as usual. Changes from other people take up to 15 seconds to show up.'
                  : 'You can keep editing. Decks marked “On this computer” can be presented as usual.'}
            </p>
            <h4>What to do</h4>
            <p>
              {said === 'paused'
                ? 'Usually nothing. Live updates come back by themselves. If this lasts, reload the page or try another network.'
                : 'Usually nothing. Decks keeps trying to connect. If this lasts, check the network. If the network is fine, reload the page.'}
            </p>
          </>
        )}
        <p className="hub-tried" role="status">
          {said && trying === 'done' && `Still ${said}. Decks keeps trying.`}
        </p>
      </div>
    </Dialog>
  );
}
