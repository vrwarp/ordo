import {
  barLine,
  capoShapes,
  type ItemBand,
  keysLike,
  movedRises,
  newId,
  orderText,
  parseKey,
  planSong,
  type PlaylistItem,
  type Presentation,
  readOrder,
  type SongItem,
  type SongLine,
  songOf,
} from '@ordo/domain';
import { useState } from 'react';
import { NumberField, PropertyRow, Select, TextField } from '../../components/fields.tsx';
import { lacksOfItem, lackText } from '../../lib/bandPlan.ts';
import { useBand } from '../../state/band.ts';
import { withSections } from '../playlists/itemActions.ts';
import { PlanChart } from './PlanChart.tsx';
import './band.css';

/** A song's band part changed; what is empty goes. */
export function withBand(it: SongItem, change: Partial<ItemBand>): SongItem {
  const band = Object.fromEntries(
    Object.entries({ ...it.band, ...change }).filter(
      ([, v]) => v !== undefined && v !== '' && !(Array.isArray(v) && !v.length),
    ),
  ) as ItemBand;
  const { band: _b, ...rest } = it;
  return Object.keys(band).length ? { ...rest, band } : rest;
}

/** The order of a song as somebody typed it: slides and charts take the same (PLAN-2). */
export function withOrder(it: SongItem, sections: string[], rises: ItemBand['rises']): SongItem {
  return withBand(withSections(it, sections) as SongItem, { rises: rises?.length ? rises : undefined });
}

/** The keys a song may be put in, both spellings where both are usual. */
export const keyChoices = (key: string | undefined): readonly string[] =>
  keysLike(parseKey(key) ?? parseKey('C')!);

