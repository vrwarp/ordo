import { useEffect, useRef, useState } from 'react';
import { closePicker, pickFromDrive, warmPicker } from '../lib/googlePicker.ts';
import { type DriveMiss, driveFiles, driveTypes } from '../services/driveFiles.ts';
import { useSession } from '../state/session.ts';
import { errorText, toast } from '../state/toasts.ts';
import { registerModal } from './dialogEscape.ts';

/** Whether this hub has Google's file picker set up (design/48), for words that speak of it. */
export const useDriveOn = (): boolean => useSession((s) => !!s.me?.drive);

/**
 * "Google Drive…": files chosen in Google's own picker, handed on as if they were of this computer. Nothing on a hub
 * where it is not set up. `off`: why not now; then nothing of Google's is loaded either.
 */
export function DriveButton(props: {
  onFiles: (files: File[]) => void;
  several?: boolean;
  /** PDF files can be imported now. */
  pdf?: boolean;
  disabled?: boolean;
  off?: string;
  /** `onFiles` closes what this is in: what did not come is told beside the page. */
  leaves?: boolean;
}) {
  const drive = useSession((s) => s.me?.drive);
  const email = useSession((s) => s.me?.person?.email);
  const [busy, setBusy] = useState('');
  const [missed, setMissed] = useState<DriveMiss[]>([]);
  /** The page this is on is still open. */
  const here = useRef(true);
  /** Which choice Google's windows are open for; 0: none. */
  const picking = useRef(0);
  const count = useRef(0);
  const on = !!drive && !props.off;
  useEffect(() => {
    // A browser opens Google's window only right after a click, so what it needs is loaded before.
    if (on) void warmPicker().catch(() => undefined);
  }, [on]);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
      if (picking.current) closePicker();
    };
  }, []);
  if (!drive) return null;

  const choose = async () => {
    setMissed([]);
    let shut: (() => void) | undefined;
    const mine = ++count.current;
    picking.current = mine;
    const picked = () => {
      shut?.();
      if (picking.current === mine) picking.current = 0;
    };
    try {
      const chosen = await pickFromDrive(drive, {
        types: driveTypes(props.pdf !== false),
        several: !!props.several,
        email,
        // Google's picker is a page over this one: no key of ours acts, and no dialog under it takes the focus back.
        onOpen: () => {
          shut = registerModal();
        },
      });
      picked();
      if (!chosen) return;
      const n = chosen.files.length;
      const got = await driveFiles(chosen, (name, i) =>
        setBusy(`Getting ${name} from Google Drive${n > 1 ? ` (${i} of ${n})` : ''}…`),
      );
      if (got.files.length) props.onFiles(got.files);
      if (here.current && !(props.leaves && got.files.length)) setMissed(got.missed);
      else for (const m of got.missed) toast(`${m.name}: ${m.why}`, 'error', 10_000);
    } catch (e) {
      picked();
      toast(errorText(e), 'error', 8000);
    } finally {
      setBusy('');
    }
  };
  return (
    <div className="col" style={{ gap: 8 }} data-drive>
      <div className="row" style={{ gap: 10 }}>
        <button
          type="button"
          disabled={!!busy || props.disabled || !!props.off}
          onClick={() => void choose()}
          data-drive-choose
        >
          Choose from Google Drive…
        </button>
        {(busy || props.off) && (
          <span className="muted small" role={busy ? 'status' : undefined}>
            {busy || props.off}
          </span>
        )}
      </div>
      {missed.map((m) => (
        <div key={m.name} className="banner small" role="alert" data-drive-missed>
          <span>
            <b>{m.name}</b>: {m.why}
            {m.download && (
              <>
                {' '}
                <a href={m.download} target="_blank" rel="noreferrer">
                  Download it from Google
                </a>
                , then choose or drop the downloaded file here.
              </>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
