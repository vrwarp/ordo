import {
  type BandPlan,
  changesSince,
  changeText,
  hasChords,
  type PlannedSong,
  orderText,
  sameKey,
  type SetChange,
} from '@ordo/domain';
import { useEffect, useMemo, useState } from 'react';
import type { Open } from './Chart.tsx';
import { leaders } from './follow.ts';
import type { Go } from './App.tsx';
import { band, today, useBand } from './store.ts';
import { dayText, Say, when } from './ui.tsx';

const MONTH = 30 * 86_400_000;

/** What is new in a set since this person looked last (NEWS-3); what they look at now counts as seen when they go on. */
export function useNews(p: BandPlan | undefined): { changes: SetChange[]; fresh: ReadonlySet<string> } {
  const b = useBand();
  const version = b.version();
  // biome-ignore lint/correctness/useExhaustiveDependencies: what `told` reads is behind the version
  const now = useMemo(() => (p ? b.told(p) : []), [b, p, version]);
  const seen = p && b.doc('seen', p.id);
  const changes = useMemo(() => (seen ? changesSince(seen.songs, now) : []), [seen, now]);
  const opened = new Set(seen?.opened);
  useEffect(() => {
    // The first look at a set: from here on there is something to compare with.
    if (p && now.length && !seen) band.write('seen', p.id, { at: Date.now(), songs: now });
  }, [p, now, seen]);
  return { changes, fresh: new Set(changes.map((c) => c.item).filter((i) => !opened.has(i))) };
}
/** A song was opened: it is no longer marked, and once all of them were, the set as it is counts as seen. */
export function openedSong(p: BandPlan, item: string): void {
  const seen = band.doc('seen', p.id);
  if (!seen) return;
  const now = band.told(p);
  const changes = changesSince(seen.songs, now);
  if (!changes.some((c) => c.item === item)) return;
  const opened = [...new Set([...(seen.opened ?? []), item])];
  const left = changes.some((c) => c.k !== 'gone' && !opened.includes(c.item));
  band.write('seen', p.id, left ? { ...seen, opened } : { at: Date.now(), songs: now });
}

