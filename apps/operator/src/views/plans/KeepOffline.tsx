import type { Playlist } from '@ordo/domain';
import { useMemo } from 'react';
import { useVenueLive } from '../../lib/venueLive.ts';
import {
  bytesOf,
  forgetPlan,
  keepPlan,
  keptWhole,
  planFiles,
  setAuto,
  useKept,
} from '../../services/keepOffline.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';

const mb = (b: number) => `${Math.max(0.1, b / 1024 ** 2).toFixed(1)} MB`;

/** Whether this device shows the plan's slides without a network, and what it takes (design/28 §3.10). */
export function KeepOffline({ plan }: { plan: Playlist }) {
  const kept = useKept();
  const presentations = useLibrary((s) => s.data.presentations);
  const media = useLibrary((s) => s.data.media);
  const fonts = useLibrary((s) => s.data.fonts);
  const connected = useLive((s) => s.hubConnected);
  const live = useVenueLive((s) => s.live !== undefined);
  const files = useMemo(
    () => planFiles(plan, { presentations, media, fonts }),
    [plan, presentations, media, fonts],
  );
  if (!plan.items.length || typeof caches === 'undefined') return null;
  const whole = keptWhole(plan, files, kept);
  const busy = kept.busy === plan.id;
  const size = mb(bytesOf(files));
  return (
    <section className="plan-kept" data-plan-kept={whole ? 'yes' : whole === false ? 'part' : 'no'}>
      <p role="status">
        {busy
          ? 'Keeping it on this device…'
          : whole
            ? `Kept on this device: its slides show without a network (${size}).`
            : whole === false
              ? 'Kept on this device, but something in it is new since.'
              : 'Without a network this device shows the words of this plan, and its slides without pictures.'}
      </p>
      {kept.error && <p className="muted">{kept.error}</p>}
      {live && !whole && <p className="muted">A service is on: this waits until it has ended.</p>}
      <div className="plan-kept-acts">
        {!whole && (
          <button type="button" disabled={busy || !connected || live} onClick={() => void keepPlan(plan)}>
            {whole === false ? 'Get what is new' : `Keep offline (${size})`}
          </button>
        )}
        {whole !== undefined && !busy && (
          <button type="button" onClick={() => void forgetPlan(plan.id)}>
            Remove from this device
          </button>
        )}
      </div>
      <label className="plan-pick">
        <input type="checkbox" checked={!!kept.auto} onChange={(e) => setAuto(e.target.checked)} />
        <span>Always keep the next plan</span>
      </label>
    </section>
  );
}
