import { api } from '@ordo/client';
import {
  arrangementFor,
  type BandNote,
  type BandSkip,
  type BandWrong,
  dataOf,
  decksOf,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type BandTried,
  sameKey,
  songInKey,
  withSkip,
} from '@ordo/domain';
import { BAND_ROUTES, type BandLeft, type BandPlayedRow } from '@ordo/protocol';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { promptDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { asChange, openOf, skipKey, skipsOpen } from '../../lib/bandPlan.ts';
import { itemTitle } from '../../lib/playlistItems.ts';
import { putBand, refreshLeft } from '../../services/band.ts';
import { useBand } from '../../state/band.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { flushPlaylist, updatePlaylistDraft } from '../../state/playlistOutbox.ts';
import { errorText, toast } from '../../state/toasts.ts';
import './band.css';

const when = (at: number) =>
  new Date(at).toLocaleString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const tell = (l: BandLeft, b: { settled?: string[]; rehearsal?: boolean }) => {
  useBand.setState((s) => ({ left: s.left.map((x) => (x.id === l.id ? { ...x, ...b } : x)) }));
  return api(`${BAND_ROUTES.records}/${encodeURIComponent(l.id)}`, { method: 'PUT', json: b }).finally(
    refreshLeft,
  );
};

async function changeSong(id: string, fn: (p: Presentation) => Presentation): Promise<void> {
  const now = await api<Presentation>(`/presentations/${id}`);
  upsertLocal(
    'presentations',
    await api<Presentation>(`/presentations/${id}`, { method: 'PUT', json: fn(now) }),
  );
}
/** The order becomes the song's first arrangement: what every plan starts with (REH-3). */
export function withFirstOrder(p: Presentation, sections: readonly string[]): Presentation {
  const known = new Set(p.sections.map((s) => s.id));
  const [first = arrangementFor(p), ...rest] = p.arrangements;
  return {
    ...p,
    arrangements: [{ ...first, sectionIds: sections.filter((id) => known.has(id)) }, ...rest],
  };
}
/** What a rehearsal skipped of an item, in words: the item, and how many slides of which sections. */
export function skipText(
  s: BandSkip,
  it: PlaylistItem,
  deck: (id: string) => Presentation | undefined,
): string {
  const slides = (which: 'skipped' | 'shown', after: string) => {
    const ids = (s.slides ?? []).flatMap((x) => x[which]?.map((id) => ({ deck: x.deck, id })) ?? []);
    if (!ids.length) return '';
    const sections = ids.flatMap((x) => {
      const p = deck(decksOf(it).find((d) => d.id === x.deck)?.presentationId ?? '');
      return p?.kind === 'song'
        ? (p.sections.find((sec) => sec.slides.some((sl) => sl.id === x.id))?.label ?? [])
        : [];
    });
    const of = sections.length ? ` (${[...new Set(sections)].join(', ')})` : '';
    return `${ids.length} ${ids.length === 1 ? 'slide' : 'slides'} ${after}${of}`;
  };
  return [
    s.skipped === undefined ? '' : s.skipped ? 'skipped' : 'shown, planned as skipped',
    slides('skipped', 'skipped'),
    slides('shown', 'shown, planned as skipped'),
  ]
    .filter(Boolean)
    .join(' · ');
}

/**
 * What a practice or a service has left to decide (REH-3, AFTER-1): keys, orders and notes that were not the plan's, what a
 * rehearsal skipped, "wrong here", and notes for everyone. What is probably for good stands first. All of it can be left alone.
 */
export function AfterDialog({ plan, onClose }: { plan?: string; onClose: () => void }) {
  const all = useBand((s) => s.left);
  const docs = useBand((s) => s.docs);
  const presentations = useLibrary((s) => s.data.presentations);
  const byId = useMemo(() => new Map(presentations.map((p) => [p.id, p])), [presentations]);
  const playlists = useLibrary((s) => s.data.playlists);
  const media = useLibrary((s) => s.data.media);
  const [busy, setBusy] = useState(false);
  useEffect(() => void refreshLeft(), []);
  const left = all.filter((l) => !plan || l.plan === plan);
  const run = (what: Promise<unknown>, done?: string) => {
    setBusy(true);
    what
      .then(() => done && toast(done, 'ok'))
      .catch((e) => toast(errorText(e), 'error', 8000))
      .finally(() => setBusy(false));
  };
  const settle = (l: BandLeft, t: BandTried) => tell(l, { settled: [...l.settled, t.item] });
  const settleSkip = (l: BandLeft, s: BandSkip) => tell(l, { settled: [...l.settled, skipKey(s)] });
  const planOf = (l: BandLeft) => playlists.find((p) => p.id === l.plan);
  /** As a change in Playlists, so that what others change is kept. Not saved: the outbox says why, and it stays open. */
  const keepSkip = async (l: BandLeft, to: Playlist, s: BandSkip, title: string) => {
    updatePlaylistDraft(to, (p) => withSkip(p, s));
    if (!(await flushPlaylist(to.id))) return;
    await settleSkip(l, s);
    toast(`“${title}” is kept for ${l.name}.`, 'ok');
  };

  const songs = new Set(left.flatMap((l) => [...l.tried, ...l.played].map((t) => t.song)));
  const inThis = (song: string) => songs.has(song);
  const wrong = docs.flatMap((d) => {
    const w = d.gone ? undefined : (dataOf(d, 'wrong') as BandWrong | undefined);
    return w && inThis(w.song) ? [{ d, w }] : [];
  });
  const plans = new Set(left.map((l) => l.plan));
  const notes = docs.flatMap((d) => {
    const n = d.gone || d.who !== 'all' ? undefined : (dataOf(d, 'note') as BandNote | undefined);
    return n?.plan && plans.has(n.plan) ? [{ d, n }] : [];
  });
  const none =
    !wrong.length &&
    !notes.length &&
    !left.some((l) => openOf(l).length || skipsOpen(l, planOf(l)).length || l.played.length);

  const row = (key: string, title: string, what: string, buttons: ReactNode) => (
    <li key={key} data-left={title}>
      <span className="grow">
        <b>{title}</b>
        <span className="muted small"> {what}</span>
      </span>
      {buttons}
    </li>
  );
  const section = (id: string, song: string) => byId.get(song)?.sections.find((s) => s.id === id)?.label;

  return (
    <Dialog title="What was different" width={760} onClose={onClose}>
      {none && <p className="muted">Nothing is open.</p>}
      {wrong.length > 0 && (
        <section className="after">
          <h3>Marked as wrong</h3>
          <ul className="band-people">
            {wrong.map(({ d, w }) =>
              row(
                d.id,
                byId.get(w.song)?.title ?? 'A song',
                `${section(w.section, w.song) ?? ''}${w.chord ? `, ${w.chord}` : ''}: “${w.words}”${d.by ? `, by ${d.by}` : ''}`,
                <>
                  <a className="small" href={`#/edit/${w.song}`} onClick={onClose}>
                    Open the song
                  </a>
                  <button
                    type="button"
                    className="small"
                    disabled={busy}
                    onClick={() => run(putBand({ kind: 'wrong', id: d.id, data: d.data, gone: true }))}
                  >
                    It is right now
                  </button>
                </>,
              ),
            )}
          </ul>
        </section>
      )}
      {left.map((l) => {
        const open = openOf(l);
        const planned = planOf(l);
        const skips = skipsOpen(l, planned);
        if (!open.length && !skips.length && !l.played.length) return null;
        return (
          <section key={l.id} className="after" data-after={l.rehearsal ? 'practice' : 'service'}>
            <div className="row wrap">
              <h3 className="grow">
                {l.name}, {when(l.at)}
              </h3>
              {!l.id.startsWith('led:') && (
                <label className="small">
                  <input
                    type="checkbox"
                    checked={l.rehearsal}
                    disabled={busy}
                    onChange={(e) => run(tell(l, { rehearsal: e.target.checked }))}
                  />{' '}
                  This was a practice: it does not count as played
                </label>
              )}
            </div>
            <ul className="band-people">
              {open.map((t) => {
                const p = byId.get(t.song);
                const own = p?.meta.key;
                const forPlan = (
                  <button
                    type="button"
                    className="small primary"
                    disabled={busy}
                    onClick={() =>
                      run(
                        api(BAND_ROUTES.plan, {
                          method: 'POST',
                          json: {
                            plan: l.plan,
                            changes: [asChange(t.item, t, own)],
                          },
                        }).then(() => settle(l, t)),
                        `“${t.title}” is kept for ${l.name}.`,
                      )
                    }
                  >
                    Keep for {l.name}
                  </button>
                );
                return row(
                  t.item,
                  t.title,
                  [
                    t.key && `played in ${t.key.now ?? '?'}, planned in ${t.key.was ?? '?'}`,
                    t.order && `order ${t.order.now}, planned ${t.order.was}`,
                    t.note && `“${t.note}”`,
                  ]
                    .filter(Boolean)
                    .join(' · '),
                  <span className="row wrap after-buttons">
                    {l.rehearsal && forPlan}
                    {t.key?.now && p && !sameKey(t.key.now, own) && (
                      <>
                        <button
                          type="button"
                          className="small"
                          disabled={busy}
                          title="The song’s own key from now on, in every new plan"
                          onClick={() =>
                            run(
                              changeSong(t.song, (q) => songInKey(q, t.key!.now!)).then(() => settle(l, t)),
                              `“${t.title}” is in ${t.key!.now} from now on.`,
                            )
                          }
                        >
                          Always in {t.key.now}
                        </button>
                        <button
                          type="button"
                          className="small"
                          disabled={busy}
                          title="A key with a name, offered whenever the song is planned"
                          onClick={async () => {
                            const name = await promptDialog({
                              title: `${t.title} in ${t.key!.now}`,
                              label: 'For whom?',
                              initial: '',
                              ok: 'Keep',
                            });
                            if (!name?.trim()) return;
                            run(
                              changeSong(t.song, (q) => ({
                                ...q,
                                meta: {
                                  ...q.meta,
                                  variants: [
                                    ...(q.meta.variants ?? []),
                                    { name: name.trim(), key: t.key!.now! },
                                  ],
                                },
                              })).then(() => settle(l, t)),
                              `${t.key!.now} is kept for ${name.trim()}.`,
                            );
                          }}
                        >
                          {t.key.now} for somebody…
                        </button>
                      </>
                    )}
                    {t.order && p && (
                      <button
                        type="button"
                        className="small"
                        disabled={busy}
                        title="The song’s usual order from now on"
                        onClick={() =>
                          run(
                            changeSong(t.song, (q) => withFirstOrder(q, t.order!.sections)).then(() =>
                              settle(l, t),
                            ),
                            `“${t.title}” has this order from now on.`,
                          )
                        }
                      >
                        Always this order
                      </button>
                    )}
                    <button type="button" className="small" disabled={busy} onClick={() => run(settle(l, t))}>
                      Let go
                    </button>
                  </span>,
                );
              })}
              {skips.map((s) => {
                const it = planned!.items.find((x) => x.id === s.item)!;
                const deck = (id: string) => byId.get(id);
                const title = itemTitle(it, {
                  presentation: deck,
                  media: (id) => media.find((m) => m.id === id),
                });
                return row(
                  skipKey(s),
                  title,
                  skipText(s, it, deck),
                  <span className="row wrap after-buttons">
                    <button
                      type="button"
                      className="small primary"
                      disabled={busy}
                      onClick={() => run(keepSkip(l, planned!, s, title))}
                    >
                      Keep for {l.name}
                    </button>
                    <button
                      type="button"
                      className="small"
                      disabled={busy}
                      onClick={() => run(settleSkip(l, s))}
                    >
                      Let go
                    </button>
                  </span>,
                );
              })}
            </ul>
          </section>
        );
      })}
      {notes.length > 0 && (
        <section className="after">
          <h3>Notes for everyone</h3>
          <ul className="band-people">
            {notes.map(({ d, n }) =>
              row(
                d.id,
                byId.get(n.song)?.title ?? 'A song',
                `${section(n.section, n.song) ?? n.label ?? ''}: “${n.text}”`,
                <button
                  type="button"
                  className="small"
                  disabled={busy}
                  title="It ends with the plan otherwise"
                  onClick={() => {
                    const { plan: _p, ...data } = n;
                    run(putBand({ kind: 'note', id: d.id, data }), 'The note stays with the song.');
                  }}
                >
                  Keep for the song
                </button>,
              ),
            )}
          </ul>
        </section>
      )}
    </Dialog>
  );
}

const iso = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export type Counted = {
  song: string;
  title: string;
  author?: string;
  ccli?: string;
  times: number;
  streamed: number;
  rows: BandPlayedRow[];
};
/** One line for each song; those without a number first (AFTER-3). */
export function counted(rows: readonly BandPlayedRow[]): Counted[] {
  const by = new Map<string, Counted>();
  for (const r of rows) {
    const c = by.get(r.song) ?? {
      song: r.song,
      title: r.title,
      ...(r.author ? { author: r.author } : {}),
      ...(r.ccli ? { ccli: r.ccli } : {}),
      times: 0,
      streamed: 0,
      rows: [],
    };
    c.times++;
    if (r.streamed) c.streamed++;
    c.rows.push(r);
    by.set(r.song, c);
  }
  return [...by.values()].sort((a, b) => +!!a.ccli - +!!b.ccli || a.title.localeCompare(b.title));
}
const cell = (s: string | number) => {
  const t = String(s);
  // A title that begins like a formula is none.
  const safe = /^[=+\-@\t]/.test(t) ? `'${t}` : t;
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};
export const asCsv = (list: readonly Counted[]): string =>
  [
    ['Title', 'Author', 'CCLI number', 'Times', 'Streamed'],
    ...list.map((c) => [c.title, c.author ?? '', c.ccli ?? '', c.times, c.streamed]),
  ]
    .map((r) => r.map(cell).join(','))
    .join('\r\n');

/** The songs that were played between two dates, for the licence (AFTER-3). */
export function PlayedDialog({ onClose }: { onClose: () => void }) {
  const today = new Date();
  const [from, setFrom] = useState(iso(new Date(today.getFullYear(), today.getMonth() - 3, today.getDate())));
  const [to, setTo] = useState(iso(today));
  const [rows, setRows] = useState<BandPlayedRow[]>();
  const [failed, setFailed] = useState('');
  const [again, setAgain] = useState(0);
  const [open, setOpen] = useState<string>();
  const [adding, setAdding] = useState('');
  const songs = useLibrary((s) => s.data.presentations);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `again` asks anew
  useEffect(() => {
    let over = false;
    api<BandPlayedRow[]>(`${BAND_ROUTES.played}?from=${from}&to=${to}`).then(
      (r) => {
        if (over) return;
        setRows(r);
        setFailed('');
      },
      (e) => !over && setFailed(errorText(e)),
    );
    return () => {
      over = true;
    };
  }, [from, to, again]);
  const list = counted(rows ?? []);
  const send = (json: object) =>
    api(BAND_ROUTES.played, { method: 'POST', json }).then(
      () => setAgain((n) => n + 1),
      (e) => setFailed(errorText(e)),
    );
  const first = rows?.length ? Math.min(...rows.map((r) => r.at)) : undefined;
  return (
    <Dialog
      title="Songs played"
      width={820}
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">
            Practices are left out. What was on the screens counts, not the plan.
            {first ? ` The first here is of ${when(first)}.` : ''}
          </span>
          <button
            type="button"
            disabled={!list.length}
            onClick={() => {
              const a = document.createElement('a');
              a.href = URL.createObjectURL(new Blob([`\ufeff${asCsv(list)}`], { type: 'text/csv' }));
              a.download = `songs ${from} to ${to}.csv`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(a.href), 1000);
            }}
          >
            Save as a table
          </button>
        </>
      }
    >
      <div className="row wrap" style={{ gap: 8 }}>
        <label>
          From{' '}
          <input
            type="date"
            value={from}
            max={to}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
          />
        </label>
        <label>
          To{' '}
          <input
            type="date"
            value={to}
            min={from}
            onChange={(e) => e.target.value && setTo(e.target.value)}
          />
        </label>
        <span className="spacer" />
        <select
          aria-label="Add a song that was played"
          value={adding}
          onChange={(e) => {
            const song = e.target.value;
            setAdding('');
            if (song) void send({ song, at: Date.parse(`${to}T12:00:00`) });
          }}
        >
          <option value="">Add a song that was played…</option>
          {songs
            .filter((p) => p.kind === 'song' && !p.archived)
            .map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
        </select>
      </div>
      {failed && <p className="error">{failed}</p>}
      {rows && !list.length && <p className="muted">No songs were played in this time.</p>}
      {list.length > 0 && (
        <table className="played" data-played>
          <thead>
            <tr>
              <th>Title</th>
              <th>Author</th>
              <th>CCLI number</th>
              <th>Times</th>
              <th>Streamed</th>
            </tr>
          </thead>
          <tbody>
            {list.flatMap((c) => [
              <tr key={c.song} data-song={c.title}>
                <td>
                  <button
                    type="button"
                    className="ghost small"
                    aria-expanded={open === c.song}
                    onClick={() => setOpen((o) => (o === c.song ? undefined : c.song))}
                  >
                    {c.title}
                  </button>
                </td>
                <td>{c.author}</td>
                <td>{c.ccli ?? <NumberOf song={c.song} onDone={() => setAgain((n) => n + 1)} />}</td>
                <td>{c.times}</td>
                <td>{c.streamed || ''}</td>
              </tr>,
              ...(open === c.song
                ? c.rows.map((r) => (
                    <tr key={`${r.service} ${r.item}`} className="muted">
                      <td colSpan={4}>
                        {when(r.at)}
                        {r.key ? `, in ${r.key}` : ''}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="small"
                          onClick={() => void send({ service: r.service, item: r.item, gone: true })}
                        >
                          Take out
                        </button>
                      </td>
                    </tr>
                  ))
                : []),
            ])}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}

/** A number that is added here is the song's, and so of every earlier service too. */
function NumberOf({ song, onDone }: { song: string; onDone: () => void }) {
  const [n, setN] = useState('');
  const save = () => {
    const ccli = n.trim();
    if (!/^\d{1,12}$/.test(ccli)) return;
    changeSong(song, (p) => ({ ...p, meta: { ...p.meta, ccli } })).then(onDone, (e) =>
      toast(errorText(e), 'error', 8000),
    );
  };
  return (
    <input
      aria-label="CCLI number"
      placeholder="No number"
      className="no-number"
      inputMode="numeric"
      value={n}
      onChange={(e) => setN(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && save()}
    />
  );
}
