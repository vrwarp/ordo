import { api } from '@ordo/client';
import { useEffect, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { useSession } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** 'Dec 24, 2026' or 'Dec 24, 2026, 10:15 AM' of `ordo-2026-12-24.db` and `ordo-2026-12-24-101502.db` (venue time). */
export function backupTime(file: string): string {
  const m = /(\d{4})-(\d{2})-(\d{2})(?:-(\d{2})(\d{2})\d{2})?/.exec(file);
  if (!m) return file;
  const [y, mo, d, h, min] = m.slice(1).map((x) => Number(x ?? 0)) as [
    number,
    number,
    number,
    number,
    number,
  ];
  return new Date(y, mo - 1, d, h, min).toLocaleString(undefined, {
    dateStyle: 'medium',
    ...(m[4] ? { timeStyle: 'short' } : {}),
  });
}

export function BackupsPage() {
  const [files, setFiles] = useState<string[]>();
  const accounts = useSession((s) => !!s.me?.accounts);
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setFailed(undefined);
    try {
      setFiles((await api<{ files: string[] }>('/backup/list')).files);
    } catch (e) {
      setFailed(errorText(e));
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency list
  useEffect(() => {
    void load();
  }, []);
  const copyRestore = async (file: string) => {
    const cmd = `ordo-hub restore ${file}`;
    try {
      await navigator.clipboard.writeText(cmd);
      toast(`Copied: ${cmd}`, 'info');
    } catch {
      toast('Could not copy to the clipboard.', 'warn');
    }
  };
  return (
    <div className="col" style={{ gap: 12, maxWidth: 640 }}>
      <h2>Backups</h2>
      <p className="muted" style={{ margin: 0 }}>
        Every night at 03:00 (venue time), the hub saves songs, playlists, and settings, and keeps 30 days.
        Media files are not in the backup, only a list of them. To go back to one, stop the hub and run its
        restore command on the hub’s computer.
      </p>
      {accounts && (
        <p className="muted" style={{ margin: 0 }} data-restore-people>
          After a restore, everyone must sign in again with their account, and open invitations no longer
          work. Booth computers and PINs keep working. People, teams, and shares return to how they were in
          the backup; check <a href="#/settings/people">People</a>, as someone you removed since may be back.
        </p>
      )}
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await api('/backup/run', { method: 'POST' });
              toast('Backed up.', 'ok');
              await load();
            } catch (e) {
              toast(errorText(e), 'error');
            } finally {
              setBusy(false);
            }
          }}
        >
          {busy ? 'Backing up…' : 'Back up now'}
        </button>
      </div>
      {failed ? (
        <div className="banner warn row" style={{ margin: 0, gap: 10 }}>
          <span className="grow">Could not read the backups: {failed}</span>
          <button type="button" className="small" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : (
        !files?.length && <span className="muted">{files ? 'No backups yet.' : 'Loading…'}</span>
      )}
      {!!files?.length && (
        <table className="list">
          <tbody>
            {files.map((f) => (
              <tr key={f}>
                <td>{backupTime(f)}</td>
                <td className="mono muted">{f}</td>
                <td style={{ textAlign: 'right' }}>
                  <button type="button" className="small" onClick={() => void copyRestore(f)}>
                    <Icon name="copy" size={12} />
                    Copy restore command
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
