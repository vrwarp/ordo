import { writeCode } from '@ordo/client/pairCode.ts';
import { levelShower } from '@ordo/client/soundLevel.ts';
import { openTalk, type Talk } from '@ordo/client/soundTalk.ts';
import { useEffect, useRef, useState } from 'react';
import { Asking } from './Asking.tsx';
import type { StageHost } from './host.ts';

const SAYS = {
  asks: 'Allow the microphone, if this iPad asks.',
  listens: 'Listening for the booth’s computer…',
  hears: 'It hears the booth’s computer…',
  answers: 'It answers…',
  waits: 'It has answered. Waiting for the booth’s computer…',
};

/**
 * The same introduction as `ConnectCode`'s, by sound: it hears the booth's code and says its own. The booth says its
 * code again until it hears an answer, and each time this page makes a new one. It closes once the page follows.
 */
export default function ConnectSound({
  host,
  onBack,
  onClose,
}: {
  host: StageHost;
  onBack: () => void;
  onClose: () => void;
}) {
  const meter = useRef<HTMLDivElement>(null);
  const [talk, setTalk] = useState<Talk>();
  const [now, setNow] = useState<keyof typeof SAYS>('asks');
  const [error, setError] = useState<string>();
  useEffect(() => {
    let gone = false;
    let answering = false;
    let mine: Talk | undefined;
    openTalk({
      onLevel: levelShower(() => meter.current),
      onHearing: (on) => !gone && !answering && setNow(on ? 'hears' : 'listens'),
      onCode: (code) => {
        // Another iPad's answer.
        if (code.to || gone || answering) return;
        answering = true;
        setNow('answers');
        void host.follow.answer(writeCode(code), true).then(async (a) => {
          if (gone) return;
          setError('error' in a ? a.error : undefined);
          if ('code' in a) await mine?.say(a.code);
          answering = false;
          if (!gone) setNow('code' in a ? 'waits' : 'listens');
        });
      },
    }).then(
      (t) => {
        if (gone) return t.stop();
        mine = t;
        setTalk(t);
        setNow('listens');
      },
      () => !gone && setError('This page cannot use the microphone. Allow it in the browser’s settings.'),
    );
    return () => {
      gone = true;
      mine?.stop();
    };
  }, [host]);
  return (
    <div
      className="connect"
      role="dialog"
      aria-label="Connect by sound"
      onPointerDown={(e) => e.stopPropagation()}
    >
      <h1>Connect by sound</h1>
      <p>
        Put this iPad beside the booth’s computer and turn its sound up. On the computer choose “By sound” and
        press “Start”.
      </p>
      {talk && (
        <div className="connect-check">
          <span>Microphone</span>
          <div
            ref={meter}
            className="sound-meter"
            role="meter"
            aria-label="Microphone"
            aria-valuemin={-100}
            aria-valuemax={0}
            aria-valuenow={-100}
          />
          <output />
          <button type="button" disabled={now === 'hears' || now === 'answers'} onClick={() => talk.test()}>
            Play a test sound
          </button>
        </div>
      )}
      {!(error && now === 'asks') && (
        <p role="status" data-sound={now}>
          {SAYS[now]}
        </p>
      )}
      <Asking host={host} />
      {error && <p role="alert">{error}</p>}
      <div className="connect-two">
        <button type="button" onClick={onBack}>
          Back
        </button>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
