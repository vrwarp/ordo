import { useEffect, useRef, useState } from 'react';
import { Awake, hasNetwork, isApp, span, versionSaid } from './device.ts';
import { get, note, put, report, setAbout, useJournal } from './journal.ts';
import { Page, Say, Steps } from './parts.tsx';
import { scannedPdf } from './scan-pdf.ts';
import { piecesOf, SONG } from './song.ts';

// ---- the Home Screen and the sign-in ----

const COOKIE = 'ipad_test_signin';
const signedIn = () => document.cookie.split('; ').some((c) => c.startsWith(`${COOKIE}=`));

export function Home() {
  const [, again] = useState(0);
  const app = isApp();
  const found = signedIn();
  const done = useRef(false);
  useEffect(() => {
    if (!app || done.current) return;
    done.current = true;
    report('home', 'yes', 'It runs as an app of its own', true);
    if (found) report('signin', 'yes', 'The pretend sign-in came along from Safari', true);
  }, [app, found]);
  return (
    <Page
      id="home"
      why="Only a Home Screen app keeps its songs for good. This also tries whether people have to sign in once or twice."
    >
      {app ? (
        <p className="big">
          This is the Home Screen app.{' '}
          {found ? 'You are signed in here already.' : 'You are not signed in here.'}
        </p>
      ) : (
        <Steps>
          <li>
            <button
              type="button"
              onClick={() => {
                const v = versionSaid();
                // biome-ignore lint/suspicious/noDocumentCookie: this is what is tried
                document.cookie = `${COOKIE}=${encodeURIComponent(v || 'yes')}; max-age=604800; path=${location.pathname.replace(/[^/]*$/, '')}; samesite=lax`;
                note('Pretended to sign in, in the browser');
                again((n) => n + 1);
              }}
            >
              Pretend to sign in
            </button>{' '}
            {found && 'Done.'} Do this <b>before</b> the next step.
          </li>
          <li>
            Press Safari’s <b>Share</b> button, then <b>Add to Home Screen</b>. If it offers “Open as Web
            App”, leave it on.
          </li>
          <li>Open “iPad test” from the Home Screen and do all other tests there.</li>
        </Steps>
      )}
      {app && !found && (
        <>
          <p>Did you press “Pretend to sign in” in Safari before you added this app?</p>
          <div className="row">
            <button
              type="button"
              onClick={() => report('signin', 'no', 'The sign-in did not come along: people sign in twice')}
            >
              Yes, I did
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() =>
                note('The app was added before the pretend sign-in: remove it, sign in, add it again')
              }
            >
              No
            </button>
          </div>
          <p className="why">
            If not: remove this app from the Home Screen, open the page in Safari and begin with step 1.
          </p>
        </>
      )}
    </Page>
  );
}

// ---- the pedal ----

type Press = { key: string; at: number; gap: number };
const TWICE_MS = 80;
/** What a page pedal sends in its keyboard modes. */
const PEDAL_KEYS = /^(Arrow(Up|Down|Left|Right)|Page(Up|Down)|Enter| |Home|End)$/;
const nameOfKey = (k: string) => (k === ' ' ? 'Space' : k);

export function Pedal() {
  const [presses, setPresses] = useState<Press[]>([]);
  const [slept, setSlept] = useState(false);
  const [pedal, setPedal] = useState('');
  const last = useRef(0);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.repeat || (e.target instanceof HTMLInputElement && !PEDAL_KEYS.test(e.key))) return;
      e.preventDefault();
      const at = Date.now();
      const gap = at - last.current;
      last.current = at;
      setPresses((p) => [...p, { key: e.key, at, gap }].slice(-40));
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, []);
  const keys = [...new Set(presses.map((p) => nameOfKey(p.key)))];
  const twice = presses.filter((p, i) => i > 0 && p.gap < TWICE_MS).length;
  const who = pedal.trim() || 'A pedal without a name';
  const latest = presses.at(-1);
  return (
    <Page
      id="pedal"
      why="Some Bluetooth pedals send nothing to a web app. Each pedal the band has should be tried once."
    >
      <label>
        Which pedal is it?
        <input
          value={pedal}
          onChange={(e) => setPedal(e.target.value)}
          placeholder="AirTurn Duo, PageFlip …"
        />
      </label>
      <Steps>
        <li>Connect the pedal in the iPad’s Bluetooth settings. If it has modes, choose a keyboard mode.</li>
        <li>Come back, touch the box below once, and press each switch five times.</li>
      </Steps>
      <div
        key={latest?.at ?? 0}
        className={latest ? 'lamp lit' : 'lamp'}
        data-presses={presses.length}
        onPointerDown={() => (document.activeElement as HTMLElement | null)?.blur()}
      >
        {latest ? nameOfKey(latest.key) : 'Waiting for the pedal'}
        <small>
          {presses.length} {presses.length === 1 ? 'press' : 'presses'}
          {keys.length > 0 && `: ${keys.join(', ')}`}
          {twice > 0 && `. ${twice} came twice at once`}
        </small>
      </div>
      <label className="tick">
        <input type="checkbox" checked={slept} onChange={(e) => setSlept(e.target.checked)} />
        The iPad was locked for a minute, and I tried it again
      </label>
      <div className="row">
        <button
          type="button"
          disabled={!presses.length}
          onClick={() => {
            const text = `${who}: ${presses.length} presses, ${keys.join(', ')}${twice ? `, ${twice} doubled` : ''}${slept ? ', also after sleep' : ', not tried after sleep'}`;
            report('pedal', twice || !slept ? 'partly' : 'yes', text);
            setPresses([]);
            setSlept(false);
          }}
        >
          Save this pedal
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() =>
            report(
              'pedal',
              'no',
              `${who}: ${presses.length && !slept ? 'not all switches arrive' : slept ? 'stops after sleep' : 'nothing arrives'}`,
            )
          }
        >
          It does not work
        </button>
      </div>
      <p>
        With the pedal connected, touch the field above. Does the iPad’s own keyboard still come up?{' '}
        <button
          type="button"
          className="quiet"
          onClick={() => note(`${who}: the keyboard on the screen still comes up`)}
        >
          Yes
        </button>{' '}
        <button
          type="button"
          className="quiet"
          onClick={() => note(`${who}: the pedal hides the keyboard on the screen`)}
        >
          No
        </button>
      </p>
    </Page>
  );
}

