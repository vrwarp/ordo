import { api } from '@ordo/client';
import type { HandOverRes, PersonRow } from '@ordo/protocol';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { toast } from '../../state/toasts.ts';
import { change, personPath } from './data.ts';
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
export function handedWords(r: HandOverRes, to: string): string {
  const n = (k: number, one: string, more: string) => (k ? [`${k} ${k === 1 ? one : more}`] : []);
  const what = [
    ...n(r.decks, 'deck', 'decks'),
    ...n(r.folders, 'folder', 'folders'),
    ...n(r.media, 'picture or clip', 'pictures and clips'),
  ];
  return `${to} now has ${what.join(', ') || 'their files'}`;
}

export function HandOverDialog(props: { person: PersonRow; people: PersonRow[]; onClose: () => void }) {
  const { person: p, people } = props;
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const name = people.find((o) => o.id === to)?.name ?? '';
  return (
    <Dialog
      title={`Hand over the files of ${p.name}`}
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
              toast(handedWords(r.ok, name), 'ok', 8000);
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
          All of it goes to one person: {filesWords(p.files)}, and the pictures and clips in them. {p.name}{' '}
          keeps nothing. Whoever a deck is shared with keeps it.
        </p>
        <ReceiverSelect people={people} from={p.id} value={to} onChange={setTo} />
      </div>
    </Dialog>
  );
}
