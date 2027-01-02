/** The pages beside the set and the chart. */
import { ApiFailure, api } from '@ordo/client';
import { installApp, installWay, onInstallChange } from '@ordo/client/install.ts';
import {
  BAND_NAME,
  type BandPlan,
  type BandTried,
  hasChords,
  INSTRUMENTS,
  type Instrument,
  keyBy,
  orderText,
  parseKey,
  type PlannedSong,
  sameKey,
  startsWith,
} from '@ordo/domain';
import { BAND_ROUTES, type BandCodeMade, type BandDevice, type BandLeft } from '@ordo/protocol';
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { Go } from './App.tsx';
import { labelOf, notesAt, type Open, turnOf } from './Chart.tsx';
import { keysOfSteps, startsOf } from './keys.ts';
import { keyOf, Lines } from './Lines.tsx';
import { type Notes, notesNow, notesOff, notesOn } from './notify.ts';
import { Qr, Scan } from './qr.tsx';
import { NET } from './SetPage.tsx';
import { Instruments, LinkByCode, MyChart, NAMES } from './sheets.tsx';
import { band, today, useBand } from './store.ts';
import { dayText, Pick, when } from './ui.tsx';
import { fromHome, iosVersion, isIpad, newVersion, takeNewVersion } from './update.ts';
import { stayOn, wakeRefused, wakeSubscribe } from './wake.ts';

const DAY = 86_400_000;

function Page(p: { title: string; sub?: string; onBack: () => void; children: ReactNode; top?: ReactNode }) {
  return (
    <div className="page">
      <header>
        <button type="button" className="bt" onClick={p.onBack}>
          ‹ Back
        </button>
        <div className="tt">
          <h1>{p.title}</h1>
          {p.sub && <small>{p.sub}</small>}
        </div>
        {p.top}
      </header>
      <div className="list">{p.children}</div>
    </div>
  );
}
const failText = (e: unknown) =>
  e instanceof ApiFailure ? e.message : 'No connection. Try again when ordo is in reach.';

/** What the hub has to say, asked once the page opens; `again` asks anew. */
function useAsk<T>(path: string): { got?: T; error?: string; again: () => void } {
  const [got, setGot] = useState<T>();
  const [error, setError] = useState<string>();
  const [n, setN] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `n` asks again
  useEffect(() => {
    let over = false;
    api<T>(path).then(
      (x) => {
        if (over) return;
        setGot(x);
        setError(undefined);
      },
      (e) => !over && setError(failText(e)),
    );
    return () => {
      over = true;
    };
  }, [path, n]);
  return { got, error, again: () => setN((x) => x + 1) };
}