// ---- the screen stays on ----

const SERVICE_MS = 90 * 60_000;
const BEAT_MS = 5000;

export function ScreenOn() {
  const [since, setSince] = useState<number>();
  const [now, setNow] = useState(Date.now());
  const [says, setSays] = useState('');
  const touches = useRef(0);
  useEffect(() => {
    if (!since) return;
    touches.current = 0;
    const awake = new Awake((s) => {
      setSays(s);
      note(s);
    });
    let last = since;
    let goal = false;
    let first = true;
    const tell = (verdict: 'yes' | 'partly' | 'no', text: string) => {
      report('awake', verdict, `${text}. Touched ${touches.current} times`, !first);
      first = false;
    };
    const end = (why: string) => {
      const long = last - since;
      if (!goal) tell(long > 60 * 60_000 ? 'partly' : 'no', `On for ${span(long)}, then ${why}`);
      setSince(undefined);
    };
    const timer = setInterval(() => {
      const at = Date.now();
      if (at - last > BEAT_MS * 3) return end('the iPad slept');
      last = at;
      setNow(at);
      if (!goal && at - since >= SERVICE_MS) {
        goal = true;
        tell('yes', `On for ${span(at - since)}`);
      }
    }, BEAT_MS);
    const hidden = () =>
      document.visibilityState === 'hidden' && end('the screen went off, or the app was left');
    const touch = () => touches.current++;
    document.addEventListener('visibilitychange', hidden);
    addEventListener('pointerdown', touch);
    return () => {
      clearInterval(timer);
      awake.stop();
      document.removeEventListener('visibilitychange', hidden);
      removeEventListener('pointerdown', touch);
    };
  }, [since]);
  return (
    <Page
      id="awake"
      why="A service lasts about 90 minutes, and nobody touches the iPad. The screen must not go dark."
    >
      <Steps>
        <li>
          Take the iPad off its charger. Leave Auto-Lock as it always is. If you can, begin with less than
          half a battery.
        </li>
        <li>Press Start, lay the iPad down and do not touch it for 90 minutes. Look at it now and then.</li>
      </Steps>
      {since ? (
        <>
          <p className="clock">{span(Math.max(0, now - since))}</p>
          <p>{says}</p>
          <button
            type="button"
            className="quiet"
            onClick={() => {
              const long = Date.now() - since;
              if (long < SERVICE_MS)
                report('awake', 'partly', `Stopped by hand after ${span(long)}, still on`);
              setSince(undefined);
            }}
          >
            Stop
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => {
            setNow(Date.now());
            setSince(Date.now());
          }}
        >
          Start
        </button>
      )}
    </Page>
  );
}

// ---- sleep and wake ----

const SLEEP = 'ipad-test-sleep';
const TALK_MS = 25 * 60_000;
type Asleep = { from: number; section: number };

const wokeAs = (slept: number) => (slept >= TALK_MS ? 'yes' : 'partly');

/** The page was closed by the iPad while it slept, and opened again. */
export function wokeAnew(): void {
  const s = get<Asleep>(SLEEP);
  if (!s) return;
  put(SLEEP, undefined);
  put('ipad-test-section', s.section);
  const slept = Date.now() - s.from;
  report(
    'sleep',
    wokeAs(slept),
    `Slept ${span(slept)}. The page had been closed, and opened anew at the same place in ${span(performance.now())}`,
  );
}

