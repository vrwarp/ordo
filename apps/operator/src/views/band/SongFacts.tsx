import {
  hasSongChart,
  type LastPlayed,
  orderText,
  planSong,
  type Presentation,
  sameKey,
  songOf,
} from '@ordo/domain';
import { type ReactNode, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Select } from '../../components/fields.tsx';
import { SongChart } from '../../components/SongChart.tsx';
import { bandUsed } from '../../lib/bandPlan.ts';
import { useBand } from '../../state/band.ts';
import { useLibrary } from '../../state/library.ts';
import { keyChoices } from './SongForBand.tsx';
import './band.css';

/** "Played last Sunday", "Last played March 3" (PLAN-4, W1.b). */
export function playedText(at: number, now = Date.now()): string {
  const d = new Date(at);
  const days = Math.round(
    (new Date(now).setHours(12, 0, 0, 0) - new Date(at).setHours(12, 0, 0, 0)) / 86_400_000,
  );
  if (days <= 0) return 'Played today';
  if (days < 8) return `Played last ${d.toLocaleDateString([], { weekday: 'long' })}`;
  const far = days > 300;
  return `Last played ${d.toLocaleDateString([], { month: 'long', day: 'numeric', ...(far ? { year: 'numeric' as const } : {}) })}`;
}

/** Key, tempo, time, when it was last played, and whether there is a chart: what one chooses a song by. */
export function songFacts(p: Presentation, last: LastPlayed | undefined, now = Date.now()): string[] {
  const m = p.meta;
  return [
    m.key ?? '',
    m.tempo ? String(Math.round(m.tempo)) : '',
    m.time ?? '',
    last ? playedText(last.last, now) + (last.key && !sameKey(last.key, m.key) ? ` in ${last.key}` : '') : '',
    !hasSongChart(p) && !m.pdfs?.length ? 'No chart' : '',
  ].filter(Boolean);
}

export const PACES = {
  slow: { label: 'Slow, to 76', in: (t: number) => t <= 76 },
  middle: { label: 'Medium, 77 to 112', in: (t: number) => t > 76 && t <= 112 },
  fast: { label: 'Fast, from 113', in: (t: number) => t > 112 },
} as const;
export type Narrow = { key?: string; pace?: keyof typeof PACES };
export const narrowed = (n: Narrow, p: Presentation): boolean =>
  (!n.key && !n.pace) ||
  (p.kind === 'song' &&
    (!n.key || sameKey(p.meta.key, n.key)) &&
    (!n.pace || (!!p.meta.tempo && PACES[n.pace].in(p.meta.tempo))));

export function NarrowSongs({ value, onChange }: { value: Narrow; onChange: (n: Narrow) => void }) {
  return (
    <div className="row" style={{ gap: 6 }} data-narrow>
      <Select
        ariaLabel="Only songs in this key"
        value={value.key ?? ''}
        options={[
          { value: '', label: 'Any key' },
          ...[...keyChoices('C'), ...keyChoices('Am')].map((k) => ({ value: k, label: k })),
        ]}
        onChange={(key) => onChange({ ...value, key: key || undefined })}
      />
      <Select
        ariaLabel="Only songs of this tempo"
        value={value.pace ?? ''}
        options={[
          { value: '', label: 'Any tempo' },
          ...Object.entries(PACES).map(([k, v]) => ({ value: k, label: v.label })),
        ]}
        onChange={(pace) => onChange({ ...value, pace: (pace || undefined) as Narrow['pace'] })}
      />
    </div>
  );
}

