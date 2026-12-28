import { type ComponentType, useEffect, useState } from 'react';
import { isApp } from './device.ts';
import { asText, forgetAll, put, type TestId, titleOf, useJournal } from './journal.ts';
import { WORD } from './parts.tsx';
import { Follow } from './tests-follow.tsx';
import { Pdf, pdfWasCut } from './tests-pdf.tsx';
import { About, Home, Notify, Offline, Pedal, Read, ScreenOn, Sleep } from './tests-solo.tsx';

const TESTS: { id: TestId; page: ComponentType; takes: string }[] = [
  { id: 'home', page: Home, takes: '2 minutes. Begin here' },
  { id: 'pedal', page: Pedal, takes: '3 minutes for each pedal' },
  { id: 'offline', page: Offline, takes: '3 minutes, and again after a day and a week' },
  { id: 'read', page: Read, takes: '2 minutes, on the stage' },
  { id: 'notify', page: Notify, takes: '1 minute' },
  { id: 'follow', page: Follow, takes: '15 minutes, with two devices or more' },
  { id: 'sleep', page: Sleep, takes: '30 minutes, alone' },
  { id: 'pdf', page: Pdf, takes: '90 minutes, alone' },
  { id: 'awake', page: ScreenOn, takes: '90 minutes, alone' },
];

export const PLACE = 'ipad-test-place';

function Results() {
  const k = useJournal();
  const [said, setSaid] = useState('');
  const text = asText(k);
  return (
    <main>
      <a className="back" href="#">
        All tests
      </a>
      <h1>Results</h1>
      <p className="why">They are on this iPad only. Send them from here, for each iPad.</p>
      <div className="row">
        {'share' in navigator && (
          <button
            type="button"
            onClick={() => void navigator.share({ title: 'ordo iPad test', text }).catch(() => undefined)}
          >
            Send
          </button>
        )}
        <button
          type="button"
          onClick={() =>
            navigator.clipboard.writeText(text).then(
              () => setSaid('Copied.'),
              () => setSaid('Not copied. Select the text below instead.'),
            )
          }
        >
          Copy
        </button>
        <button
          type="button"
          className="quiet"
          onClick={() => confirm('Delete all results on this iPad?') && forgetAll()}
        >
          Delete all
        </button>
        <span>{said}</span>
      </div>
      <pre data-results>{text}</pre>
    </main>
  );
}

function Menu() {
  const { results } = useJournal();
  return (
    <main>
      <h1>ordo iPad test</h1>
      <p className="why">
        Before ordo shows charts on the band’s iPads: does what it relies on work on yours? Nothing here
        touches the church’s ordo, and nothing leaves this iPad unless you send it.
      </p>
      {!isApp() && (
        <p className="big">
          You are in the browser. Begin with the first test: it puts this page on the Home Screen.
        </p>
      )}
      <About />
      <ul className="tests">
        {TESTS.map((t) => {
          const last = results[t.id]?.at(-1);
          return (
            <li key={t.id}>
              <a href={`#${t.id}`}>
                <b>{titleOf(t.id)}</b>
                <span>{t.takes}</span>
                <em data-verdict={last?.verdict ?? 'none'}>{last ? WORD[last.verdict] : 'Not tried'}</em>
              </a>
            </li>
          );
        })}
      </ul>
      <a className="button" href="#results">
        Results
      </a>
    </main>
  );
}

export function App() {
  const [place, setPlace] = useState(() => location.hash.slice(1) || (pdfWasCut() ? 'pdf' : ''));
  useEffect(() => {
    const go = () => {
      setPlace(location.hash.slice(1));
      scrollTo(0, 0);
    };
    addEventListener('hashchange', go);
    return () => removeEventListener('hashchange', go);
  }, []);
  useEffect(() => put(PLACE, place), [place]);
  if (place === 'results') return <Results />;
  const T = TESTS.find((t) => t.id === place)?.page;
  return T ? <T /> : <Menu />;
}
