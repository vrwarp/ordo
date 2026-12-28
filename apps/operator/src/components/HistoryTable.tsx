import { api } from '@ordo/client';
import type { RevisionInfo } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { savedByText } from '../lib/savedBy.ts';
import { errorText } from '../state/toasts.ts';

/** The versions of something with what each changed, newest first, and Restore on all but the newest. */
export function HistoryTable({ from, onRestore }: { from: string; onRestore(r: RevisionInfo): void }) {
  const [list, setList] = useState<RevisionInfo[]>();
  const [err, setErr] = useState<string>();
  useEffect(() => {
    api<RevisionInfo[]>(from).then(setList, (e) => setErr(errorText(e)));
  }, [from]);
  return (
    <>
      {err && <div className="banner red">{err}</div>}
      {!list && !err && <span className="muted">Loading…</span>}
      {list?.length === 0 && <span className="muted">Nothing was changed yet.</span>}
      {!!list?.length && (
        <table className="list" style={{ width: '100%' }}>
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>Saved</th>
              <th style={{ textAlign: 'left' }}>By</th>
              <th style={{ textAlign: 'left' }}>Changed</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((r, i) => (
              <tr key={r.rev}>
                <td className="small">{new Date(r.savedAt).toLocaleString()}</td>
                <td className="muted small">{savedByText(r.savedBy)}</td>
                <td className="small">{r.title || (i === list.length - 1 ? 'First version' : '')}</td>
                <td style={{ textAlign: 'right' }}>
                  {i === 0 ? (
                    <span className="tag green">Current</span>
                  ) : (
                    <button type="button" className="small" onClick={() => onRestore(r)}>
                      Restore
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
