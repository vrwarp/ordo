import { pushHistoryLayer } from '@ordo/client/historyLayers.ts';
import { wakeSound } from '@ordo/client/soundWake.ts';
import { useEffect, useRef, useState } from 'react';
import ConnectCode from './ConnectCode.tsx';
import ConnectSound from './ConnectSound.tsx';
import type { StageHost } from './host.ts';

/** How this page is to be introduced to the booth without a hub: the two ways, and what each needs. */
export default function ConnectDialog({ host, onClose }: { host: StageHost; onClose: () => void }) {
  const [how, setHow] = useState<'code' | 'sound'>();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => pushHistoryLayer(() => closeRef.current()), []);
  useEffect(() => {
    if (!how) return;
    return pushHistoryLayer(() => setHow(undefined));
  }, [how]);
  const back = () => setHow(undefined);
  if (how === 'code') return <ConnectCode host={host} onBack={back} onClose={onClose} />;
  if (how === 'sound') return <ConnectSound host={host} onBack={back} onClose={onClose} />;
  return (
    <div
      className="connect"
      role="dialog"
      aria-label="Connect to the booth"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <h1>Connect to the booth</h1>
      <p>
        On the booth’s computer open “Run without the hub” and press “Connect an iPad”. Then choose the same
        way on both.
      </p>
      <div className="connect-ways">
        <button type="button" onClick={() => setHow('code')}>
          <b>With a code</b>
          <span>
            Each reads a code off the other’s screen with its camera. Works in any noise. Hold this iPad up to
            the computer.
          </span>
          <span>The browser asks for the camera.</span>
        </button>
        <button
          type="button"
          onClick={() => {
            wakeSound();
            setHow('sound');
          }}
        >
          <b>By sound</b>
          <span>
            Each plays a few seconds of tones that the other hears. Needs no camera. Put the two side by side,
            somewhere quiet.
          </span>
          <span>The browser asks for the microphone.</span>
        </button>
      </div>
      <button type="button" onClick={onClose}>
        Close
      </button>
    </div>
  );
}
