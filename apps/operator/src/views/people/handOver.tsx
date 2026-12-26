import { api } from '@ordo/client';
import type { HandOverRes, PersonRow } from '@ordo/protocol';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { toast } from '../../state/toasts.ts';
import { change, isMe, personPath } from './data.ts';
import { filesWords } from './words.ts';

/** Whoever may be given files: active, and with Decks. */
export const receivers = (people: readonly PersonRow[], from: string): PersonRow[] =>
  people.filter((o) => o.id !== from && o.state === 'active' && (o.decks || o.admin));

export function ReceiverSelect(props: {
  people: readonly PersonRow[];
  from: string;
  value: string;
  onChange: (id: string) => void;
}) {
  const to = receivers(props.people, props.from);
  return (
    <label className="field">
      <span>Hand their files to</span>
      <select value={props.value} onChange={(e) => props.onChange(e.target.value)} data-hand-to>
        <option value="">Choose a person</option>
        {to.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name} ({o.email})
          </option>
        ))}
      </select>
    </label>
  );
}
export const handOver = (from: string, to: string): Promise<HandOverRes> =>
  api<HandOverRes>(personPath(from, '/hand-over'), { method: 'POST', json: { to } });
export function handedWords(r: HandOverRes, from: string, to: string): string {
  const n = (k: number, one: string, more: string) => (k ? [`${k} ${k === 1 ? one : more}`] : []);
  const what = [
    ...n(r.decks, 'deck', 'decks'),
    ...n(r.folders, 'folder', 'folders'),
    ...n(r.media, 'image or clip', 'images and clips'),
  ];
  const all = what.length > 1 ? `${what.slice(0, -1).join(', ')} and ${what.at(-1)}` : what[0];
  return all ? `${to} received ${all} from ${from}.` : `${to} received ${from}’s files.`;
}

/** An admin who takes somebody's files can open them all, the private ones too. */
export const ToMyself = ({ to }: { to: string }) =>
  to && isMe(to) ? (
    <p data-to-myself>
      You’ll then be able to open all of them, including their private decks. Access history will record this.
    </p>
  ) : null;

export function HandOverDialog(props: { person: PersonRow; people: PersonRow[]; onClose: () => void }) {
  const { person: p, people } = props;
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const name = people.find((o) => o.id === to)?.name ?? '';
  return (
    <Dialog
      title={`Hand over ${p.name}’s files`}
      width={480}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" onClick={props.onClose}>
            Back
          </button>
          <button
            type="button"
            className="primary"
            disabled={!to || busy}
            onClick={async () => {
              setBusy(true);
              const r = await change(() => handOver(p.id, to));
              setBusy(false);
              if (!r) return;
              toast(handedWords(r.ok, p.name, name), 'ok', 8000);
              props.onClose();
            }}
          >
            Hand over
          </button>
        </>
      }
    >
      <div className="people-form">
        <p>
          All of it goes to one person: {filesWords(p.files)}, along with the images and clips in them.{' '}
          {p.name} keeps nothing. Whoever a deck is shared with keeps it.
        </p>
        <ReceiverSelect people={people} from={p.id} value={to} onChange={setTo} />
        <ToMyself to={to} />
      </div>
    </Dialog>
  );
}
