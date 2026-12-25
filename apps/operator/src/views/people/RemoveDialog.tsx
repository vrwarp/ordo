import { api, ApiFailure } from '@ordo/client';
import { ACCOUNT_CODES, type PersonRow } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { toast, whyNot } from '../../state/toasts.ts';
import { loadPeople, mayRunNow, personPath } from './data.ts';
import { handedWords, handOver, ReceiverSelect, receivers, ToMyself } from './handOver.tsx';
import { filesWords, runsWords } from './words.ts';

/** Removes a person. What they own has to go to someone else first; the two are one step here. */
export function RemoveDialog(props: {
  person: PersonRow;
  people: PersonRow[];
  onClose: () => void;
  onRemoved: () => void;
}) {
  const { person: p, people } = props;
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  /** The list counts decks and folders; the hub also keeps pictures of theirs, and says so when asked. */
  const [has, setHas] = useState(p.files > 0);
  const [runs, setRuns] = useState(false);
  useEffect(() => void mayRunNow(p).then(setRuns), [p]);
  const nobody = has && !receivers(people, p.id).length;
  const go = async () => {
    setBusy(true);
    setError(undefined);
    try {
      if (has) {
        const r = await handOver(p.id, to);
        setHas(false);
        toast(handedWords(r, p.name, people.find((o) => o.id === to)?.name ?? ''), 'ok', 8000);
      }
      await api(personPath(p.id), { method: 'DELETE' });
      toast(`${p.name} is removed`, 'ok');
      props.onRemoved();
    } catch (e) {
      if (e instanceof ApiFailure && e.code === ACCOUNT_CODES.hasFiles) setHas(true);
      else setError(whyNot(e));
    } finally {
      setBusy(false);
      void loadPeople();
    }
  };
  return (
    <Dialog
      title={`Remove ${p.name}?`}
      width={480}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" onClick={props.onClose}>
            Back
          </button>
          <button type="button" className="danger" disabled={busy || (has && !to)} onClick={() => void go()}>
            {has ? 'Hand over and remove' : 'Remove'}
          </button>
        </>
      }
    >
      <div className="people-form" data-remove>
        {runs && (
          <div className="banner" role="status" data-runs>
            A service is running now. {runsWords(p.name)}
          </div>
        )}
        <p>
          {p.name} is signed out everywhere, leaves every team, and is not in the list any more. To come back,
          they need a new invitation.
        </p>
        {has && (
          <p>
            They still own {p.files ? filesWords(p.files) : 'pictures or clips'}. Choose who gets them.
            Whoever a deck is shared with keeps it.
          </p>
        )}
        {has && <ReceiverSelect people={people} from={p.id} value={to} onChange={setTo} />}
        {has && <ToMyself to={to} />}
        {nobody && <span className="muted">Nobody else here can open Decks. Give someone Decks first.</span>}
        {p.pinnedAdmin && (
          <p>
            They are named as an admin in the settings of the church's server (ORDO_ADMIN_EMAILS), so they can
            come back by signing in. Take the address out there first.
          </p>
        )}
        {error && (
          <div className="banner red" role="alert">
            {error}
          </div>
        )}
      </div>
    </Dialog>
  );
}
