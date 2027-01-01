import type { Playlist } from '@ordo/domain';
import { useState } from 'react';
import { bandUsed, lateReady, openCount } from '../../lib/bandPlan.ts';
import { useBand } from '../../state/band.ts';
import { useLibrary } from '../../state/library.ts';
import { AfterDialog } from './After.tsx';
import './band.css';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** What the band waits for, at the top of the plans: one that is not ready two days before (NEWS-6), and what was tried. */
export function BandHome({ playlists }: { playlists: readonly Playlist[] }) {
  const used = useLibrary((s) => bandUsed(s.data.presentations));
  const left = useBand((s) => s.left);
  const [open, setOpen] = useState(false);
  const late = used ? playlists.filter((p) => lateReady(p, today())) : [];
  // Without a chart here only a rehearsal leaves something to decide: what it changed is in no plan.
  const n = openCount(used ? left : left.filter((l) => l.rehearsal), playlists);
  if (!late.length && !n && !open) return null;
  return (
    <div className="band-home">
      {late.map((p) => (
        <a key={p.id} className="banner" href={`#/playlists/${p.id}`} data-late-ready={p.name}>
          <span>
            <b>{p.name}</b> is {p.serviceDate === today() ? 'today' : 'in two days or less'}, and not marked
            ready for the band.
          </span>
        </a>
      ))}
      {n > 0 && (
        <button type="button" onClick={() => setOpen(true)} data-to-settle={n}>
          What was different: {n} to keep or let go
        </button>
      )}
      {open && <AfterDialog onClose={() => setOpen(false)} />}
    </div>
  );
}
