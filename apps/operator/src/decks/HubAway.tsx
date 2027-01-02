import { mayEdit } from '../lib/access.ts';
import { useHubSaid } from '../state/hubSaid.ts';
import { useLibrary } from '../state/library.ts';
import { barWord, HubSaidAround, useUnsavedDeck } from '../components/HubSaid.tsx';

/** In the top bar of Home and of the other pages that have it: the editor says it where it says "Saved". */
export function HubAway({ phone }: { phone: boolean }) {
  const said = useHubSaid();
  const unsaved = useUnsavedDeck(phone);
  const word = said ? barWord(said, unsaved) : '';
  return (
    <HubSaidAround word={word} phone={phone}>
      {said && <span className="hub-word">{word}</span>}
    </HubSaidAround>
  );
}

/**
 * The phone's editor fills the screen and has no room in its header for a state of the connection: a line over it, which says
 * where the changes are; of a deck (`id`) that can only be looked at, how old what it shows may be.
 */
export function PhoneHubAway({ id }: { id?: string }) {
  const said = useHubSaid();
  const view = useLibrary(({ data }) => {
    const a = id ? data.access?.presentations[id] : undefined;
    return !!a && !mayEdit(a);
  });
  if (!said) return null;
  return (
    <div className="hub-away" role="status" data-hub-away={said}>
      {view
        ? said === 'paused'
          ? 'Live updates are paused. What others change takes a little longer to show up.'
          : 'The hub can’t be reached. You see this deck as it was when you were last connected.'
        : said === 'paused'
          ? 'Live updates are paused. Done still saves your changes.'
          : 'The hub can’t be reached. Your changes stay on this phone until it is back and you tap Done.'}
    </div>
  );
}
