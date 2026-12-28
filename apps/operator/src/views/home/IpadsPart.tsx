import { wakeSound } from '@ordo/client/soundWake.ts';
import { canPair } from '@ordo/client/peerLink.ts';
import { scanCodes } from '@ordo/client/scan.ts';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { QrCode } from '../../components/QrCode.tsx';
import { ipads } from '../../services/ipads.ts';
import { ipadName, useIpads } from '../../state/ipads.ts';
import { useLive } from '../../state/live.ts';

const IpadSound = lazy(() => import('./IpadSound.tsx'));

/** In "Run without the hub": the iPads that follow this computer, those that could, and the code for one that was lost. */
export function IpadsPart() {
  const { known, strangers, state, asking } = useIpads();
  const connected = useLive((s) => s.hubConnected);
  const [how, setHow] = useState<'ask' | 'code' | 'sound'>();
  useEffect(() => {
    if (connected) ipads()?.look();
  }, [connected]);
  if (!canPair()) return null;
  const mine = Object.values(known);
  const others = Object.values(strangers);
  const lost = mine.some((i) => state[i.device] !== 'on');
  return (
    <>
      <h3>iPads that follow</h3>
      <ul className="ready-list ready-ipads" data-ready-ipads>
        {mine.map((i) => {
          const on = state[i.device] === 'on';
          return (
            <li key={i.device} data-ipad={i.device} data-state={on ? 'follows' : 'lost'}>
              <span className={`dot sm ${on ? 'green' : 'amber'}`} />
              <b className="ellipsis">{ipadName(i)}</b>
              <span className="muted">
                {on
                  ? 'Follows this computer, with the hub and without'
                  : connected
                    ? 'Not connected. Open its stage page'
                    : 'Does not follow. Connect it below'}
              </span>
              <button type="button" className="ghost" onClick={() => void ipads()?.forget(i.device)}>
                Remove
              </button>
            </li>
          );
        })}
        {others.map((i) => (
          <li key={i.device} data-ipad={i.device} data-state="stranger">
            <span className="dot sm" />
            <b className="ellipsis">{ipadName(i)}</b>
            <span className="muted">Follows the hub only</span>
            <button type="button" data-let-follow onClick={() => void ipads()?.letFollow(i.device)}>
              Let it follow
            </button>
          </li>
        ))}
        {!mine.length && !others.length && (
          <li className="muted">
            {connected ? 'Open the stage page on an iPad, and it shows up here.' : 'None yet.'}
          </li>
        )}
      </ul>
      {(lost || !connected) && !how && (
        <button type="button" data-ipad-connect onClick={() => setHow('ask')}>
          Connect an iPad…
        </button>
      )}
      {asking && (
        <div className="ipad-ask" role="alert" data-ipad-asking={asking.number}>
          <p>
            May this iPad follow this computer? Its screen shows the same number: <b>{asking.number}</b>
          </p>
          <p className="muted">{ipadName(asking)}</p>
          <div className="ipad-how">
            <button type="button" className="primary" onClick={() => void ipads()?.letIn(true)}>
              Let it follow
            </button>
            <button type="button" className="ghost" onClick={() => void ipads()?.letIn(false)}>
              No
            </button>
          </div>
        </div>
      )}
      {how === 'ask' && (
        <div className="ipad-code">
          <p>
            On the iPad press <b>Connect</b>. Then choose the same way on both.
          </p>
          <div className="ipad-ways">
            <button type="button" data-ipad-code onClick={() => setHow('code')}>
              <b>With a code</b>
              <span className="muted">
                Each reads a code off the other’s screen with its camera. Works in any noise, also during a
                service.
              </span>
              <span className="muted">The browser asks for the camera.</span>
            </button>
            <button
              type="button"
              data-ipad-sound
              onClick={() => {
                wakeSound();
                setHow('sound');
              }}
            >
              <b>By sound</b>
              <span className="muted">
                Each plays a few seconds of tones that the other hears. Needs no camera, but a quiet place.
                Everybody hears it.
              </span>
              <span className="muted">The browser asks for the microphone.</span>
            </button>
          </div>
          <Back onClick={() => setHow(undefined)} />
        </div>
      )}
      {how === 'code' && (
        <>
          <Code />
          <Back onClick={() => setHow('ask')} />
        </>
      )}
      {how === 'sound' && (
        <Suspense fallback={null}>
          <IpadSound onBack={() => setHow('ask')} />
        </Suspense>
      )}
    </>
  );
}

const Back = ({ onClick }: { onClick: () => void }) => (
  <button type="button" className="ghost" onClick={onClick}>
    Back
  </button>
);

function Code() {
  const video = useRef<HTMLVideoElement>(null);
  const code = useIpads((s) => s.code);
  const error = useIpads((s) => s.codeError);
  const [camera, setCamera] = useState<'asks' | 'sees' | 'blind'>('asks');
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let gone = false;
    const scan = scanCodes(el, (text) => void ipads()?.read(text), 'user');
    // The camera first: a page that may use it may also say its real address, which a router always knows.
    void scan
      .then(
        (s) => (gone ? s.stop() : setCamera('sees')),
        () => !gone && setCamera('blind'),
      )
      .then(() => (gone ? undefined : ipads()?.showCode()));
    return () => {
      gone = true;
      ipads()?.hideCode();
      void scan.then((s) => s.stop()).catch(() => undefined);
    };
  }, []);
  return (
    <div className="ipad-code" data-ipad-codes>
      <p>
        On the iPad choose <b>With a code</b> and hold it to this code. Then hold the iPad to this computer’s
        camera.
      </p>
      <div className="ipad-code-two">
        {code ? (
          <QrCode text={code} label="This computer’s code" />
        ) : (
          <span className="muted">Making a code…</span>
        )}
        <video ref={video} aria-label="Camera" />
      </div>
      {camera === 'asks' && <p role="status">Allow the camera, if the browser asks.</p>}
      {camera === 'blind' && (
        <p role="alert">
          Booth cannot use the camera. Allow it in the browser’s settings, then open this again.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
