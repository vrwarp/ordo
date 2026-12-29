import { api } from '@ordo/client';
import {
  parseKey,
  planSong,
  type PlaylistItem,
  type Presentation,
  type SongItem,
  type SongLine,
  songOf,
  startKeys,
} from '@ordo/domain';
import { useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { ChartEditor } from './ChartEditor.tsx';
import { withLines } from './SongBand.tsx';
import { withBand } from './SongForBand.tsx';

type Charts = Record<string, SongLine[]>;

/** Put charts of a plan into the song itself; the version that is there now is read first, so that nobody's work goes. */
async function intoSong(id: string, charts: Charts): Promise<boolean> {
  try {
    const now = await api<Presentation>(`/presentations/${id}`);
    const next = Object.entries(charts).reduce((p, [s, lines]) => withLines(p, s, lines), now);
    upsertLocal(
      'presentations',
      await api<Presentation>(`/presentations/${id}`, { method: 'PUT', json: next }),
    );
    return true;
  } catch (e) {
    toast(`Could not save the song: ${errorText(e)}`, 'error');
    return false;
  }
}

/** The chart of a song from inside a plan: "For this service" or "For the song" (prd/16 EDIT-3). */
export function PlanChart({
  item,
  p,
  disabled,
  onChange,
}: {
  item: SongItem;
  p: Presentation;
  disabled: boolean;
  onChange: (it: PlaylistItem) => void;
}) {
  const [open, setOpen] = useState(false);
  const own = item.band?.charts;
  const without = (it: SongItem) => withBand(it, { charts: undefined });
  return (
    <div className="col" style={{ gap: 6 }} data-plan-chart>
      {own && (
        <div className="band-copied" role="note" data-own-chart>
          <span>The chords are different for this service.</span>
          <span className="row wrap" style={{ gap: 4 }}>
            <button
              type="button"
              className="small"
              disabled={disabled}
              onClick={() =>
                void intoSong(p.id, own).then((ok) => {
                  if (!ok) return;
                  onChange(without(item));
                  toast(`“${p.title}” has these chords from now on.`, 'ok');
                })
              }
            >
              Put them in the song
            </button>
            <button
              type="button"
              className="small"
              disabled={disabled}
              onClick={() => onChange(without(item))}
            >
              Use the song’s own
            </button>
          </span>
        </div>
      )}
      <button
        type="button"
        className="small"
        style={{ alignSelf: 'flex-start' }}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Change the chords…
      </button>
      {open && <PlanChartDialog item={item} p={p} onChange={onChange} onClose={() => setOpen(false)} />}
    </div>
  );
}

function PlanChartDialog({
  item,
  p,
  onChange,
  onClose,
}: {
  item: SongItem;
  p: Presentation;
  onChange: (it: PlaylistItem) => void;
  onClose: () => void;
}) {
  const song = planSong(item, songOf(p));
  const from = parseKey(p.meta.key);
  const [mine, setMine] = useState<Charts>({});
  const [busy, setBusy] = useState(false);
  const began = useMemo(() => (from ? startKeys(p.sections, from) : undefined), [p.sections, from]);
  const extra = new Set(item.band?.extra?.map((x) => x.id));
  const sections = song.sections.map((s) => ({
    id: s.id,
    label: s.label,
    lines: mine[s.id] ?? s.lines,
    ...(s.band ? { band: true } : {}),
  }));
  const changed = Object.keys(mine).length > 0;
  /** What only this plan has stays with it. */
  const withExtra = (it: SongItem) =>
    withBand(it, {
      extra: it.band?.extra?.map((x) => (mine[x.id] ? { ...x, chart: mine[x.id]! } : x)),
    });
  const charts = Object.fromEntries(Object.entries(mine).filter(([id]) => !extra.has(id)));
  const forNow = () => {
    onChange(
      withBand(withExtra(item), {
        charts: Object.keys(charts).length ? { ...item.band?.charts, ...charts } : item.band?.charts,
      }),
    );
    onClose();
  };
  const forSong = async () => {
    setBusy(true);
    const ok = await intoSong(p.id, charts);
    setBusy(false);
    if (!ok) return;
    const left = Object.fromEntries(
      Object.entries(item.band?.charts ?? {}).filter(([id]) => !(id in charts)),
    );
    if (item.band?.charts || extra.size)
      onChange(withBand(withExtra(item), { charts: Object.keys(left).length ? left : undefined }));
    toast(`Saved in “${p.title}”.`, 'ok');
    onClose();
  };
  return (
    <Dialog
      title={`Chords of “${p.title}”${song.key ? ` in ${song.key}` : ''}`}
      width={820}
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">
            {changed ? 'Who should have this?' : 'Nothing is changed yet.'}
          </span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={!changed || busy} onClick={() => void forSong()}>
            For the song, always
          </button>
          <button type="button" className="primary" disabled={!changed || busy} onClick={forNow}>
            For this service
          </button>
        </>
      }
    >
      <ChartEditor
        sections={sections}
        from={from}
        shown={parseKey(song.key)}
        began={began}
        onLines={(s, lines) => setMine((m) => ({ ...m, [s]: lines }))}
      />
    </Dialog>
  );
}
