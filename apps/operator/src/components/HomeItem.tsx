import { useState } from 'react';
import { DialogHost } from './DialogHost.tsx';
import { chunk } from '../pages.ts';
import { useLive } from '../state/live.ts';

const HOME = chunk('../views/home/HomeDialog.tsx', () =>
  import('../views/home/HomeDialog.tsx').then((m) => m.HomeDialog),
);

/** In the status bar: how much was done here that the hub has not got yet (design/40). Nothing: nothing is said. */
export function HomeItem() {
  const list = useLive((s) => s.changes);
  const [open, setOpen] = useState(false);
  const waits = list.filter((w) => w.state === 'waiting').length;
  const asks = list.filter((w) => w.state === 'left-out').length;
  if (!waits && !asks && !open) return null;
  const text = asks
    ? `${asks} ${asks === 1 ? 'change needs' : 'changes need'} a decision`
    : `${waits} ${waits === 1 ? 'change waits' : 'changes wait'} for the hub`;
  return (
    <>
      <button
        type="button"
        className="sb-item sb-button"
        data-changes={waits + asks}
        onClick={() => setOpen(true)}
      >
        <span className={`dot sm ${asks ? 'red' : 'amber'}`} />
        <span>{text}</span>
      </button>
      {open && (
        <DialogHost
          name="changes"
          title="Changes for the hub"
          chunk={HOME}
          props={{ onClose: () => setOpen(false) }}
        />
      )}
    </>
  );
}
