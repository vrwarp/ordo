import { canPair } from '@ordo/client/peerLink.ts';
import { scanCodes } from '@ordo/client/scan.ts';
import { useEffect, useRef, useState } from 'react';
import { QrCode } from '../../components/QrCode.tsx';
import { ipads } from '../../services/ipads.ts';
import { ipadName, useIpads } from '../../state/ipads.ts';
import { useLive } from '../../state/live.ts';

/** In "Run without the hub": the iPads that follow this computer, those that could, and the code for one that was lost. */
export function IpadsPart() {
  const { known, strangers, state } = useIpads();
  const connected = useLive((s) => s.hubConnected);
  const [code, setCode] = useState(false);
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
                    : 'Does not follow. Use the code'}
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
            {connected
              ? 'Open the stage page on an iPad, and it shows up here.'
              : 'None. An iPad is added while the hub is there.'}
          </li>
        )}
      </ul>
      {lost && !code && (
        <button type="button" data-ipad-code onClick={() => setCode(true)}>
          Show the code
        </button>
      )}
      {code && <Code />}
    </>
  );
}

function Code() {
  const video = useRef<HTMLVideoElement>(null);
  const code = useIpads((s) => s.code);
  const error = useIpads((s) => s.codeError);
  const [blind, setBlind] = useState(false);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    let gone = false;
    const scan = scanCodes(el, (text) => void ipads()?.read(text), 'user');
    // The camera first: a page that may use it may also say its real address, which a router always knows.
    void scan
      .then(
        (s) => gone && s.stop(),
        () => setBlind(true),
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
        On the iPad press <b>Connect with a code</b> and hold it to this code. Then hold the iPad to this
        computer’s camera.
      </p>
      <div className="ipad-code-two">
        {code ? (
          <QrCode text={code} label="This computer’s code" />
        ) : (
          <span className="muted">Making a code…</span>
        )}
        <video ref={video} aria-label="Camera" />
      </div>
      {blind && (
        <p role="alert">
          Booth cannot use the camera. Allow it in the browser’s settings, then open this again.
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
