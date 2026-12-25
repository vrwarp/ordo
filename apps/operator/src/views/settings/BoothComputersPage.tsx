import { api } from '@ordo/client';
import { ACCOUNT_ROUTES, type BoothComputerPatch, type BoothComputerRow } from '@ordo/protocol';
import { type FormEvent, useCallback, useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Check, Field, Select, TextField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { thisIsPhone } from '../../lib/layout.ts';
import { useVenueLive } from '../../lib/venueLive.ts';
import { lockNow } from '../../services/lock.ts';
import { useLive } from '../../state/live.ts';
import { refreshSession, useSession } from '../../state/session.ts';
import { toast, whyNot } from '../../state/toasts.ts';

/** The times to choose from, in minutes; 0: only "Lock now". */
const LOCK_AFTER = [0, 5, 10, 15, 30, 60, 120];
export const lockWords = (min: number): string =>
  min === 0
    ? 'Only when someone locks it'
    : min % 60 === 0
      ? `After ${min / 60} ${min === 60 ? 'hour' : 'hours'} without use`
      : `After ${min} minutes without use`;
/** What retiring it does. During a service it may be the computer that runs it. */
export function retireWords(
  name: string,
  o: { here: boolean; live: boolean },
): { title: string; text: string } {
  const it = o.here ? `This is the computer you are at. ` : '';
  return o.live
    ? {
        title: 'A service is running now',
        text: `${it}If the service runs on ${name}, it is signed out in the middle of it, and the booth PIN may not open it again. Better wait until the service has ended.`,
      }
    : {
        title: `Retire ${name}?`,
        text: `${it}It is signed out if it was opened with the PIN, and is an ordinary computer from then on. You can set it up again at that computer.`,
      };
}
/** A service runs, on this computer or as an iPad hears of it. */
const serviceRuns = () =>
  useLive.getState().state.mode === 'live' || useVenueLive.getState().live !== undefined;
/** The question as it is asked now. */
export function retireQuestion(name: string, here: boolean): { title: string; text: string; yes: string } {
  const live = serviceRuns();
  return { ...retireWords(name, { here, live }), yes: live ? 'Retire it now' : 'Retire' };
}
export const seenWords = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

/** Settings → Booth computers (design/32 §5): the ones that open with the booth PIN, and this one. */
export function BoothComputersPage() {
  const here = useSession((s) => s.me?.boothComputer);
  const admin = useSession((s) => s.me?.person?.admin === true);
  const [rows, setRows] = useState<BoothComputerRow[]>();
  const [error, setError] = useState<string>();
  const [open, setOpen] = useState<string>();
  const load = useCallback(
    () =>
      api<BoothComputerRow[]>(ACCOUNT_ROUTES.boothComputers).then(
        (r) => {
          setRows(r);
          setError(undefined);
        },
        (e: unknown) => setError(whyNot(e)),
      ),
    [],
  );
  useEffect(() => void load(), [load]);
  const changed = async () => {
    // This computer's own name, PIN and time come with the session.
    await Promise.all([load(), refreshSession()]);
  };
  const row = rows?.find((r) => r.id === open);
  return (
    <div className="col" style={{ gap: 14, maxWidth: 720 }} data-booths-page>
      <h2>Booth computers</h2>
      <p className="muted" style={{ margin: 0 }}>
        A booth computer belongs to the church, not to a person. It opens with the booth PIN, also when the
        internet is down.
      </p>
      <ThisComputer here={here} onChanged={changed} />
      {error && (
        <div className="banner red row wrap" role="alert">
          <span className="grow">{error}</span>
          <button type="button" onClick={() => void load()}>
            Try again
          </button>
        </div>
      )}
      {!rows && !error && <span className="muted">Loading…</span>}
      {rows && <BoothList rows={rows} here={here?.id} admin={admin} onOpen={setOpen} />}
      {row && (
        <BoothDialog
          key={row.id}
          row={row}
          here={here?.id === row.id}
          onClose={() => setOpen(undefined)}
          onChanged={changed}
        />
      )}
    </div>
  );
}

function ThisComputer(props: { here?: { name: string }; onChanged: () => Promise<void> }) {
  const [naming, setNaming] = useState(false);
  if (props.here)
    return (
      <div className="card row wrap" data-this-booth>
        <span className="grow">
          This is a booth computer: <b>{props.here.name}</b>
        </span>
        <button type="button" onClick={() => void lockNow()}>
          <Icon name="lock" /> Lock now
        </button>
      </div>
    );
  if (thisIsPhone()) return null;
  return (
    <div className="card row wrap" data-this-booth="no">
      <span className="grow">Is this the computer in the booth that runs the services?</span>
      <button type="button" className="primary" onClick={() => setNaming(true)}>
        This is the booth computer
      </button>
      {naming && <NameDialog onClose={() => setNaming(false)} onDone={props.onChanged} />}
    </div>
  );
}

function NameDialog(props: { onClose: () => void; onDone: () => Promise<void> }) {
  const [name, setName] = useState('Booth computer');
  const [busy, setBusy] = useState(false);
  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      await api(ACCOUNT_ROUTES.boothComputers, { method: 'POST', json: { name: name.trim() } });
      toast('This is a booth computer now', 'ok');
      await props.onDone();
      props.onClose();
    } catch (err) {
      toast(whyNot(err), 'error', 8000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="This is the booth computer"
      width={480}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" form="booth-name" className="primary" disabled={busy || !name.trim()}>
            Set it up
          </button>
        </>
      }
    >
      <form id="booth-name" className="col" style={{ gap: 12 }} onSubmit={(e) => void save(e)}>
        <p style={{ margin: 0 }}>
          This browser then opens Booth with the booth PIN. Do it only on a computer that belongs to the
          church, in the browser that runs the services. Clearing that browser's data undoes it.
        </p>
        <TextField label="Name" value={name} onChange={setName} />
      </form>
    </Dialog>
  );
}