/** What this plan says of a song for the band: key, tempo, who leads, a note, the order (prd/16 PLAN-1 to PLAN-3). */
export function SongForBand({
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
  const song = songOf(p);
  const s = planSong(item, song);
  const b = item.band ?? {};
  const set = (change: Partial<ItemBand>) => onChange(withBand(item, change));
  const last = useBand((x) => x.played[p.id]);
  const lacks = lacksOfItem(item, p);
  const [text, setText] = useState<string>();
  const typed = text === undefined ? undefined : readOrder(text, s.sections);
  const keep = () => {
    if (typed && !typed.unknown.length && text!.trim() !== orderText(s))
      onChange(withOrder(item, typed.sections, typed.rises));
    if (!typed?.unknown.length) setText(undefined);
  };
  const usual = song.key ? `${song.key} (the song’s own)` : 'No key';
  const variants = song.variants ?? [];
  const easy = s.key && parseKey(s.key) ? capoShapes(parseKey(s.key)!).find((x) => x.capo && x.easy) : null;
  const [adding, setAdding] = useState(false);
  return (
    <div className="prop-section band-part" data-for-band>
      <div className="prop-section-title">For the band</div>
      {b.from && (
        <div className="band-copied" role="note" data-copied>
          <span>
            Copied from {b.from}
            {b.key ? `: ${s.usual ? `${b.key} (usually ${s.usual})` : b.key}` : ''}
            {b.note ? `, note “${b.note}”` : ''}
          </span>
          <span className="row wrap" style={{ gap: 4 }}>
            {b.key && (
              <button
                type="button"
                className="small"
                disabled={disabled}
                onClick={() => set({ key: undefined, tempo: undefined, from: undefined })}
              >
                Use the song’s own key
              </button>
            )}
            {b.note && (
              <button
                type="button"
                className="small"
                disabled={disabled}
                onClick={() => set({ note: undefined, from: undefined })}
              >
                Without the note
              </button>
            )}
            <button
              type="button"
              className="small"
              disabled={disabled}
              onClick={() => set({ from: undefined })}
            >
              Keep it
            </button>
          </span>
        </div>
      )}
      <PropertyRow label="Key">
        <Select
          ariaLabel="Key for this service"
          value={b.key ?? ''}
          disabled={disabled}
          options={[
            { value: '', label: usual },
            ...variants.map((v) => ({ value: `v:${v.key}`, label: `${v.key} · ${v.name}` })),
            ...keyChoices(song.key).map((k) => ({ value: k, label: k })),
          ]}
          onChange={(v) => set({ key: v.replace(/^v:/, '') || undefined, from: undefined })}
        />
        {last?.key && last.key !== s.key && (
          <button
            type="button"
            className="small"
            disabled={disabled}
            title="Take the key it was played in"
            onClick={() => set({ key: last.key === song.key ? undefined : last.key })}
          >
            Last time in {last.key}
          </button>
        )}
      </PropertyRow>
      {s.key && easy && (
        <span className="muted small">
          A guitar reads {easy.reads} with capo {easy.capo}.
        </span>
      )}
      <PropertyRow label="Tempo">
        <NumberField
          value={b.tempo ?? song.tempo ?? 0}
          min={0}
          max={300}
          disabled={disabled}
          suffix="bpm"
          width={64}
          onChange={(n) => set({ tempo: n && n !== song.tempo ? n : undefined })}
        />
        {song.time && <span className="muted small">{song.time}</span>}
      </PropertyRow>
      <PropertyRow label="Led by">
        <TextField
          ariaLabel="Who leads the song"
          value={b.leader ?? ''}
          disabled={disabled}
          commitOnBlur
          maxLength={100}
          placeholder="Nobody named"
          onChange={(leader) => set({ leader: leader.trim() })}
        />
      </PropertyRow>
      <PropertyRow label="Order" align="start">
        <div className="col grow" style={{ gap: 4, minWidth: 0 }}>
          <input
            aria-label="Order for this service"
            value={text ?? orderText(s)}
            disabled={disabled}
            onFocus={() => setText(orderText(s))}
            onChange={(e) => setText(e.target.value)}
            onBlur={keep}
            onKeyDown={(e) => {
              if (e.key === 'Enter') keep();
              if (e.key === 'Escape') setText(undefined);
            }}
          />
          {typed?.unknown.length ? (
            <span className="small band-warn" role="alert">
              Not in this song: {typed.unknown.join(', ')}. It has{' '}
              {s.sections.map((x) => x.short || x.label).join(' ')}.
            </span>
          ) : (
            <span className="muted small">
              Slides and charts take it. C+2 is the chorus a whole step higher.
            </span>
          )}
          {!disabled &&
            (adding ? (
              <BandSectionForm
                has={s.sections}
                ok="Add for this service"
                onDone={(x) => {
                  setAdding(false);
                  if (!x) return;
                  const extra = [...(b.extra ?? []), x];
                  onChange(
                    withOrder(withBand(item, { extra }), [...s.steps.map((y) => y.section), x.id], b.rises),
                  );
                }}
              />
            ) : (
              <button
                type="button"
                className="small ghost"
                style={{ alignSelf: 'flex-start', whiteSpace: 'normal', textAlign: 'left', height: 'auto' }}
                onClick={() => setAdding(true)}
              >
                + A section only the band sees
              </button>
            ))}
        </div>
      </PropertyRow>
      <PropertyRow label="Note" align="start">
        <TextField
          multiline
          rows={2}
          value={b.note ?? ''}
          disabled={disabled}
          commitOnBlur
          placeholder="Soft pad under the prayer"
          onChange={(note) => set({ note: note.trim() })}
        />
      </PropertyRow>
      <PlanChart item={item} p={p} disabled={disabled} onChange={onChange} />
      {lacks.length > 0 && (
        <ul className="band-lacks small">
          {lacks.map((l) => (
            <li key={lackText(l)}>{lackText(l)}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A section without words: its name and its bars. */
export function BandSectionForm(p: {
  has: readonly { short: string }[];
  ok: string;
  onDone: (s?: { id: string; label: string; short: string; chart: SongLine[] }) => void;
}) {
  const [label, setLabel] = useState('');
  const [bars, setBars] = useState('');
  return (
    <form
      className="col"
      style={{ gap: 4 }}
      data-band-section-form
      onSubmit={(e) => {
        e.preventDefault();
        const l = label.trim();
        const chart = barLines(bars);
        if (l)
          p.onDone({
            id: newId(),
            label: l,
            short: freeShort(l, p.has),
            chart: chart.length ? chart : [barLine('|')],
          });
      }}
    >
      <input
        autoFocus
        aria-label="Name of the section"
        placeholder="Intro, Turnaround, Instrumental"
        value={label}
        onChange={(e) => setLabel(e.target.value)}
      />
      <textarea
        aria-label="Its bars"
        placeholder="G | D/F# | Em7 | C"
        rows={2}
        value={bars}
        onChange={(e) => setBars(e.target.value)}
      />
      <span className="muted small">
        A section with words of its own needs slides: add it in the song’s editor.
      </span>
      <span className="row" style={{ gap: 4 }}>
        <button type="submit" className="small primary">
          {p.ok}
        </button>
        <button type="button" className="small" onClick={() => p.onDone()}>
          Cancel
        </button>
      </span>
    </form>
  );
}

/** "G | D/F# | Em7 | C", a line for each line. */
export const barLines = (text: string) =>
  text
    .split('\n')
    .filter((l) => l.trim())
    .map((l) => barLine(l));

const SHORT: Record<string, string> = {
  intro: 'I',
  turnaround: 'TA',
  instrumental: 'INST',
  interlude: 'INT',
};
export function freeShort(label: string, has: readonly { short: string }[]): string {
  const base =
    SHORT[label.toLowerCase()] ??
    label
      .replace(/[^\p{L}\p{N}]/gu, '')
      .slice(0, 3)
      .toUpperCase();
  const taken = new Set(has.map((s) => s.short.toLowerCase()));
  let short = base || 'X';
  for (let n = 2; taken.has(short.toLowerCase()); n++) short = `${base}${n}`;
  return short;
}

/** The item with another order of its own; where the song goes up goes along. */
export function reordered(
  it: PlaylistItem,
  sections: string[] | null,
  p: Presentation | undefined,
): PlaylistItem {
  const next = withSections(it, sections);
  if (next.kind !== 'presentation' || it.kind !== 'presentation' || p?.kind !== 'song' || !it.band?.rises)
    return next;
  const ids = (x: typeof next) => planSong(x as SongItem, songOf(p)).steps.map((s) => s.section);
  return withBand(next as SongItem, { rises: movedRises(ids(it), ids(next), it.band.rises) });
}
