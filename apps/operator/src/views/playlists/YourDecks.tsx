import type { Presentation } from '@ordo/domain';
import type { OwnDeckRow } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { useCoarsePointer } from '../../components/pointer.ts';
import { useLibrary } from '../../state/library.ts';
import {
  followOwnDecks,
  holdOwnDecks,
  loadOwnDecks,
  shareWithBooth,
  useOwnDecks,
} from '../../state/ownDecks.ts';
import { useSession } from '../../state/session.ts';
import { toast } from '../../state/toasts.ts';

const NONE: OwnDeckRow[] = [];

/**
 * "Your decks" beside Booth's list (design/34 §4.4): someone who prepares a playlist under their own account finds the
 * decks they have not shared with Booth yet, and one press shares and adds one, also of what others share with them to
 * edit, a team's decks say; for the rest, whom to ask. Only they see it, and only while the panel is open. Never there for a PIN, nor on a hub without accounts.
 */
export function YourDecks({ query, onAdd }: { query: string; onAdd: (p: Presentation) => void }) {
  const person = useSession((s) => (s.me?.person?.decks ? s.me.person.id : undefined));
  const list = useOwnDecks((s) => s.list);
  const asks = useOwnDecks((s) => s.asks) ?? NONE;
  const sharing = useOwnDecks((s) => s.sharing);
  // On an iPad the panel is short: the list above keeps its height until this is opened.
  const coarse = useCoarsePointer();
  const [toggled, setToggled] = useState<boolean>();
  const open = toggled ?? !coarse;
  useEffect(() => {
    if (!person) return;
    const letGo = holdOwnDecks();
    void loadOwnDecks();
    // A deck made in Decks in the other tab is here on the way back.
    const back = () => document.visibilityState === 'visible' && void loadOwnDecks();
    document.addEventListener('visibilitychange', back);
    const unfollow = followOwnDecks();
    return () => {
      unfollow();
      document.removeEventListener('visibilitychange', back);
      letGo();
    };
  }, [person]);
  if (!person || !(list?.length || asks.length)) return null;
  const q = query.trim().toLowerCase();
  const fits = (d: OwnDeckRow) => !q || d.title.toLowerCase().includes(q);
  const own = list ?? NONE;
  // What somebody shares with them to edit is theirs to share on.
  const shown = [...own, ...asks.filter((d) => d.may)].filter(fits);
  const shared = asks.filter((d) => !d.may && fits(d));
  const add = async (id: string) => {
    if (!(await shareWithBooth(id))) return;
    const p = useLibrary.getState().data.presentations.find((x) => x.id === id);
    if (p) onAdd(p);
    else toast('The deck is shared with Booth. Add it from the list when it shows there.', 'info');
  };
  return (
    <section className="your-decks" data-your-decks aria-label="Your decks">
      <button
        type="button"
        className="ghost small row your-decks-head"
        aria-expanded={open}
        onClick={() => setToggled(!open)}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={11} />
        <b>Your decks</b>
        <span className="muted">not in Booth yet · {own.length + asks.length}</span>
      </button>
      {open && (
        <>
          {(own.length > 0 || asks.some((d) => d.may)) && (
            <div className="muted your-decks-note">
              Only you see this list. Once you share a deck, everyone in Booth can use and change it.
            </div>
          )}
          <ul>
            {shown.map((d) => (
              <li key={d.id}>
                <Icon name={d.owner ? 'users' : 'slides'} size={12} className="muted" />
                <span className="ellipsis grow" title={d.owner ? `${d.title}, from ${d.owner}` : d.title}>
                  {d.title}
                  {d.owner && <span className="muted"> from {d.owner}</span>}
                </span>
                <button
                  type="button"
                  className="small"
                  disabled={!!sharing[d.id]}
                  aria-label={`Share “${d.title}” with Booth and add it`}
                  onClick={() => void add(d.id)}
                >
                  {sharing[d.id] ? 'Sharing…' : 'Share with Booth and add'}
                </button>
              </li>
            ))}
            {shared.map((d) => (
              <li key={d.id} data-ask-owner>
                <Icon name="users" size={12} className="muted" />
                <span className="ellipsis grow" title={d.title}>
                  {d.title}
                </span>
                <span className="muted your-decks-ask">Ask {d.owner} to share it with Booth</span>
              </li>
            ))}
          </ul>
          {!shown.length && !shared.length && (
            <div className="muted your-decks-note">None of your decks match the search.</div>
          )}
        </>
      )}
    </section>
  );
}
