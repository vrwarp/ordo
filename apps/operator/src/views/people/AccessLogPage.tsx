import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type AccessLogRow } from '@ordo/protocol';
import { useCallback, useEffect, useState } from 'react';
import { whyNot } from '../../state/toasts.ts';
import { useLoadPeople } from './data.ts';
import { LoadFailed } from './parts.tsx';
import './people.css';
import { logSentence, otherNames, rowConcerns } from './words.ts';

const PAGE = 50;
/** With one person chosen, that many rows are looked through at a time: the hub keeps no list for each person. */
const LOOK = 500;

const stamp = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
/** The value of a name in the list, apart from people's ids. */
const nameKey = (name: string) => `name ${name}`;
const year = (iso: string) => new Date(iso).getFullYear();

/** Who signed in, and who changed what about people, teams, shares and booth computers; admins only. */
export function AccessLogPage() {
  const { data } = useLoadPeople();
  const [rows, setRows] = useState<AccessLogRow[]>([]);
  const [end, setEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [id, setId] = useState('');
  // Someone who is not in the list any more is the one an admin looks for: chosen by name, from the rows.
  const others = data ? otherNames(rows, data.people) : [];
  const person =
    data?.people.find((p) => p.id === id) ??
    others.map((name) => ({ name })).find((o) => nameKey(o.name) === id);
  const more = useCallback(async (after: AccessLogRow[], limit: number) => {
    setBusy(true);
    try {
      const last = after[after.length - 1];
      const q = new URLSearchParams({ limit: String(limit), ...(last ? { before: String(last.id) } : {}) });
      const next = await api<AccessLogRow[]>(`${ACCOUNT_ROUTES.accessLog}?${q}`);
      setRows([...after, ...next]);
      setEnd(next.length < limit);
      setError(undefined);
    } catch (e) {
      setError(whyNot(e));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => void more([], PAGE), [more]);
  const shown = person ? rows.filter((r) => rowConcerns(r, person)) : rows;
  const oldest = rows[rows.length - 1];
  return (
    <div className="people-page" data-access-log-page>
      <h2>History of access</h2>
      <p className="muted">
        Sign-ins, wrong PINs, and changes to people, teams, sharing and booth computers. It never names a
        deck.
      </p>
      <label className="field" style={{ maxWidth: 320 }}>
        <span>About</span>
        <select
          value={id}
          onChange={(e) => {
            setId(e.target.value);
            if (e.target.value && !end && rows.length < LOOK) void more(rows, LOOK);
          }}
        >
          <option value="">Everyone</option>
          {data?.people.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
          {others.length > 0 && (
            <optgroup label="Removed, or renamed since">
              {others.map((name) => (
                <option key={name} value={nameKey(name)}>
                  {name}
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </label>
      {error && <LoadFailed why={error} again={() => void more(rows, PAGE)} />}
      <LogRows rows={shown} />
      {!busy && !error && !shown.length && (
        <span className="muted">
          {person && !end && oldest
            ? `Nothing about ${person.name} since ${stamp(oldest.at)}.`
            : 'Nothing here yet.'}
        </span>
      )}
      {busy && <span className="muted">Loading…</span>}
      {!busy && !end && !error && rows.length > 0 && (
        <div>
          <button type="button" onClick={() => void more(rows, person ? LOOK : PAGE)}>
            {person ? 'Look further back' : 'Show older'}
          </button>
        </div>
      )}
    </div>
  );
}

export function LogRows({ rows }: { rows: readonly AccessLogRow[] }) {
  const now = new Date().getFullYear();
  return (
    <ul className="people-log" data-access-log>
      {rows.map((r) => (
        <li key={r.id} className="people-log-row" data-what={r.what}>
          <time className="muted small" dateTime={r.at} title={r.ip ? `From ${r.ip}` : undefined}>
            {stamp(r.at)}
            {year(r.at) !== now && ` ${year(r.at)}`}
          </time>
          <span>{logSentence(r)}</span>
        </li>
      ))}
    </ul>
  );
}