export function SetPage(p: {
  plan: BandPlan;
  onOpen: (o: Open) => void;
  go: Go;
  onSignIn: () => void;
  deleted?: boolean;
}) {
  const b = useBand();
  const { plan } = p;
  const songs = b.songsOf(plan);
  const { changes, fresh } = useNews(plan);
  const { service, lead } = leaders(b, plan.id);
  const pos = service?.pos ?? lead?.pos;
  const guest = !!b.me?.guest;
  const past = !!plan.serviceDate && plan.serviceDate < today();
  const [first, setFirst] = useState(false);
  const lacks = b.lacks(plan);
  const needs = b.needs(plan).length;
  const state = service
    ? service.rehearsal
      ? { t: 'Rehearsal', c: 'ok' }
      : { t: 'On now', c: 'ok' }
    : lacks
      ? {
          t: needs ? `${needs - Math.min(lacks, needs)} of ${needs} pages here` : `${lacks} missing`,
          c: 'bad',
        }
      : plan.band?.ready
        ? { t: 'Ready', c: 'ok' }
        : { t: plan.band?.wasReady ? 'Being changed' : 'Being planned', c: '' };
  const mark = (s: PlannedSong) => {
    const song = b.songs.get(s.song)!;
    const out: [string, string][] = [];
    if (pos?.item === s.item) out.push(['On now', 'hi']);
    if (s.skipped) out.push(['Left out', 'bad']);
    const c = changes.filter((x) => x.item === s.item);
    if (fresh.has(s.item)) out.push([c.some((x) => x.k === 'new') ? 'New' : 'Changed', 'hi']);
    if (!hasChords(song))
      out.push([
        song.pdfs?.length
          ? song.pdfs.some((x) => sameKey(x.key, s.key))
            ? 'PDF'
            : `PDF in ${song.pdfs[0]!.key ?? '?'}`
          : 'Words only',
        song.pdfs?.length ? '' : 'bad',
      ]);
    if (song.held) out.push(['PDF not for guests', '']);
    const last = b.played[s.song];
    if (!guest && !last) out.push(['New to us', '']);
    else if (last && Date.now() - last.last > 4 * MONTH)
      out.push([`Not played since ${new Date(last.last).toLocaleDateString([], { month: 'long' })}`, '']);
    return out;
  };
  const rank = (s: PlannedSong) => (fresh.has(s.item) ? 0 : 2) + (b.played[s.song] ? 1 : 0);
  const shown = first ? [...songs].sort((a, z) => rank(a) - rank(z)) : songs;
  const gone = changes.filter((c) => c.k === 'gone' && !new Set(b.doc('seen', plan.id)?.opened).has(c.item));
  const byItem = new Map(songs.map((s) => [s.item, s]));
  const items = first ? shown.map((s) => ({ id: s.item, kind: 'presentation' as const })) : b.itemsOf(plan);
  return (
    <div className="page set" data-set={plan.name}>
      <header>
        <div className="tt">
          <div className="tt-row">
            <h1>{plan.name}</h1>
            <span className={`chip ${state.c}`} data-state={state.t}>
              {state.t}
            </span>
          </div>
          <small>
            {[
              dayText(plan.serviceDate),
              plan.serviceTime,
              past && 'This one is over',
              guest && 'You are a guest here',
              b.net !== 'ok' && b.at && `Copy from ${when(b.at)}`,
            ]
              .filter(Boolean)
              .join(' · ')}
          </small>
        </div>
        <button type="button" className="ans" onClick={() => p.go('ready')} data-ready={lacks ? 'no' : 'yes'}>
          Am I ready?
        </button>
        {!guest && (
          <button
            type="button"
            className="bt"
            onClick={() => (b.leading() ? b.stopLeading() : b.lead(plan.id))}
          >
            {b.leading() ? 'Stop leading' : 'Lead the band'}
          </button>
        )}
        <button type="button" className="bt" onClick={() => p.go('more')}>
          More
        </button>
      </header>
      {b.net !== 'ok' && b.net !== 'start' && (
        <div className="net" role="status">
          {NET[b.net]}
          {(b.net === 'offline' || b.net === 'nohub') &&
            b.at &&
            ` It is of ${when(b.at)}: there may be changes, and they come by themselves.`}
          {b.outbox.length + b.later.length > 0 &&
            ` ${b.outbox.length + b.later.length} of your changes are not sent yet.`}
          {b.net === 'signin' && (
            <button type="button" className="bt go" onClick={p.onSignIn}>
              Sign in
            </button>
          )}
        </div>
      )}
      {changes.length > 0 && !service && (
        <details className="news" open>
          <summary>New since you looked: {changes.length}</summary>
          <ul>
            {changes.map((c, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: one song can have several changes
              <li key={i}>{changeText(c)}</li>
            ))}
          </ul>
          <button
            type="button"
            className="bt"
            onClick={() => band.write('seen', plan.id, { at: Date.now(), songs: b.told(plan) })}
          >
            I have seen it
          </button>
        </details>
      )}
      <ul className="songs">
        {items.map((it) => {
          const s = byItem.get(it.id);
          if (!s)
            return it.kind === 'other' && !first ? (
              <li key={it.id} className={`other${pos?.item === it.id ? ' hi' : ''}`}>
                {(it as { title: string }).title || 'Something without a song'}
              </li>
            ) : it.kind === 'presentation' ? (
              <li key={it.id} className="bad">
                Not on this iPad: a song that was never fetched. Open ordo where there is a network, a phone’s
                hotspot is enough
              </li>
            ) : null;
          const capo = b.doc('mine', s.song)?.capo;
          const every = b
            .list('note')
            .filter(
              ({ doc, data: n }) => doc.who === 'all' && n.song === s.song && (!n.plan || n.plan === plan.id),
            );
          return (
            <li key={it.id} className={pos?.item === s.item ? 'hi' : s.skipped ? 'out' : ''}>
              <button
                type="button"
                onClick={() => {
                  openedSong(plan, s.item);
                  p.onOpen({ plan: plan.id, item: s.item });
                }}
              >
                <span className="k">
                  {s.key ?? '–'}
                  {capo ? <small>capo {capo}</small> : s.usual ? <small>usually {s.usual}</small> : null}
                </span>
                <span className="w">
                  <strong>{s.title}</strong>
                  <small>
                    {[s.tempo, s.time, s.leader && `${s.leader} leads`, orderText(s)]
                      .filter(Boolean)
                      .join(' · ')}
                  </small>
                  {(s.note || every.length > 0) && (
                    <small className="n">
                      {[s.note, ...every.map(({ data }) => `${data.label ?? ''}: ${data.text}`)]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  )}
                </span>
                <span className="m">
                  {mark(s).map(([t, c]) => (
                    <em key={t} className={`chip ${c}`}>
                      {t}
                    </em>
                  ))}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {gone.length > 0 && (
        <p className="sub">
          Taken out:{' '}
          {gone.map((c) => {
            const was = b.doc('seen', plan.id)?.songs.find((x) => x.item === c.item);
            const song = [...b.songs.values()].find((x) => x.title === was?.title);
            return song ? (
              <button type="button" className="bt" key={c.item} onClick={() => p.onOpen({ song: song.id })}>
                {c.title}
              </button>
            ) : (
              <span key={c.item}>{c.title} </span>
            );
          })}
        </p>
      )}
      <footer className="row">
        <button type="button" className="bt" aria-pressed={first} onClick={() => setFirst(!first)}>
          What is new to me first
        </button>
        {!guest && (
          <button type="button" className="bt" onClick={() => p.go('find')}>
            Find any song
          </button>
        )}
        <button type="button" className="bt" onClick={() => p.go('sets')}>
          Other sets
        </button>
      </footer>
      {b.askRoom().length > 0 && <WhichRoom />}
      {service && !b.askRoom().length && (
        <Say
          id="booth"
          tone="ok"
          acts={[
            [
              'Follow the booth',
              () => p.onOpen({ plan: plan.id, item: service.pos?.item ?? songs[0]?.item ?? '' }),
            ],
          ]}
        >
          {service.rehearsal ? 'The booth rehearses this set.' : 'The booth runs this set now.'}
        </Say>
      )}
      {lead && !b.leading() && !service && (
        <Say
          id="lead"
          tone="ok"
          acts={[
            [
              `Go to ${lead.by}`,
              () => p.onOpen({ plan: plan.id, item: lead.pos?.item ?? songs[0]?.item ?? '' }),
            ],
          ]}
        >
          {lead.by} is leading.
        </Say>
      )}
      {b.notice && !service && (!lead || b.leading()) && (
        <Say
          id="notice"
          tone={b.notice.tone ?? 'ok'}
          acts={[
            ...(b.notice.undo
              ? ([
                  [
                    b.notice.undo.label,
                    () => {
                      const u = b.notice?.undo;
                      b.quiet();
                      u?.run();
                    },
                  ],
                ] as const)
              : []),
            ['OK', () => b.quiet()],
          ]}
        >
          {b.notice.text}
        </Say>
      )}
    </div>
  );
}
/** Two services run: which one is ours? One touch, for the day (W31.b). */
export function WhichRoom() {
  const b = useBand();
  const run = b.askRoom();
  return (
    <Say id="rooms" tone="loud" acts={run.map((r) => [r.name, () => b.goToRoom(r.id)] as const)}>
      {run.length > 1 ? 'Two services run now. ' : 'A service runs in another room. '}
      {run.map((r) => `${r.name}: ${r.runs!.name}`).join('. ')}. Which one do you play in?
    </Say>
  );
}
export const NET = {
  offline: 'This iPad has no network. What is here opens all the same.',
  nohub: 'There is a network, but ordo does not answer on it. What is here opens all the same.',
  signin: 'Your sign-in has ended. What is here opens all the same.',
  denied: 'You have no access to the band’s sets.',
  gone: 'Your access has ended.',
} as const;
