import { type BandTried, type Playlist, orderIds, sameKey, songOf } from '@ordo/domain';
import { useState } from 'react';
import { api } from '@ordo/client';
import { BAND_ROUTES } from '@ordo/protocol';
import { useBand } from '../../state/band.ts';
import { useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { asChange, openOf } from '../../lib/bandPlan.ts';

const sameDay = (at: number) => new Date(at).toDateString() === new Date().toDateString();
type Item = Playlist['items'][number];

/** The second service of a day (W31.a): what the first one did differently, for the songs this plan has too. */
export function TakeOver({ plan }: { plan: Playlist }) {
  const left = useBand((s) => s.left);
  const presentations = useLibrary((s) => s.data.presentations);
  const [not, setNot] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (not === plan.id) return null;
  const has = (it: Item, t: BandTried): boolean => {
    if (it.kind !== 'presentation') return true;
    const p = presentations.find((x) => x.id === it.presentationId);
    if (!p) return true;
    const key = it.band?.key ?? p.meta.key;
    if (t.key?.now && !(key && sameKey(key, t.key.now))) return false;
    if (t.order && orderIds(songOf(p), it).join() !== t.order.sections.join()) return false;
    return !t.note || it.band?.note === t.note;
  };
  const rows = left
    .filter((l) => !l.rehearsal && sameDay(l.at))
    .flatMap(openOf)
    .flatMap((t) => {
      const it = plan.items.find((x) => x.kind === 'presentation' && x.presentationId === t.song);
      return it && !has(it, t) ? [{ t, it }] : [];
    });
  if (!rows.length) return null;
  const take = (some: typeof rows) => {
    setBusy(true);
    const changes = some.map(({ t, it }) =>
      asChange(it.id, t, presentations.find((p) => p.id === t.song)?.meta.key),
    );
    api(BAND_ROUTES.plan, { method: 'POST', json: { plan: plan.id, changes } })
      .then(
        () => toast(`${plan.name} has it as it was played.`, 'ok'),
        (e) => toast(errorText(e), 'error', 8000),
      )
      .finally(() => setBusy(false));
  };
  return (
    <section className="banner take-over" data-take-over={rows.length}>
      <div className="row wrap">
        <b className="grow">Take over today’s changes?</b>
        {rows.length > 1 && (
          <button type="button" className="small primary" disabled={busy} onClick={() => take(rows)}>
            All of them
          </button>
        )}
        <button type="button" className="small ghost" onClick={() => setNot(plan.id)}>
          Not now
        </button>
      </div>
      <ul className="band-people">
        {rows.map((r) => (
          <li key={r.it.id}>
            <span className="grow">
              <b>{r.t.title}</b>{' '}
              <span className="small">
                {[r.t.key?.now && `in ${r.t.key.now}`, r.t.order?.now, r.t.note && `“${r.t.note}”`]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </span>
            <button type="button" className="small" disabled={busy} onClick={() => take([r])}>
              Take it
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