export function BoothList(props: {
  rows: BoothComputerRow[];
  here?: string;
  admin: boolean;
  onOpen: (id: string) => void;
}) {
  const { rows, admin } = props;
  if (!rows.length) return <span className="muted">No booth computers yet.</span>;
  return (
    <>
      <table className="list" data-booths>
        <thead>
          <tr>
            <th>Name</th>
            <th>Opens</th>
            <th>Locks</th>
            <th>Last opened</th>
            {admin && <th />}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} data-booth={r.id}>
              <td style={{ overflowWrap: 'anywhere' }}>
                {r.name}
                {r.id === props.here && (
                  <span className="tag green" style={{ marginLeft: 8 }}>
                    this one
                  </span>
                )}
                {(r.by || r.byPin) && (
                  <div className="muted small">Set up {r.by ? `by ${r.by}` : 'with the PIN'}</div>
                )}
              </td>
              <td>{r.pin ? 'With the PIN' : <span className="tag amber">Without a PIN</span>}</td>
              <td>{lockWords(r.lockAfterMin)}</td>
              <td className="muted">{r.lastSeen ? seenWords(r.lastSeen) : 'Not yet'}</td>
              {admin && (
                <td style={{ textAlign: 'right' }}>
                  <button
                    type="button"
                    className="small"
                    aria-label={`Change ${r.name}`}
                    onClick={() => props.onOpen(r.id)}
                  >
                    Change
                  </button>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {!admin && (
        <span className="muted small">
          An admin can rename or retire a booth computer, and set when it locks.
        </span>
      )}
    </>
  );
}

function BoothDialog(props: {
  row: BoothComputerRow;
  here: boolean;
  onClose: () => void;
  onChanged: () => Promise<void>;
}) {
  const { row, onClose } = props;
  const [name, setName] = useState(row.name);
  const [pin, setPin] = useState(row.pin);
  const [after, setAfter] = useState(row.lockAfterMin);
  const [busy, setBusy] = useState(false);
  const patch: BoothComputerPatch = {
    ...(name.trim() !== row.name ? { name: name.trim() } : {}),
    ...(pin !== row.pin ? { pin } : {}),
    ...(after !== row.lockAfterMin ? { lockAfterMin: after } : {}),
  };
  const ready = !busy && !!name.trim() && Object.keys(patch).length > 0;
  const path = `${ACCOUNT_ROUTES.boothComputers}/${encodeURIComponent(row.id)}`;
  const send = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast(done, 'ok');
      await props.onChanged();
      onClose();
    } catch (e) {
      toast(whyNot(e), 'error', 8000);
      setBusy(false);
    }
  };
  const retire = async () => {
    const { title, text, yes } = retireQuestion(row.name, props.here);
    if (await confirmDialog(title, text, yes, true))
      await send(() => api(path, { method: 'DELETE' }), `${row.name} is retired`);
  };
  const times = LOCK_AFTER.includes(row.lockAfterMin)
    ? LOCK_AFTER
    : [...LOCK_AFTER, row.lockAfterMin].sort((a, b) => a - b);
  return (
    <Dialog
      title={row.name}
      width={520}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="danger" disabled={busy} onClick={() => void retire()}>
            Retire…
          </button>
          <span className="spacer" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="booth" className="primary" disabled={!ready}>
            Save
          </button>
        </>
      }
    >
      <form
        id="booth"
        className="col"
        style={{ gap: 14 }}
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void send(() => api(path, { method: 'PUT', json: patch }), 'Saved');
        }}
        data-booth-form
      >
        <TextField label="Name" value={name} onChange={setName} />
        <div className="col" style={{ gap: 4 }}>
          <Check label="Ask for the booth PIN" value={pin} onChange={setPin} />
          <span className="muted small">
            {pin
              ? 'Switch this off only for a computer in a locked room.'
              : 'Whoever sits down at this computer can run a service.'}
          </span>
        </div>
        <Field label="Locks">
          <Select
            native
            value={String(after)}
            options={times.map((m) => ({ value: String(m), label: lockWords(m) }))}
            onChange={(v) => setAfter(Number(v))}
          />
        </Field>
        <span className="muted small">
          It never locks by itself during a service, or while its output windows are open. "Lock now" is
          always there.
        </span>
      </form>
    </Dialog>
  );
}
