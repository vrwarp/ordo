import { useHubSaid } from '../state/hubSaid.ts';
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
 * where the changes are.
 */
export function PhoneHubAway() {
  const said = useHubSaid();
  if (!said) return null;
  return (
    <div className="hub-away" role="status" data-hub-away={said}>
      {said === 'paused'
        ? 'Live updates are paused. Done still saves your changes.'
        : 'The hub can’t be reached. Your changes stay on this phone until it is back and you tap Done.'}
    </div>
  );
}