/** Somebody who is not signed in here: the band signs in as for Booth, a guest has a code. */
export function Welcome() {
  const b = useBand();
  const [scan, setScan] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const open = (c: string) => openCode(c).catch((e) => setError(failText(e)));
  return (
    <div className="page mid">
      <h1>{BAND_NAME}</h1>
      {b.net === 'gone' ? (
        <p>
          Your access has ended, and the copy on this iPad is gone. {b.why} Ask whoever looks after ordo in
          your church.
        </p>
      ) : b.net === 'denied' ? (
        <p>You are signed in, but not for the band. {b.why} Ask whoever looks after ordo in your church.</p>
      ) : b.net === 'signin' ? (
        <p>The songs, the keys and the order of Sunday, on your iPad. Sign in once, and it stays.</p>
      ) : (
        <p>{b.net === 'start' ? 'One moment …' : NET[b.net === 'ok' ? 'nohub' : b.net]}</p>
      )}
      {b.lost && (
        <p>
          The iPad has deleted the copy of {when(b.lost)}. It is fetched again as soon as you are signed in.
        </p>
      )}
      <div className="row">
        <a className="bt go" href="../?then=band">
          Sign in
        </a>
        <button type="button" className="bt" onClick={() => setScan(true)}>
          I have a code
        </button>
      </div>
      {scan && (
        <>
          <form
            className="row"
            onSubmit={(e) => {
              e.preventDefault();
              void open(code);
            }}
          >
            <input
              aria-label="The code"
              placeholder="ABCD-EFGHJ-KLMNP"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button type="submit" className="bt go">
              Open
            </button>
          </form>
          <Scan onText={(t) => void open(/code=([^&]+)/.exec(t)?.[1] ?? t)} />
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
/** This iPad is somebody else's, for today: it can be given back (SPARE-1). */
const LENT = 'ordo.band.lent';
export async function openCode(code: string): Promise<void> {
  const { kind } = await api<{ kind: string }>(BAND_ROUTES.open, {
    method: 'POST',
    json: { code: decodeURIComponent(code) },
  });
  // Whoever was here before has nothing to do with this person.
  await band.leave();
  if (kind === 'spare') localStorage.setItem(LENT, '1');
  band.net = 'start';
  await band.sync();
  history.replaceState(null, '', location.pathname);
}

const ASKED = 'ordo.band.asked';
/** Who has not said what they play; on an iPad of the church, each time it is opened (W7.g). */
export const toAsk = (): boolean =>
  !!band.me && (band.me.shared ? !sessionStorage.getItem(ASKED) : !band.mine().instrument);
export function First() {
  return (
    <div className="page mid">
      <h2>{band.me?.shared ? 'An iPad of the church' : `Hello ${band.me?.name}`}</h2>
      <Instruments
        value={undefined}
        onPick={(i) => {
          sessionStorage.setItem(ASKED, '1');
          band.write('me', 'me', { ...startsWith[i] });
        }}
      />
    </div>
  );
}

/** Installs Band, or shows how with pictures for this browser (design/51); nothing where it is installed or cannot be. */
function Install({ row }: { row?: boolean }) {
  const way = useSyncExternalStore(onInstallChange, installWay, () => undefined);
  const [failed, setFailed] = useState(false);
  if (!way) return null;
  const why = isIpad()
    ? 'Only from the Home Screen does your copy of the set stay on this device.'
    : `${BAND_NAME} gets an icon of its own, and your copy of the set stays on this device.`;
  const act = failed ? (
    <small>That did not work. Look for “Install” or “Add to Home Screen” in the menu of the browser.</small>
  ) : (
    <button
      type="button"
      className="bt"
      data-install-app
      onClick={() => void installApp(why).catch(() => setFailed(true))}
    >
      {way === 'prompt' ? 'Install' : 'Show me how'}
    </button>
  );
  if (!row) return act;
  return (
    <li>
      <div>
        <strong>Install {BAND_NAME}</strong>
        <small>{why}</small>
      </div>
      {act}
    </li>
  );
}

/** Why, and how, it goes to the Home Screen (SET-1, SET-9). */
export function HomeHint() {
  if (fromHome() || !isIpad()) return null;
  return (
    <details className="news">
      <summary>This copy can be deleted by the iPad. Keep {BAND_NAME} on the Home Screen</summary>
      <ol>
        <li>Touch the Share button of Safari: the square with the arrow.</li>
        <li>
          Choose “Add to Home Screen”.
          {(iosVersion() ?? 18) >= 26 ? ' It is under “More” when you do not see it.' : ''}
        </li>
        <li>Open {BAND_NAME} from there. You are signed in already, and the set is fetched by itself.</li>
      </ol>
      <Install />
    </details>
  );
}

export function Ready(p: { plan: BandPlan | undefined; onBack: () => void; onSignIn: () => void }) {
  const b = useBand();
  const [pedal, setPedal] = useState('');
  const [wrong, setWrong] = useState('');
  const [tried, setTried] = useState(false);
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());
  const refused = useSyncExternalStore(wakeSubscribe, wakeRefused);
  useEffect(() => {
    void stayOn(true);
    const down = (e: KeyboardEvent) => {
      const by = turnOf(e);
      if (by === undefined) return;
      if (by) e.preventDefault();
      // Held down: its first press has been told, or was for the page before.
      if (e.repeat) return;
      // The last press counts: each switch of a pedal sends its own key.
      setPedal(by ? (e.key === ' ' ? 'Space' : e.key) : '');
      setWrong(by ? '' : e.key);
    };
    addEventListener('keydown', down);
    return () => {
      removeEventListener('keydown', down);
      void stayOn(false);
    };
  }, []);
  const lacks = p.plan ? b.lacks(p.plan) : 0;
  const n = p.plan ? b.songsOf(p.plan).length : 0;
  const old = !b.at || Date.now() - b.at > 15 * 60_000;
  const until = b.me?.until;
  // Without the hub it is the clock that says so; a guest's code may outlast its hour.
  const ended = b.net === 'signin' || (b.net !== 'ok' && !b.me?.guest && !!until && until < Date.now());
  // A PIN never lasts a week, and goes on with use: it is no reason to be unready.
  const soon = !ended && !b.me?.pin && !!until && until - Date.now() < 7 * DAY;
  const links = b.talk?.linked() ?? 0;
  const ios = iosVersion();
  const noPedal = !!b.mine().pedal?.none;
  const rows: { t: string; d: string; ok: boolean | 'ask'; act?: ReactNode }[] = [
    {
      t: 'Charts and PDFs',
      d: !p.plan
        ? 'There is no set to come'
        : lacks
          ? `${lacks} are missing. They come as soon as ordo is in reach`
          : `${n} songs are on this iPad`,
      ok: !!p.plan && !lacks,
      act: lacks ? (
        <button type="button" className="bt go" onClick={() => void b.sync()}>
          Fetch them
        </button>
      ) : undefined,
    },
    {
      t: 'Newest version',
      d: b.at
        ? old
          ? `From ${when(b.at)}. ${b.net === 'ok' ? '' : NET[b.net === 'start' ? 'nohub' : b.net]}`
          : `Looked ${when(b.at)}`
        : 'Never fetched',
      ok: !old,
    },
    {
      t: 'Signed in',
      d:
        b.net === 'signin'
          ? NET.signin
          : !until
            ? 'No end'
            : ended
              ? `It ended ${when(until)}. Sign in when you have a connection`
              : `Until ${today(until) > today(Date.now() + DAY) ? dayText(today(until)) : when(until)}${
                  b.me?.pin
                    ? `${b.me.slides ? ', and longer while ordo is open' : ''}. Then it asks for the PIN again`
                    : soon
                      ? '. Sign in anew before Sunday'
                      : ''
                }`,
      ok: !soon && !ended,
      act:
        b.net === 'signin' ? (
          <button type="button" className="bt go" onClick={p.onSignIn}>
            Sign in
          </button>
        ) : soon && !b.me?.guest ? (
          <button
            type="button"
            className="bt go"
            onClick={() => void api('/auth/logout', { method: 'POST', json: {} }).then(p.onSignIn)}
          >
            Sign in anew
          </button>
        ) : undefined,
    },
    {
      t: 'Goes on without the hub',
      d: links
        ? `Linked to ${links} ${links === 1 ? 'device' : 'devices'} of the band`
        : b.me?.guest
          ? 'A guest hears the band through the hub only'
          : 'Linked to nobody yet. It links by itself when others have ordo open here',
      ok: links > 0 || 'ask',
    },
    {
      t: 'From the Home Screen',
      d: fromHome()
        ? ''
        : isIpad()
          ? 'In Safari the iPad can delete the copy'
          : 'On a computer this does not matter',
      ok: fromHome() || (isIpad() ? false : 'ask'),
      act: <Install />,
    },
    {
      t: 'The screen stays on',
      d: refused
        ? 'The iPad does not allow it: its battery may be low'
        : ios && ios < 18.4
          ? 'Only from iPadOS 18.4 on. Set “Auto-Lock” to “Never”'
          : '',
      ok: !refused && !(ios && ios < 18.4),
    },
    {
      t: 'Your pedal',
      d: noPedal
        ? 'You play without one'
        : pedal
          ? `It works: ${pedal}`
          : wrong
            ? `“${wrong}” turns nothing. Change the mode of your pedal: it has to act as a keyboard (arrows or pages)`
            : tried
              ? 'Look at its battery, then at Bluetooth in the settings, then at its mode: it has to act as a keyboard (arrows or pages). Without it a touch at the edge turns'
              : 'Listening now — press your pedal to test',
      ok: noPedal || !!pedal || 'ask',
      act:
        noPedal || pedal ? undefined : (
          <>
            <button
              type="button"
              className="bt"
              onClick={(e) => {
                setWrong('');
                setTried(true);
                // Touched, it would keep the Space or Enter of the pedal for itself.
                if (e.detail) e.currentTarget.blur();
              }}
            >
              Nothing happens
            </button>
            <button
              type="button"
              className="bt"
              onClick={() => b.setMe({ pedal: { ...b.mine().pedal, none: true } })}
            >
              I have none
            </button>
          </>
        ),
    },
  ];
  const bad = rows.find((r) => r.ok === false);
  const left = 3 - ticks.size + (noPedal || pedal ? 0 : 1);
  return (
    <Page
      title="Am I ready?"
      sub={p.plan ? `${p.plan.name} · ${dayText(p.plan.serviceDate)}` : undefined}
      onBack={p.onBack}
      top={
        <span className="ans" data-ready={bad ? 'no' : 'yes'} data-pending={!bad && left ? 'yes' : undefined}>
          {bad ? bad.t : left ? `Checks pass · ${left} to verify` : `Ready, ${when(b.at)}`}
        </span>
      }
    >
      <ul className="checks">
        {rows.map((r) => (
          <li key={r.t} data-check={r.t} data-ok={String(r.ok)}>
            <span
              className={`chk-ico ${
                r.ok === true
                  ? 'ok'
                  : r.ok === 'ask'
                    ? r.d.startsWith('On a computer')
                      ? 'na'
                      : r.t === 'Your pedal'
                        ? 'ask listening'
                        : 'ask'
                    : 'bad'
              }`}
              aria-hidden="true"
            >
              {r.ok === true ? '✓' : r.ok === 'ask' ? (r.d.startsWith('On a computer') ? '—' : '○') : '✗'}
            </span>
            <div>
              <strong>{r.t}</strong>
              <small>{r.d}</small>
            </div>
            {r.act}
          </li>
        ))}
        {['Battery', 'Do Not Disturb', 'Orientation lock'].map((t) => (
          <li key={t}>
            <label>
              <input
                type="checkbox"
                checked={ticks.has(t)}
                onChange={() => {
                  const s = new Set(ticks);
                  if (!s.delete(t)) s.add(t);
                  setTicks(s);
                }}
              />
              <div>
                <strong>{t}</strong>
                <small>ordo cannot see this. Look yourself</small>
              </div>
            </label>
          </li>
        ))}
        {newVersion() && (
          <li>
            <div>
              <strong>A new version of {BAND_NAME}</strong>
              <small>It waits until you want it</small>
            </div>
            <button type="button" className="bt" onClick={takeNewVersion}>
              Load it
            </button>
          </li>
        )}
      </ul>
      {!links && !b.hubLive && <LinkByCode />}
      {b.room && (
        <p className="soft">Room left on this iPad for ordo: about {Math.round(b.room.free / 1e9)} GB.</p>
      )}
    </Page>
  );
}

export function Sets(p: { current?: string; onBack: () => void; onSet: (id: string) => void }) {
  const b = useBand();
  const now = today();
  const rows = [...b.plans].sort((x, y) => (y.serviceDate ?? '').localeCompare(x.serviceDate ?? ''));
  const row = (x: BandPlan) => (
    <li key={x.id}>
      <div>
        <span className="row-title">
          <strong>{x.name}</strong>
          {x.id === p.current && <span className="chip hi">Current</span>}
        </span>
        <small>
          {dayText(x.serviceDate)} · {b.songsOf(x).length} songs
        </small>
      </div>
      {b.lacks(x) > 0 && <span className="chip bad">Not all on this iPad</span>}
      <button type="button" className="bt" onClick={() => p.onSet(x.id)}>
        Open
      </button>
    </li>
  );
  const next = rows.filter((x) => x.serviceDate && x.serviceDate >= now).reverse();
  const old = rows.filter((x) => !next.includes(x));
  return (
    <Page title="Sets" onBack={p.onBack}>
      <h2 className="chart-cat-h">To come</h2>
      {next.length > 0 ? (
        <ul className="checks">{next.map(row)}</ul>
      ) : (
        <p className="soft">No upcoming sets planned yet.</p>
      )}
      {old.length > 0 && (
        <>
          <h2 className="chart-cat-h" style={{ marginTop: 24 }}>
            Past sets
          </h2>
          <ul className="checks">{old.map(row)}</ul>
        </>
      )}
    </Page>
  );
}

const plain = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f’'.,!?;:]/g, '');

export function Find(p: { onBack: () => void; onOpen: (o: Open) => void }) {
  const b = useBand();
  const [q, setQ] = useState('');
  const found = useMemo(() => {
    const w = plain(q).split(/\s+/).filter(Boolean);
    const all = [...b.songs.values()];
    if (!w.length) return all.sort((x, y) => x.title.localeCompare(y.title)).slice(0, 60);
    return all
      .map((s) => {
        const t = plain(s.title);
        const text = plain(s.sections.flatMap((x) => x.lines.map((l) => l.text)).join(' '));
        return {
          s,
          n: w.every((x) => t.includes(x)) ? 2 : w.every((x) => t.includes(x) || text.includes(x)) ? 1 : 0,
        };
      })
      .filter((x) => x.n)
      .sort((x, y) => y.n - x.n || x.s.title.localeCompare(y.s.title))
      .slice(0, 60)
      .map((x) => x.s);
  }, [q, b.songs]);
  const next = b.now.live.next;
  return (
    <Page title="Find any song" sub={`${b.songs.size} songs are on this iPad`} onBack={p.onBack}>
      <div className="search-wrap">
        <input
          type="search"
          className="search-box"
          aria-label="A title, or words of the song"
          placeholder="Search by title or lyrics…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {!b.me?.guest && (
          <small className="find-hint">
            Open shows the chart on your iPad only. “Next, for everyone” queues it for the whole band.
          </small>
        )}
      </div>
      {next && (
        <p className="row">
          <span className="chip hi">Next</span> {next.title} {next.key} · from {next.by}
          <button type="button" className="bt" onClick={() => b.sendNext(null)}>
            Take it back
          </button>
        </p>
      )}
      <ul className="checks">
        {found.map((s) => (
          <li key={s.id}>
            <div>
              <strong>{s.title}</strong>
              <small>
                {[
                  s.key,
                  s.tempo,
                  s.time,
                  !hasChords(s) && !s.pdfs?.length && 'Words only',
                  b.played[s.id] && `last played ${dayText(today(b.played[s.id]!.last))}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </div>
            <button type="button" className="bt" onClick={() => p.onOpen({ song: s.id })}>
              Open
            </button>
            {!b.me?.guest && (
              <button
                type="button"
                className="bt broadcast"
                onClick={() => {
                  const key = b.played[s.id]?.key ?? s.key;
                  b.sendNext({ song: s.id, title: s.title, ...(key ? { key } : {}) });
                  b.tell(`Everyone has it as the next one: ${s.title}${key ? ` in ${key}` : ''}.`, {
                    label: 'Take it back',
                    run: () => b.sendNext(null),
                  });
                }}
              >
                Next, for everyone
              </button>
            )}
          </li>
        ))}
      </ul>
      {!found.length && (
        <p>
          Not here. Whoever leads calls the chords; the words are added in Booth, by title or from a file.
        </p>
      )}
      {b.notice && <p role="status">{b.notice.text}</p>}
    </Page>
  );
}

/** Which devices have this set (BAND-1): not when anybody practised, and not how long. */
const lit = (at: number | undefined) => !!at && Date.now() - at < 8000;
export function Crew(p: { plan: BandPlan; onBack: () => void }) {
  const b = useBand();
  const { got, error } = useAsk<BandDevice[]>(BAND_ROUTES.devices);
  const [, redraw] = useState(0);
  // Nobody says that a device is silent.
  useEffect(() => {
    const t = setInterval(() => redraw((n) => n + 1), 2000);
    return () => clearInterval(t);
  }, []);
  const here = [...(b.talk?.room.crew.values() ?? [])].filter((h) => Date.now() - h.heard < 10_000);
  const run = b.runOf(p.plan.id);
  const last = run && b.talk?.room.changesOf(run.run ?? p.plan.id).at(-1);
  const rows = new Map(
    (got ?? [])
      .filter((d) => d.has.some((h) => h.plan === p.plan.id) || here.some((h) => h.dev === d.id))
      .map((d) => [d.id, d]),
  );
  for (const h of here)
    if (!rows.has(h.dev) && !h.dev.startsWith('booth'))
      rows.set(h.dev, {
        id: h.dev,
        name: h.by,
        ...(h.instrument ? { instrument: h.instrument } : {}),
        last: h.heard,
        has: [],
      });
  return (
    <Page title="Who has it" sub="Devices that opened this set" onBack={p.onBack}>
      <p className="row">
        <button type="button" className="bt" onClick={() => b.talk?.here(true)}>
          Which one is this?
        </button>
        <small>Its line lights up here, on every iPad and in Booth.</small>
      </p>
      {error && <p>{error} These are in reach now:</p>}
      <ul className="checks">
        {[...rows.values()].map((d) => {
          const has = d.has.find((h) => h.plan === p.plan.id);
          const now = here.find((h) => h.dev === d.id);
          const behind = now && last && (now.upTo ?? 0) < last.c;
          return (
            <li key={d.id} data-lit={lit(now?.touchedAt) || undefined}>
              <div>
                <strong>
                  {d.name}
                  {d.instrument ? `, ${NAMES[d.instrument as Instrument].toLowerCase()}` : ''}
                </strong>
                <small>
                  {now
                    ? `Online · ${now.follows ? 'Following band' : 'Own pages'}${now.links ? '' : ' · via hub'}`
                    : when(d.last)}
                  {d.guest ? ' · with a code' : ''}
                </small>
              </div>
              <span
                className={`chip ${
                  behind || (has && (has.rev < p.plan.rev || !has.ready)) ? 'bad' : has?.ready ? 'ok' : 'warn'
                }`}
              >
                {behind
                  ? 'Does not have the last change'
                  : has
                    ? has.rev < p.plan.rev
                      ? 'An older set'
                      : has.ready
                        ? 'Has it all'
                        : 'Something is missing'
                    : 'Waiting for charts'}
              </span>
            </li>
          );
        })}
      </ul>
    </Page>
  );
}

/** A code for a guest, for another iPad of mine today, or for an iPad of the church. */
export function Codes(p: {
  plan: BandPlan | undefined;
  kind: 'guest' | 'spare' | 'shared';
  onBack: () => void;
}) {
  const b = useBand();
  const [made, setMade] = useState<BandCodeMade>();
  const [error, setError] = useState('');
  const [pdfs, setPdfs] = useState(false);
  const { got, again } = useAsk<Omit<BandCodeMade, 'code'>[]>(BAND_ROUTES.codes);
  const wifi = b.doc('house', 'house')?.wifi;
  const [edit, setEdit] = useState<{ name: string; code: string }>();
  // biome-ignore lint/correctness/useExhaustiveDependencies: a guest's code is made at once, and anew when the PDFs are allowed
  useEffect(() => {
    let over = false;
    api<BandCodeMade>(BAND_ROUTES.codes, {
      method: 'POST',
      json: { kind: p.kind, ...(p.kind === 'guest' ? { plan: p.plan?.id, pdfs } : {}) },
    }).then(
      (m) => {
        if (over) return;
        setMade(m);
        again();
      },
      (e) => !over && setError(failText(e)),
    );
    return () => {
      over = true;
    };
  }, [p.kind, p.plan?.id, pdfs]);
  const link = made && `${location.origin}${location.pathname}#code=${made.code}`;
  const T = {
    guest: `A guest for ${p.plan?.name ?? 'this set'}`,
    spare: 'My set on another iPad, for today',
    shared: 'An iPad of the church',
  }[p.kind];
  const mine = (got ?? []).filter((c) => c.kind === p.kind);
  return (
    <Page
      title={T}
      sub={
        p.kind === 'guest'
          ? 'This set and nothing else, until the evening. No account'
          : p.kind === 'spare'
            ? '“Give it back” removes everything'
            : 'It always has the next set, and asks each time what one plays'
      }
      onBack={p.onBack}
    >
      {error && <p role="alert">{error}</p>}
      {link && (
        <div className="row code-grid">
          <Qr text={link} label="Scan this with the camera of the other device" />
          <div className="code-info">
            <p>
              Or open <b>{location.host + location.pathname}</b>, touch “I have a code” and type
            </p>
            <h2 className="code-text" data-code>
              {made.code}
            </h2>
            {p.kind === 'guest' && (
              <div className="wifi-box">
                <h3>The Wi-Fi that reaches ordo</h3>
                {wifi ? (
                  <p>
                    {wifi.name} · {wifi.code}{' '}
                    <button type="button" className="bt" onClick={() => setEdit(wifi)}>
                      Change
                    </button>
                  </p>
                ) : (
                  <button type="button" className="bt" onClick={() => setEdit({ name: '', code: '' })}>
                    Write it here once
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      {edit && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            b.write('house', 'house', { wifi: edit }, 'all');
            setEdit(undefined);
          }}
        >
          <input
            aria-label="Name of the Wi-Fi"
            placeholder="Name"
            value={edit.name}
            onChange={(e) => setEdit({ ...edit, name: e.target.value })}
          />
          <input
            aria-label="Its code"
            placeholder="Code"
            value={edit.code}
            onChange={(e) => setEdit({ ...edit, code: e.target.value })}
          />
          <button type="submit" className="bt go">
            Save
          </button>
        </form>
      )}
      {p.kind === 'guest' && (
        <Pick
          label="PDFs"
          hint="Some were bought for the church alone"
          value={pdfs}
          of={[
            [false, 'Leave them out'],
            [true, 'Give them too'],
          ]}
          onPick={setPdfs}
        />
      )}
      {mine.length > 0 && (
        <section className="chart-cat" style={{ marginTop: 24 }}>
          <h3 className="chart-cat-h">Codes that are open</h3>
          <ul className="checks">
            {mine.map((c) => (
              <li key={c.id}>
                <div>
                  <span className="row-title">
                    <strong>
                      {c.name}
                      {made?.id === c.id ? ` (${made.code.slice(0, 4)}…)` : ''}
                    </strong>
                    {made?.id === c.id && <span className="chip hi">This code</span>}
                  </span>
                  <small>
                    until {when(c.expiresAt)} · {c.devices} {c.devices === 1 ? 'device' : 'devices'}
                  </small>
                </div>
                <button
                  type="button"
                  className="bt danger"
                  onClick={() => void api(`${BAND_ROUTES.codes}/${c.id}`, { method: 'DELETE' }).then(again)}
                >
                  End it
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </Page>
  );
}

/** What was tried in practice, or was different on Sunday: each is kept, or let go (REH-3, AFTER-1). */
export function Tried(p: { onBack: () => void }) {
  const b = useBand();
  const { got, error, again } = useAsk<BandLeft[]>(BAND_ROUTES.records);
  const settle = (l: BandLeft, t: BandTried) =>
    void api(`${BAND_ROUTES.records}/${l.id}`, { method: 'PUT', json: { settled: [...l.settled, t.item] } })
      .then(again)
      .catch((e) => b.tell(failText(e), undefined, 'bad'));
  const keep = (l: BandLeft, t: BandTried) => {
    const p2 = b.planOf(l.plan);
    const s = p2 && b.songsOf(p2).find((x) => x.item === t.item);
    if (s) {
      const own = s.usual ?? s.key;
      b.change(l.plan, s, {
        ...(t.key ? { key: t.key.now && !sameKey(t.key.now, own) ? t.key.now : null } : {}),
        ...(t.order ? { sections: t.order.sections, rises: t.order.rises ?? null } : {}),
        ...(t.extra ? { extra: t.extra } : {}),
        ...(t.note ? { note: t.note } : {}),
      });
    }
    settle(l, t);
  };
  const open = (got ?? []).filter((l) => l.tried.some((t) => !l.settled.includes(t.item)));
  return (
    <Page
      title="What was tried"
      sub="Keep practice changes for the set, or let them go. Unanswered changes clear after a week."
      onBack={p.onBack}
    >
      {error && <p>{error}</p>}
      {got && !open.length && (
        <p className="soft">
          No practice changes to review. Keys or song orders tried during rehearsal will appear here so you
          can keep or discard them.
        </p>
      )}
      {open.map((l) => (
        <section key={l.id}>
          <h2>
            {l.name} · {when(l.at)}
          </h2>
          <ul className="checks">
            {l.tried
              .filter((t) => !l.settled.includes(t.item))
              .map((t) => (
                <li key={t.item}>
                  <div>
                    <strong>{t.title}</strong>
                    <small>
                      {[
                        t.key && `in ${t.key.now ?? '?'}, was ${t.key.was ?? '?'}`,
                        t.order && `order ${t.order.now}, was ${t.order.was}`,
                        t.note && `“${t.note}”`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                  </div>
                  <button type="button" className="bt go" onClick={() => keep(l, t)}>
                    Keep for the set
                  </button>
                  <button type="button" className="bt" onClick={() => settle(l, t)}>
                    Let go
                  </button>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </Page>
  );
}

/** Paper, for when everything fails (SPARE-2): the browser prints it, or saves it as a PDF. */
export function Paper(p: { plan: BandPlan; onBack: () => void }) {
  const b = useBand();
  const [who, setWho] = useState<Instrument>(b.mine().instrument ?? 'guitar');
  const [capo, setCapo] = useState(true);
  const [asMe, setAsMe] = useState(true);
  const own = who === (b.mine().instrument ?? 'guitar');
  /** Their own way of reading is only for themselves: others get the band's key. */
  const forMe = own && asMe;
  const all = b.songsOf(p.plan).filter((s) => !s.skipped);
  const [only, setOnly] = useState<ReadonlySet<string>>();
  const songs = only ? all.filter((s) => only.has(s.item)) : all;
  const printed = readPrinted(p.plan.id);
  const sign = (s: PlannedSong) => {
    const { read, capo } = b.doc('mine', s.song) ?? {};
    const numbers = b.mine().show === 'numbers';
    return [
      `${s.key}|${orderText(s)}|${s.rev}|${s.note ?? ''}`,
      ...(read || capo || numbers ? [read, capo, numbers] : []),
    ].join('|');
  };
  const old = all.filter((s) => printed[s.item] !== undefined && printed[s.item] !== sign(s));
  const me = forMe ? b.mine() : startsWith[who];
  const capos = forMe || (who === 'guitar' && !own);
  const noCapo = !capo || !capos || who === 'two' || me.show === 'numbers';
  const now = new Date().toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <div className="paper light">
      <div className="bar">
        <button type="button" className="bt" onClick={p.onBack}>
          ‹ Back
        </button>
        <select aria-label="For" value={who} onChange={(e) => setWho(e.target.value as Instrument)}>
          {INSTRUMENTS.map((i) => (
            <option key={i} value={i}>
              {NAMES[i]}
            </option>
          ))}
        </select>
        {own && (
          <label>
            <input type="checkbox" checked={asMe} onChange={(e) => setAsMe(e.target.checked)} /> As I read it
          </label>
        )}
        {capos && (who === 'guitar' || all.some((s) => b.doc('mine', s.song)?.capo)) && (
          <label>
            <input type="checkbox" checked={capo} onChange={(e) => setCapo(e.target.checked)} /> With my capos
          </label>
        )}
        <select
          aria-label="Songs"
          value={only ? (only.size === 1 ? [...only][0] : 'old') : ''}
          onChange={(e) =>
            setOnly(
              e.target.value === ''
                ? undefined
                : e.target.value === 'old'
                  ? new Set(old.map((s) => s.item))
                  : new Set([e.target.value]),
            )
          }
        >
          <option value="">The whole set</option>
          {old.length > 0 && (
            <option value="old">Only what changed since the last print ({old.length})</option>
          )}
          {all.map((s) => (
            <option key={s.item} value={s.item}>
              {s.title}
            </option>
          ))}
        </select>
        <button
          type="button"
          className="bt go"
          onClick={() => {
            writePrinted(p.plan.id, {
              ...printed,
              ...Object.fromEntries(songs.map((s) => [s.item, sign(s)])),
            });
            print();
          }}
        >
          Print
        </button>
      </div>
      {songs.map((s) => {
        const from = parseKey(s.usual ?? s.key);
        const mine = b.doc('mine', s.song) ?? {};
        // A song without a key cannot be moved to another one.
        const read = (forMe && from && mine.read) || s.key;
        const c = noCapo || !parseKey(read) ? 0 : (mine.capo ?? 0);
        const reads = (k: string) => (c ? `: read ${keyBy(k, -c)}` : '');
        const starts = startsOf(s.sections, from);
        const keys = keysOfSteps(s, s.steps, read);
        return (
          <article key={s.item}>
            <h1>{s.title}</h1>
            <p className="meta">
              <b>
                {read ?? 'No key'}
                {c ? `, capo ${c}${reads(read!)}` : ''}
                {s.key && !sameKey(read, s.key) ? ` · Band: ${s.key}` : ''}
              </b>
              <span>{[s.tempo, s.time].filter(Boolean).join(' · ')}</span>
              <span>{orderText(s)}</span>
              <span>Printed {now}</span>
            </p>
            {s.note && <p className="setnote">{s.note}</p>}
            <div className={`body${startsWith[who].columns === 2 ? ' two' : ''}`}>
              {s.steps.map((st, i) => {
                const sec = s.sections.find((x) => x.id === st.section);
                if (!sec) return null;
                const { key, at, by, other } = keys[i]!;
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a place of the order is known by its number
                  <section key={i}>
                    <h3>
                      {labelOf(s, i)}
                      {by !== 0 && at && (
                        <em className="up">
                          {by > 0 ? 'Up' : 'Down'} to {at}
                          {reads(at)}
                        </em>
                      )}
                      {by === 0 && other && me.show === 'numbers' && <small> · in {at}</small>}
                    </h3>
                    {notesAt(s, st, p.plan.id).map(({ doc, data }) => (
                      <em className="note" key={doc.id}>
                        {data.text}
                      </em>
                    ))}
                    <Lines
                      section={sec}
                      from={from}
                      read={{
                        ...(keyOf(key) ? { key: keyOf(key)! } : {}),
                        capo: c,
                        as: me.show === 'numbers' ? 'numbers' : 'letters',
                      }}
                      {...(starts.get(sec.id) ? { began: starts.get(sec.id)! } : {})}
                      words={me.show === 'words'}
                      brief={!!me.brief}
                      lang={(forMe && me.lang) || 'both'}
                      sounds
                    />
                  </section>
                );
              })}
            </div>
          </article>
        );
      })}
    </div>
  );
}
const readPrinted = (plan: string): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(`ordo.band.printed.${plan}`) ?? '{}');
  } catch {
    return {};
  }
};
const writePrinted = (plan: string, x: Record<string, string>) =>
  localStorage.setItem(`ordo.band.printed.${plan}`, JSON.stringify(x));

export function More(p: { plan: BandPlan | undefined; go: Go; onBack: () => void }) {
  const b = useBand();
  const guest = !!b.me?.guest;
  const [alerts, setAlerts] = useState(false);
  const item = (t: string, d: string, act: () => void) => (
    <li key={t} className="nav-row" onClick={act}>
      <div>
        <strong>{t}</strong>
        <small>{d}</small>
      </div>
      <button
        type="button"
        className="bt nav-go"
        onClick={(e) => {
          e.stopPropagation();
          act();
        }}
        aria-label={t}
      >
        ›
      </button>
    </li>
  );
  return (
    <Page title="More" sub={b.me?.name} onBack={p.onBack}>
      <section className="more-group">
        <h2 className="chart-cat-h">{!guest && alerts ? 'Chart & alerts' : 'Chart'}</h2>
        <ul className="checks">
          {item('My chart', 'Instrument, size, columns, pedal, who turns', () => p.go('mine'))}
          {!guest && <Notify onVisible={setAlerts} />}
          {!guest && <Install row />}
        </ul>
      </section>
      {!guest && (
        <section className="more-group">
          <h2 className="chart-cat-h">This set</h2>
          <ul className="checks">
            {p.plan && item('Who has it', 'Devices of the band and sync status', () => p.go('crew'))}
            {item('What was tried', 'Rehearsal keys and song orders to keep or discard', () => p.go('tried'))}
            {p.plan && item('Print', 'The set or one song, for any instrument', () => p.go('paper'))}
          </ul>
        </section>
      )}
      {(!guest || !!localStorage.getItem(LENT) || b.me?.shared) && (
        <section className="more-group">
          <h2 className="chart-cat-h">Share &amp; devices</h2>
          <ul className="checks">
            {!guest &&
              p.plan &&
              item('Give this set to a guest', 'With a code, until the evening', () => p.go('guest'))}
            {!guest &&
              !b.me?.shared &&
              item('My set on another iPad', 'For today, with a code', () => p.go('spare'))}
            {!guest &&
              item('An iPad of the church', 'Shared church iPad, always has the next set', () =>
                p.go('shared'),
              )}
            {(guest || !!localStorage.getItem(LENT) || b.me?.shared) &&
              item('Give it back', 'Removes everything from this device', () => {
                // The code's own sign-in is a cookie of this page alone. Without the hub the copy goes all the same.
                const out = [
                  api('/auth/logout', { method: 'POST', json: {} }),
                  api(BAND_ROUTES.open, { method: 'POST', json: { code: null } }),
                ];
                void Promise.allSettled(out)
                  .then(() => b.leave())
                  .then(() => localStorage.removeItem(LENT))
                  .then(() => location.reload());
              })}
          </ul>
        </section>
      )}
    </Page>
  );
}
/** One for "ready" and one for "Tell the band"; the band's own chat says the same (NEWS-5). */
function Notify(p: { onVisible?: (v: boolean) => void }) {
  const [is, setIs] = useState<Notes>();
  const [error, setError] = useState('');
  useEffect(
    () =>
      void notesNow().then((x) => {
        setIs(x);
        p.onVisible?.(!!x && !(x === 'no' && !isIpad()));
      }),
    [p.onVisible],
  );
  const turn = (f: () => Promise<Notes>) => {
    setError('');
    f().then(setIs, (e) => setError(failText(e)));
  };
  if (!is || (is === 'no' && !isIpad())) return null;
  return (
    <li data-notify={is}>
      <div>
        <strong>Notifications</strong>
        <small>
          {error ||
            (is === 'no'
              ? 'An iPad has them only for ordo from the Home Screen'
              : is === 'refused'
                ? 'Not allowed here. The settings of this device can allow them again'
                : 'When a set is ready, and when something in it changed')}
        </small>
      </div>
      {(is === 'on' || is === 'off') && (
        <button
          type="button"
          className="bt"
          aria-label={is === 'on' ? 'No notifications' : 'Allow notifications'}
          onClick={() => turn(is === 'on' ? notesOff : notesOn)}
        >
          {is === 'on' ? 'Turn off' : 'Allow'}
        </button>
      )}
    </li>
  );
}
export const Mine = (p: { onBack: () => void }) => (
  <Page title="My chart" sub="Only for you, on each of your devices" onBack={p.onBack}>
    <MyChart />
  </Page>
);
