import { canPair } from '@ordo/client/peerLink.ts';
import { QR_QUIET, qrMatrix, qrPath } from '@ordo/client/qr.ts';
import { type Scan, scanCodes } from '@ordo/client/scan.ts';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Awake, span } from './device.ts';
import { FollowerSide, Leader, median } from './follow.ts';
import { note, report, useJournal } from './journal.ts';
import { Page, Steps } from './parts.tsx';
import { SONG } from './song.ts';
import { Chart } from './tests-solo.tsx';

function Code({ text }: { text: string }) {
  const m = useMemo(() => qrMatrix(text), [text]);
  const size = m.length + 2 * QR_QUIET;
  return (
    <svg
      className="qr"
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      data-qr={text}
      role="img"
      aria-label="Code"
    >
      <rect width={size} height={size} fill="#fff" />
      <path d={qrPath(m)} fill="#000" />
    </svg>
  );
}

/** `ready`: the camera has been asked for. Only then does an iPad say its real address to the other one. */
function Camera({
  facing,
  onText,
  ready,
}: {
  facing: 'user' | 'environment';
  onText: (t: string) => void;
  ready?: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [no, setNo] = useState(false);
  const read = useRef(onText);
  read.current = onText;
  const go = useRef(ready);
  go.current = ready;
  useEffect(() => {
    let gone = false;
    let scan: Scan | undefined;
    scanCodes(video.current!, (t) => read.current(t), facing)
      .then(
        (s) => {
          scan = s;
          if (gone) s.stop();
        },
        (e) => {
          if (gone) return;
          setNo(true);
          note(`No camera: ${String(e)}`);
        },
      )
      .then(() => !gone && go.current?.());
    return () => {
      gone = true;
      scan?.stop();
    };
  }, [facing]);
  return no ? (
    <p role="alert">The camera is not allowed. Allow it for this page, then open this test again.</p>
  ) : (
    <video ref={video} />
  );
}

const EVERY_MS = 4000;

function Lead() {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const [leader, setLeader] = useState<Leader>();
  const [alone, setAlone] = useState(false);
  const [adding, setAdding] = useState(true);
  useEffect(() => {
    const l = new Leader(draw);
    setLeader(l);
    const awake = new Awake(note);
    return () => {
      awake.stop();
      l.close();
    };
  }, []);
  useEffect(() => {
    if (!alone || !leader) return;
    const t = setInterval(() => leader.go((leader.section + 1) % SONG.sections.length), EVERY_MS);
    return () => clearInterval(t);
  }, [alone, leader]);
  if (!leader) return null;
  const all = [...leader.followers.values()];
  return (
    <>
      <div className="sections">
        {SONG.sections.map((s, i) => (
          <button
            key={s.name}
            type="button"
            className={i === leader.section ? '' : 'quiet'}
            aria-pressed={i === leader.section}
            onClick={() => leader.go(i)}
          >
            {s.name}
          </button>
        ))}
      </div>
      <label className="tick">
        <input type="checkbox" checked={alone} onChange={(e) => setAlone(e.target.checked)} />
        Go on by itself, every 4 seconds
      </label>
      <table>
        <thead>
          <tr>
            <th>Follows</th>
            <th>Now</th>
            <th>Usual delay</th>
            <th>Worst</th>
            <th>Missed</th>
          </tr>
        </thead>
        <tbody>
          {all.map((f) => (
            <tr key={f.id} data-follower={f.on ? 'on' : 'off'}>
              <td>{f.name}</td>
              <td>{f.on ? 'Yes' : 'Lost'}</td>
              <td>{f.times.length ? span(median(f.times)) : ''}</td>
              <td>{f.times.length ? span(Math.max(...f.times)) : ''}</td>
              <td>{f.missed}</td>
            </tr>
          ))}
          {!all.length && (
            <tr>
              <td colSpan={5}>Nobody yet</td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="row">
        <button
          type="button"
          disabled={!all.some((f) => f.times.length)}
          onClick={() => {
            const on = all.filter((f) => f.on).length;
            const missed = all.reduce((n, f) => n + f.missed, 0);
            const times = all.flatMap((f) => f.times);
            report(
              'follow',
              on === all.length && !missed ? 'yes' : on ? 'partly' : 'no',
              `This one led ${all.length}: ${on} still follow, ${missed} changes missed, usually ${span(median(times))}, at worst ${span(times.length ? Math.max(...times) : 0)}`,
            );
          }}
        >
          Save this result
        </button>
        <button type="button" className="quiet" onClick={() => setAdding(!adding)}>
          {adding ? 'Close the camera' : 'Add another'}
        </button>
      </div>
      {adding && (
        <div className="two">
          {leader.code ? <Code text={leader.code} /> : <p>Making a code …</p>}
          <Camera facing="user" onText={(t) => void leader.read(t)} ready={() => void leader.newCode()} />
        </div>
      )}
      {leader.problem && <p role="alert">{leader.problem}</p>}
    </>
  );
}

function FollowIt() {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  const { name } = useJournal();
  const [side, setSide] = useState<FollowerSide>();
  const [camera, setCamera] = useState(true);
  const named = useRef(name);
  useEffect(() => {
    const s = new FollowerSide(named.current, draw);
    setSide(s);
    const awake = new Awake(note);
    const beat = setInterval(draw, 500);
    let hid = 0;
    let woke = 0;
    let was = false;
    const seen = () => {
      if (document.visibilityState === 'hidden') {
        hid = Date.now();
        woke = 0;
      } else if (hid && s.heardAt) woke = Date.now();
    };
    // After sleep: does it come back by itself, and how soon?
    const watch = setInterval(() => {
      if (s.follows !== was) {
        was = s.follows;
        note(was ? 'Follows' : 'No longer follows');
      }
      if (!woke) return;
      const slept = span(woke - hid);
      if (s.heardAt >= woke)
        report(
          'follow',
          'yes',
          `Slept ${slept} and followed again by itself after ${span(s.heardAt - woke)}`,
        );
      else if (Date.now() - woke > 30_000)
        report('follow', 'no', `Slept ${slept} and did not follow again: it needs a new code`);
      else return;
      woke = hid = 0;
    }, 250);
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(beat);
      clearInterval(watch);
      document.removeEventListener('visibilitychange', seen);
      awake.stop();
      s.close();
    };
  }, []);
  if (!side) return null;
  const on = side.follows;
  const once = side.heardAt > 0;
  return (
    <>
      <p className="big" data-follows={on}>
        {on ? 'Follows' : once ? 'Not following' : 'Not connected yet'}
      </p>
      {once && <Chart only={side.section} size={34} />}
      {!on && !camera && (
        <button
          type="button"
          onClick={() => {
            side.answer = '';
            setCamera(true);
          }}
        >
          Read a new code
        </button>
      )}
      {!on && camera && !side.answer && (
        <>
          <p>Hold this iPad’s back to the code on the device that leads.</p>
          <Camera
            facing="environment"
            onText={(t) => void side.read(t).then(() => side.answer && setCamera(false))}
          />
        </>
      )}
      {!on && side.answer && (
        <>
          <p>Now turn this iPad round and hold its screen to the camera of the device that leads.</p>
          <Code text={side.answer} />
        </>
      )}
      {side.problem && <p role="alert">{side.problem}</p>}
    </>
  );
}

export function Follow() {
  const [role, setRole] = useState<'lead' | 'follow'>();
  return (
    <Page
      id="follow"
      why="When the hub is gone, the iPads follow the booth’s computer directly. Do five to eight keep up, and do they come back after sleep?"
    >
      {!canPair() && <p role="alert">This browser cannot connect to another device.</p>}
      {!role && (
        <>
          <Steps>
            <li>
              Put all devices on the same Wi-Fi. A guest network often keeps them apart: that is worth finding
              out too.
            </li>
            <li>One device leads, best the booth’s laptop with its camera. It opens this page as well.</li>
            <li>Each iPad reads the leader’s code, then shows its own code to the leader’s camera.</li>
            <li>Let the leader go on by itself for ten minutes, and save the result there.</li>
            <li>Then lock one iPad for 30 minutes, and unlock it.</li>
          </Steps>
          <div className="row">
            <button type="button" onClick={() => setRole('lead')}>
              This one leads
            </button>
            <button type="button" onClick={() => setRole('follow')}>
              This one follows
            </button>
          </div>
        </>
      )}
      {role === 'lead' && <Lead />}
      {role === 'follow' && <FollowIt />}
    </Page>
  );
}
