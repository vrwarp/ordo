import type { TrashRow } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { confirmDialog } from './Confirm.tsx';
import { Icon } from './Icons.tsx';
import { useLibrary } from '../state/library.ts';
import { ago } from '../lib/ago.ts';
import { goesIn, loadTrash, purge, restore, trashedWhat, useTrash } from '../services/trash.ts';

const ICON = {
  presentation: 'layers',
  folder: 'folder',
  team: 'users',
  playlist: 'playlists',
  media: 'video',
} as const;

/** The trash of My decks, the reader's teams and Booth, newest first (design/35 §5). */
export function TrashList() {
  const { rows, failed } = useTrash();
  const [busy, setBusy] = useState(false);
  // Read again whenever something comes or goes: a deletion by somebody else too.
  const lib = useLibrary((s) => s.data.access);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `lib` says that something changed
  useEffect(() => {
    const t = setTimeout(() => void loadTrash(), 150);
    return () => clearTimeout(t);
  }, [lib]);
  if (!rows)
    return failed ? (
      <div className="banner red">{failed}</div>
    ) : (
      <p className="muted">Looking in the trash…</p>
    );
  if (!rows.length)
    return (
      <div className="decks-empty">
        <h2>The trash is empty</h2>
        <p className="muted">What is deleted stays here for 30 days, and can be restored.</p>
      </div>
    );
  const run = (what: Promise<unknown>) => {
    setBusy(true);
    void what.finally(() => setBusy(false));
  };
  const forGood = async (r: TrashRow) => {
    const all = r.kind === 'folder' || r.kind === 'team';
    const text = `${all ? 'It goes with everything in it' : 'It goes'}, and its history. Nobody can restore it after this.`;
    if (await confirmDialog(`Delete “${r.name}” for good?`, text, 'Delete for good', true)) await purge(r);
  };
  return (
    <ul className="trash-list" aria-label="Trash" aria-busy={busy}>
      {rows.map((r) => (
        <li key={r.id} data-trashed={r.name}>
          <Icon name={ICON[r.kind]} size={20} />
          <span className="grow">
            <span className="share-name" title={r.name}>
              {r.name}
            </span>
            <span className="muted small">
              {trashedWhat(r)}
              {r.kind !== 'team' && ` · ${r.placeName}`} · {r.by ?? 'Somebody with the booth PIN'} deleted it{' '}
              {ago(r.at)} · {goesIn(r.until)}
            </span>
          </span>
          <button type="button" disabled={busy} onClick={() => run(restore(r.id))}>
            Restore
          </button>
          {r.purge && (
            <button type="button" className="ghost" disabled={busy} onClick={() => run(forGood(r))}>
              Delete for good…
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}
