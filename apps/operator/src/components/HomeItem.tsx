import { useState } from 'react';
import { DialogHost } from './DialogHost.tsx';
import { isWork } from '../lib/isWork.ts';
import { chunk } from '../pages.ts';
import { useLive } from '../state/live.ts';

const HOME = chunk('../views/home/HomeDialog.tsx', () =>
  import('../views/home/HomeDialog.tsx').then((m) => m.HomeDialog),
);

/** What was sent before this was looked at, or before this page opened. */
let lastSeen = Date.now() - 60_000;

/** In the status bar: how much was done here that the hub has not got yet (design/42). Nothing: nothing is said. */
export function HomeItem() {
  const list = useLive((s) => s.changes);
  const [open, setOpen] = useState(false);
  const waits = list.filter((w) => w.state === 'waiting' && w.kind !== 'record').length;
  const asks = list.filter((w) => w.state === 'left-out').length;
  const [seen, setSeen] = useState(lastSeen);
  const sent = list.filter((w) => w.state === 'confirmed' && isWork(w) && w.at > seen).length;
  const close = () => {
    setOpen(false);
    if (waits || asks) return;
    lastSeen = Date.now();
    setSeen(lastSeen);
  };
  if (!waits && !asks && !sent && !open) return null;
  const text = asks
    ? `${asks} ${asks === 1 ? 'change needs' : 'changes need'} a decision`
    : !waits
      ? 'The hub has everything from here'
      : `${waits} ${waits === 1 ? 'change waits' : 'changes wait'} for the hub`;
  return (
    <>
      <button
        type="button"
        className="sb-item sb-button"
        {...(waits || asks ? { 'data-changes': waits + asks } : { 'data-home-done': '' })}
        onClick={() => setOpen(true)}
      >
        <span className={`dot sm ${asks ? 'red' : waits ? 'amber' : 'green'}`} />
        <span>{text}</span>
      </button>
      {open && (
        <DialogHost name="changes" title="Changes for the hub" chunk={HOME} props={{ onClose: close }} />
      )}
    </>
  );
}
