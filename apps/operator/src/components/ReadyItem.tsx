import { demoWithoutHub } from '@ordo/client';
import { useState } from 'react';
import { readyLine, unsavedScreens } from '../lib/readyLine.ts';
import { chunk } from '../pages.ts';
import { ipadName, useIpads } from '../state/ipads.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { DialogHost } from './DialogHost.tsx';

const READY = chunk('../views/home/ReadyDialog.tsx', () =>
  import('../views/home/ReadyDialog.tsx').then((m) => m.ReadyDialog),
);

export function ReadyHost({ onClose }: { onClose: () => void }) {
  return <DialogHost name="ready" title="Run without the hub" chunk={READY} props={{ onClose }} />;
}

/** In the status bar, once somebody has asked for it: how far this computer gets without the hub (design/40 step 3). */
export function ReadyItem() {
  const ready = useLive((s) => s.ready);
  const [open, setOpen] = useState(false);
  const outputs = useLibrary((s) => s.data.settings.outputs);
  const saved = useLive((s) => s.screensSaved);
  const line = ready && readyLine(ready, unsavedScreens(outputs, saved));
  const { known, state } = useIpads();
  const lost = Object.values(known).filter((i) => state[i.device] !== 'on');
  const alone = useLive((s) => s.authority === 'fallback');
  if (!open && (!ready?.on || demoWithoutHub()) && !(alone && lost.length)) return null;
  return (
    <>
      {alone && lost.length > 0 && (
        <button type="button" className="sb-item sb-button" data-ipads-lost onClick={() => setOpen(true)}>
          <span className="dot sm amber" />
          <span className="ellipsis">
            {lost.length === 1
              ? `${ipadName(lost[0]!)} does not follow`
              : `${lost.length} iPads do not follow`}
          </span>
        </button>
      )}
      {line && ready?.on && (
        <button
          type="button"
          className="sb-item sb-button"
          data-ready={line.ok ? 'yes' : 'no'}
          onClick={() => setOpen(true)}
        >
          <span className={`dot sm ${line.ok ? 'green' : 'amber'}`} />
          <span className="ellipsis">{line.text}</span>
        </button>
      )}
      {open && <ReadyHost onClose={() => setOpen(false)} />}
    </>
  );
}