export function Sleep() {
  const [on, setOn] = useState(false);
  const [section, setSection] = useState(() => get<number>('ipad-test-section') ?? 2);
  useEffect(() => {
    if (!on) return;
    const look = () => {
      if (document.visibilityState === 'hidden') return put(SLEEP, { from: Date.now(), section });
      const s = get<Asleep>(SLEEP);
      if (!s) return;
      put(SLEEP, undefined);
      const woke = performance.now();
      const slept = Date.now() - s.from;
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          report(
            'sleep',
            wokeAs(slept),
            `Slept ${span(slept)}. The same place was back in ${span(performance.now() - woke)}`,
          );
          setOn(false);
        }),
      );
    };
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [on, section]);
  return (
    <Page
      id="sleep"
      why="The band puts the iPads down for the talk. Afterwards the last song has to be there at once."
    >
      <Steps>
        <li>
          Choose where the band is:{' '}
          <select
            value={section}
            onChange={(e) => {
              setSection(Number(e.target.value));
              put('ipad-test-section', Number(e.target.value));
            }}
          >
            {SONG.sections.map((s, i) => (
              <option key={s.name} value={i}>
                {s.name}
              </option>
            ))}
          </select>
        </li>
        <li>Press Start, then lock the iPad with its top button.</li>
        <li>After 30 minutes, unlock it. Is the same section there?</li>
      </Steps>
      <button type="button" disabled={on} onClick={() => setOn(true)}>
        {on ? 'Now lock the iPad' : 'Start'}
      </button>
      <Chart only={section} size={26} />
    </Page>
  );
}

// ---- no network ----

export const SET = 'ipad-test-set';
const PDF_URL = './set/scan.pdf';
type Fetched = { at: number; bytes: number };
const FETCHED = 'ipad-test-fetched';

export async function keptPdf(): Promise<Blob | undefined> {
  const hit = await (await caches.open(SET)).match(PDF_URL);
  return hit?.blob();
}

export async function keepPdf(b: Blob): Promise<void> {
  await (await caches.open(SET)).put(
    PDF_URL,
    new Response(b, { headers: { 'content-type': 'application/pdf' } }),
  );
}

/** At every start: whether this one had a network, and whether the set is still on the iPad. */
export async function lookAtStart(ms: number): Promise<void> {
  const f = get<Fetched>(FETCHED);
  const net = await hasNetwork();
  note(
    `Opened ${isApp() ? 'from the Home Screen' : 'in the browser'} in ${span(ms)}, ${net ? 'with' : 'without'} a network`,
  );
  if (!f) return;
  const there = (await keptPdf().catch(() => undefined))?.size === f.bytes;
  const age = span(Date.now() - f.at);
  if (!there) report('offline', 'no', `The iPad no longer has the set that was kept ${age} ago`);
  else if (!net)
    report(
      'offline',
      isApp() ? 'yes' : 'partly',
      `Opened without a network in ${span(ms)}, with the set kept ${age} ago`,
    );
}

export function Offline() {
  const [busy, setBusy] = useState('');
  const [facts, setFacts] = useState('');
  const [f, setF] = useState(() => get<Fetched>(FETCHED));
  // biome-ignore lint/correctness/useExhaustiveDependencies: keeping the set may change what the iPad promises
  useEffect(() => {
    void (async () => {
      const safe = (await navigator.storage?.persisted?.())
        ? 'has promised to keep it'
        : 'may delete it when it needs room';
      setFacts(
        `This iPad ${safe}. The page ${navigator.serviceWorker?.controller ? 'is' : 'is not yet'} stored for use without a network.`,
      );
    })();
  }, [f]);
  return (
    <Page
      id="offline"
      why="In a hall without Wi-Fi the songs must still open, also after the app was closed."
    >
      <Steps>
        <li>
          <button
            type="button"
            disabled={!!busy}
            onClick={async () => {
              try {
                setBusy('Making ten scanned pages …');
                await navigator.serviceWorker?.ready;
                await navigator.storage?.persist?.();
                const pdf = await scannedPdf(10);
                await keepPdf(pdf);
                const now = { at: Date.now(), bytes: pdf.size };
                put(FETCHED, now);
                setF(now);
                note(`The set is kept: ${(pdf.size / 1e6).toFixed(1)} MB`);
                setBusy('');
              } catch (e) {
                report('offline', 'no', `The set could not be kept: ${String(e)}`);
                setBusy('');
              }
            }}
          >
            {busy || 'Keep the set on this iPad'}
          </button>{' '}
          {f && `Kept: ${(f.bytes / 1e6).toFixed(1)} MB, ${new Date(f.at).toLocaleString()}`}
        </li>
        <li>Close the app: swipe up from the bottom, then swipe this app away.</li>
        <li>Turn on flight mode, and turn off Wi-Fi if it stays on.</li>
        <li>Open the app. If it opens, the result is below by itself.</li>
        <li>Do steps 2 to 4 again after a day, and after a week.</li>
      </Steps>
      <p className="why">{facts}</p>
    </Page>
  );
}

