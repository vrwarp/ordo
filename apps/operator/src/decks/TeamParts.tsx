import { confirmDialog } from '../components/Confirm.tsx';
import { Icon } from '../components/Icons.tsx';
import { useSession } from '../state/session.ts';
import { toast, whyNot } from '../state/toasts.ts';
import type { HomeLists } from './deckList.ts';
import { ask } from './dialogs.ts';
import { leaveTeam, newsRead } from './teams.ts';
import { newsWords, outWords, teamHas } from './teamWords.ts';

/** At the head of a team's list: its people, and for its managers the way to look after them. */
export function TeamHead({ id }: { id: string }) {
  return id === 'booth' ? (
    <button type="button" onClick={() => ask({ do: 'booth' })} data-team-people>
      <Icon name="users" size={16} /> People
    </button>
  ) : (
    <TeamPeople id={id} />
  );
}
function TeamPeople({ id }: { id: string }) {
  const manager = useSession((s) => !!s.me?.person?.teams.find((t) => t.id === id)?.manager);
  return (
    <button type="button" onClick={() => ask({ do: 'team', id })} data-team-people>
      <Icon name="users" size={16} /> {manager ? 'Manage people' : 'People'}
    </button>
  );
}

/** Nobody is in a team without knowing it: who put them there, and the way out, until they say OK. */
export function TeamNews({ lists }: { lists: HomeLists }) {
  const teams = useSession((s) => s.me?.person?.teams);
  const news = teams?.filter((t) => t.news) ?? [];
  if (!news.length) return null;
  return (
    <div className="decks-news" data-team-news>
      {news.map((t) => (
        <div key={t.id} className="banner" role="status">
          <span className="grow">{newsWords(t)}</span>
          <button type="button" onClick={() => ask({ do: 'team', id: t.id })}>
            See who is in it
          </button>
          {t.news?.what === 'added' && (
            <button
              type="button"
              onClick={() =>
                void (async () => {
                  const text = outWords('You', t.name, teamHas(lists, t.id), true);
                  if (!(await confirmDialog(`Leave ${t.name}?`, text, 'Leave the team', true))) return;
                  await leaveTeam(t.id).then(
                    () => toast(`You left ${t.name}.`, 'ok'),
                    (e) => toast(whyNot(e), 'error', 8000),
                  );
                })()
              }
            >
              Leave…
            </button>
          )}
          <button type="button" className="primary" onClick={() => void newsRead(t.id)}>
            OK
          </button>
        </div>
      ))}
    </div>
  );
}