const plainTitle = (t: string) =>
  t
    .toLowerCase()
    .replace(/\s*[([].*?[)\]]\s*/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
/** Whether two songs are versions of one: the same CCLI number, or the same title but for what stands in brackets. */
export const versionOf = (p: Presentation): string[] => [
  ...(p.meta.ccli?.trim() ? [`c:${p.meta.ccli.trim()}`] : []),
  ...(plainTitle(p.title) ? [`t:${plainTitle(p.title)}`] : []),
];
/** The list with the versions of one song together, at the place of the first of them (PLAN-8). */
export function withVersions<T>(
  list: readonly T[],
  song: (x: T) => Presentation | undefined,
): { x: T; of?: string }[] {
  const group = new Map<string, number>();
  const groups: { ids: Set<string>; xs: T[] }[] = [];
  const out: ({ g: number } | { x: T })[] = [];
  for (const x of list) {
    const p = song(x);
    const names = p?.kind === 'song' ? versionOf(p) : [];
    if (!names.length) {
      out.push({ x });
      continue;
    }
    const at = names.map((n) => group.get(n)).find((n) => n !== undefined) ?? groups.length;
    if (at === groups.length) {
      groups.push({ ids: new Set(), xs: [] });
      out.push({ g: at });
    }
    groups[at]!.xs.push(x);
    for (const n of names) group.set(n, group.get(n) ?? at);
  }
  return out.flatMap((o) =>
    'x' in o
      ? [o]
      : groups[o.g]!.xs.map((x) => (groups[o.g]!.xs.length > 1 ? { x, of: String(o.g) } : { x })),
  );
}

/** Two versions of a song beside each other. */
export function CompareSongs({
  songs,
  played,
  onAdd,
  onClose,
}: {
  songs: readonly Presentation[];
  played: Readonly<Record<string, LastPlayed>>;
  onAdd: (p: Presentation) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<[string, string]>([songs[0]!.id, songs[1]!.id]);
  return (
    <Dialog title={`${songs.length} versions of “${songs[0]!.title}”`} onClose={onClose} width={980}>
      <div className="band-compare" data-compare>
        {shown.map((id, i) => {
          const p = songs.find((s) => s.id === id)!;
          const byId = new Map(p.sections.map((s) => [s.id, s]));
          const s = planSong({ id: p.id, kind: 'presentation', presentationId: p.id }, songOf(p));
          return (
            // biome-ignore lint/suspicious/noArrayIndexKey: the left one and the right one
            <section key={i} aria-label={p.title}>
              {songs.length > 2 ? (
                <Select
                  ariaLabel={i ? 'On the right' : 'On the left'}
                  value={id}
                  options={songs.map((x) => ({
                    value: x.id,
                    label: `${x.title}${x.meta.author ? ` · ${x.meta.author}` : ''}`,
                  }))}
                  onChange={(v) => setShown((w) => (i ? [w[0], v] : [v, w[1]]))}
                />
              ) : (
                <h3>{p.title}</h3>
              )}
              <p className="muted small">
                {[p.meta.author, ...songFacts(p, played[p.id])].filter(Boolean).join(' · ')}
              </p>
              <p className="muted small">{orderText(s)}</p>
              <button type="button" className="small primary" onClick={() => onAdd(p)}>
                Add this one
              </button>
              <SongChart
                p={p}
                steps={p.sections
                  .filter((x) => s.sections.some((y) => y.id === x.id))
                  .map((x) => ({ key: x.id, section: byId.get(x.id)! }))}
              />
            </section>
          );
        })}
      </div>
    </Dialog>
  );
}

/**
 * What a list to choose songs from shows beside each (PLAN-4, PLAN-8), for "Add to playlist" and for Live's "Add": key and
 * tempo to narrow by, each song's facts, and its versions together. Nothing of it while no song has a chart.
 */
export function useSongChoice<T extends { id: string }>(
  found: readonly T[],
  pres: ReadonlyMap<string, Presentation>,
  onAdd: (p: Presentation) => void,
) {
  const band = useLibrary((s) => bandUsed(s.data.presentations));
  const played = useBand((s) => s.played);
  const [narrow, setNarrow] = useState<Narrow>({});
  const [comparing, setComparing] = useState<Presentation[]>();
  const { results, of } = useMemo(() => {
    if (!band) return { results: [...found], of: new Map<string, string>() };
    const songs = found.filter((d) => {
      const p = pres.get(d.id);
      return p ? narrowed(narrow, p) : !narrow.key && !narrow.pace;
    });
    const list = withVersions(songs, (d) => pres.get(d.id));
    return {
      results: list.map((l) => l.x),
      of: new Map(list.flatMap((l) => (l.of ? [[l.x.id, l.of] as const] : []))),
    };
  }, [found, band, narrow, pres]);
  const factsOf = (id: string): string[] => {
    const p = pres.get(id);
    return band && p?.kind === 'song' ? songFacts(p, played[id]) : [];
  };
  const versions = (id: string): Presentation[] => {
    const g = of.get(id);
    const all = g ? results.filter((d) => of.get(d.id) === g) : [];
    return all[0]?.id === id ? all.map((d) => pres.get(d.id)!) : [];
  };
  return {
    results,
    /** Its row is one line taller. */
    tall: (id: string): boolean => factsOf(id).length > 0,
    /** Another version of the one above it. */
    under: (id: string): boolean => of.has(id) && !versions(id).length,
    narrow: band ? <NarrowSongs value={narrow} onChange={setNarrow} /> : null,
    facts: (id: string): ReactNode => {
      const f = factsOf(id);
      return f.length ? (
        <span className="muted ellipsis song-facts" data-song-facts>
          {f.join(' · ')}
        </span>
      ) : null;
    },
    versions: (id: string): ReactNode => {
      const all = versions(id);
      return all.length ? (
        <button
          type="button"
          className="ghost small"
          onDoubleClick={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setComparing(all);
          }}
        >
          {all.length} versions
        </button>
      ) : null;
    },
    open: !!comparing,
    dialog: comparing ? (
      <CompareSongs
        songs={comparing}
        played={played}
        onAdd={(p) => {
          setComparing(undefined);
          onAdd(p);
        }}
        onClose={() => setComparing(undefined)}
      />
    ) : null,
  };
}