// ---- reading ----

export function Chart({ only, size, columns = 1 }: { only?: number; size: number; columns?: number }) {
  return (
    <div className="chart" style={{ fontSize: size, columnCount: columns }}>
      {SONG.sections.map(
        (s, i) =>
          (only === undefined || only === i) && (
            <section key={s.name}>
              <h3>{s.name}</h3>
              {s.lines.map((l) => (
                <p key={l}>
                  {piecesOf(l).map((p, n) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of a line never move
                    <span key={n}>
                      <b data-chord={p.chord || undefined}>{p.chord || '\u00a0'}</b>
                      {p.words || '\u00a0'}
                    </span>
                  ))}
                </p>
              ))}
            </section>
          ),
      )}
    </div>
  );
}

export function Read() {
  const [size, setSize] = useState(28);
  const [columns, setColumns] = useState(1);
  const [light, setLight] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const save = () => {
    const whole = (box.current?.scrollHeight ?? 0) <= (box.current?.clientHeight ?? 0) + 1;
    report(
      'read',
      whole ? 'yes' : 'partly',
      `Letters of ${size}, ${columns} ${columns === 1 ? 'column' : 'columns'}, ${light ? 'light' : 'dark'}, ${innerWidth}×${innerHeight}: ${whole ? 'the whole song fits' : 'the song needs more than one page'}`,
    );
  };
  return (
    <Page
      id="read"
      why="Which size can be read from where you play, in the light of the stage, and does a song still fit?"
    >
      <div className="row">
        <label>
          Size {size}
          <input
            type="range"
            min={16}
            max={60}
            value={size}
            onChange={(e) => setSize(Number(e.target.value))}
          />
        </label>
        <button type="button" className="quiet" onClick={() => setColumns(columns === 1 ? 2 : 1)}>
          {columns === 1 ? 'Two columns' : 'One column'}
        </button>
        <button type="button" className="quiet" onClick={() => setLight(!light)}>
          {light ? 'Dark' : 'Light'}
        </button>
        <button type="button" onClick={save}>
          I can read this
        </button>
      </div>
      <div ref={box} className={light ? 'sheet light' : 'sheet'}>
        <h2>
          {SONG.title}{' '}
          <small>
            {SONG.key} · {SONG.tempo}
          </small>
        </h2>
        <Chart size={size} columns={columns} />
      </div>
    </Page>
  );
}

// ---- notifications ----

export function Notify() {
  const [says, setSays] = useState('');
  const can = 'Notification' in window && 'serviceWorker' in navigator;
  return (
    <Page
      id="notify"
      why="“The set has changed” could come as a notification. It only helps if touching it opens the app, and not Safari."
    >
      {!isApp() && (
        <p className="big">
          Open this from the Home Screen first. In Safari on an iPad there are no notifications.
        </p>
      )}
      <Steps>
        <li>
          <button
            type="button"
            disabled={!can}
            onClick={async () => {
              const ok = await Notification.requestPermission();
              if (ok !== 'granted') return setSays('The iPad did not allow notifications.');
              const reg = await navigator.serviceWorker.ready;
              await reg.showNotification('ordo iPad test', {
                body: 'Touch this. Which app opens?',
                tag: 'ipad-test',
              });
              note('A notification was shown');
              setSays('Sent. If you do not see it, pull down from the top of the screen.');
            }}
          >
            Send me a notification
          </button>{' '}
          {can ? says : 'This browser has no notifications.'}
        </li>
        <li>Go to the Home Screen, pull down from the top, and touch the notification.</li>
      </Steps>
      <Say id="notify" yes="It opened this app" no="It opened Safari, or nothing" />
    </Page>
  );
}

export function About() {
  const { name, version } = useJournal();
  const said = versionSaid();
  useEffect(() => {
    if (!version && said) setAbout({ version: said });
  }, [version, said]);
  return (
    <div className="row about">
      <label>
        Whose iPad is this?
        <input
          value={name}
          onChange={(e) => setAbout({ name: e.target.value })}
          placeholder="Keys, church iPad 2 …"
        />
      </label>
      <label>
        iPadOS version (Settings, General, About)
        <input
          value={version}
          onChange={(e) => setAbout({ version: e.target.value })}
          placeholder="26.2"
          inputMode="decimal"
        />
      </label>
    </div>
  );
}
