import { type ReactNode, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';

/**
 * Before a team is deleted: where the decks and folders it owns go (design/35 §5), with it into the trash or first to another
 * team. `has`: "2 folders and 5 decks"; empty: none; undefined: not known here, as an admin is not in every team.
 */
export function DeleteTeam(props: {
  name: string;
  has: string | undefined;
  /** The other teams, `booth` too. */
  places: readonly { id: string; name: string }[];
  busy: boolean;
  error?: string;
  onDelete: (to: { id: string; name: string } | undefined) => void;
  onBack: () => void;
  children?: ReactNode;
}) {
  const { name, has, places, busy } = props;
  const [to, setTo] = useState('');
  return (
    <Dialog
      title={`Delete the team ${name}?`}
      onClose={props.onBack}
      width={480}
      footer={
        <>
          <button type="button" disabled={busy} onClick={props.onBack}>
            Back
          </button>
          <button
            type="button"
            className="danger"
            disabled={busy}
            onClick={() => props.onDelete(places.find((p) => p.id === to))}
          >
            Delete the team
          </button>
        </>
      }
    >
      <div className="col" data-team-ending>
        {has === '' ? (
          <p style={{ margin: 0 }}>It has no decks of its own. An admin can restore the team for 30 days.</p>
        ) : (
          <div className="col" role="radiogroup" aria-label="What happens to its decks">
            <p style={{ margin: 0 }}>
              {has ? `${name} has ${has}. Where do they go?` : 'Where do the decks and folders it owns go?'}
            </p>
            <label className="check">
              <input type="radio" name="team-decks" checked={!to} onChange={() => setTo('')} />
              To the trash with the team. An admin can restore all of it for 30 days.
            </label>
            {places.map((p) => (
              <label key={p.id} className="check">
                <input type="radio" name="team-decks" checked={to === p.id} onChange={() => setTo(p.id)} />
                To {p.name}
              </label>
            ))}
          </div>
        )}
        {props.children}
        {props.error && (
          <div className="banner red" role="alert">
            {props.error}
          </div>
        )}
      </div>
    </Dialog>
  );
}
