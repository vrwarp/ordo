import { writeCode } from '@ordo/client/pairCode.ts';
import { levelShower } from '@ordo/client/soundLevel.ts';
import { openTalk, type Talk } from '@ordo/client/soundTalk.ts';
import { wakeSound } from '@ordo/client/soundWake.ts';
import { useEffect, useRef, useState } from 'react';
import { ipads } from '../../services/ipads.ts';
import { ipadName, useIpads } from '../../state/ipads.ts';

/** How often the code is said before it is given up. */
const TIMES = 6;
/** An iPad needs up to two seconds to make its answer, and half a one is heard before it is known for one. */
const ANSWER_MS = 5000;
/** Two that have heard each other are connected at once, or their network keeps them apart. */
const CONNECT_MS = 15_000;

const SAYS = {
  asks: 'Allow the microphone, if the browser asks.',
  ready: 'Does the bar move when you speak, and do you hear the test sound? Then press Start.',
  says: 'It says its code…',
  listens: 'Listening for the iPad…',
  hears: 'It hears the iPad…',
  connects: 'Heard. Connecting…',
  met: '',
  silent: 'No iPad answered. Bring the two closer together, turn both up, or use the code.',
  person: 'It is there. May it follow? Answer above.',
  refused: '',
  apart: 'The two heard each other, but could not connect. Are both on the same Wi-Fi?',
  deaf: 'Booth cannot use the microphone. Allow it in the browser’s settings, then try again.',
};
type Now = keyof typeof SAYS;
/** Nothing is under way. */
const IDLE: Partial<Record<Now, string>> = {
  ready: 'Start',
  met: 'Next iPad',
  silent: 'Try again',
  apart: 'Try again',
  refused: 'Next iPad',
  deaf: 'Try again',
};

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What was heard since the last start. */
type Heard = { hearing: boolean; accepted: boolean; running: boolean; gone: boolean };

/** Introduces an iPad by sound: this computer says its code until one answers. One iPad at a time. */
export default function IpadSound({ onBack }: { onBack: () => void }) {
  const [round, setRound] = useState(0);
  const [now, setNow] = useState<Now>('asks');
  const [talk, setTalk] = useState<Talk>();
  const meter = useRef<HTMLDivElement>(null);
  const heard = useRef<Heard>(undefined);
  const error = useIpads((s) => s.codeError);
  const met = useIpads((s) => (s.met ? s.known[s.met] : undefined));

  // biome-ignore lint/correctness/useExhaustiveDependencies: `round` asks for the microphone again.
  useEffect(() => {
    const h: Heard = { hearing: false, accepted: false, running: false, gone: false };
    heard.current = h;
    let mine: Talk | undefined;
    setNow('asks');
    openTalk({
      onLevel: levelShower(() => meter.current),
      onHearing: (on) => {
        h.hearing = on;
        if (h.running && !h.accepted && !h.gone) setNow(on ? 'hears' : 'listens');
      },
      onCode: (code) => {
        if (h.running)
          void ipads()
            ?.read(writeCode(code))
            .then((ok) => {
              h.accepted ||= ok;
            });
      },
    }).then(
      (t) => {
        if (h.gone) return t.stop();
        mine = t;
        setTalk(t);
        setNow('ready');
      },
      () => !h.gone && setNow('deaf'),
    );
    return () => {
      h.gone = true;
      mine?.stop();
      setTalk(undefined);
      ipads()?.hideCode();
    };
  }, [round]);

  const start = async (t: Talk, h: Heard) => {
    if (h.running) return;
    h.running = true;
    h.accepted = false;
    const show = (n: Now) => !h.gone && setNow(n);
    const run = async (): Promise<Now> => {
      show('says');
      ipads()?.hideCode();
      await ipads()?.showCode();
      for (let i = 0; i < TIMES && !h.gone && !h.accepted; i++) {
        const code = useIpads.getState().code;
        show('says');
        if (code) await t.say(code);
        show('listens');
        for (let ms = 0; (ms < ANSWER_MS || h.hearing) && !h.gone && !h.accepted; ms += 100) await wait(100);
        // What was heard to the end is read a moment later.
        if (!h.gone && !h.accepted) await wait(200);
      }
      if (!h.accepted) return 'silent';
      show('connects');
      for (let ms = 0; ms < CONNECT_MS && !h.gone; ms += 100) {
        const s = useIpads.getState();
        if (s.met) return 'met';
        if (s.codeError) return 'refused';
        await wait(100);
        if (!s.asking) continue;
        show('person');
        ms = 0;
      }
      return 'apart';
    };
    const end = await run();
    h.running = false;
    // Gone while the code was made: nobody else takes it back.
    if (h.gone) ipads()?.hideCode();
    show(end);
  };

  const go = IDLE[now];
  return (
    <div className="ipad-code" data-ipad-sounds={now}>
      <p>
        Put the iPad beside this computer, turn both up, and choose <b>By sound</b> on the iPad. Each says a
        code that takes about five seconds. It comes out of whatever this computer plays through, so not
        during a service.
      </p>
      {talk && (
        <div className="ipad-check">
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
          <output className="muted" />
          <button type="button" disabled={!go} onClick={() => talk.test()}>
            Play a test sound
          </button>
        </div>
      )}
      <p role={now === 'silent' || now === 'apart' || now === 'deaf' ? 'alert' : 'status'}>
        {now === 'met' && met ? `${ipadName(met)} follows this computer.` : SAYS[now]}
      </p>
      {error && now !== 'met' && <p role="alert">{error}</p>}
      <div className="ipad-how">
        {go && (
          <button
            type="button"
            className="primary"
            data-ipad-start
            onClick={() => {
              wakeSound();
              if (talk && heard.current) void start(talk, heard.current);
              else setRound((r) => r + 1);
            }}
          >
            {go}
          </button>
        )}
        <button type="button" className="ghost" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  );
}
