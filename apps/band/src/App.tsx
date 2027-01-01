import { DEMO } from '@ordo/client';
import { installHistoryTracker, pushHistoryLayer } from '@ordo/client/historyLayers.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChartPage, forgetPlace, holdPlace, picked, lastPlace, type Open } from './Chart.tsx';
import {
  Codes,
  Crew,
  Find,
  First,
  HomeHint,
  toAsk,
  Mine,
  More,
  openCode,
  Paper,
  Ready,
  Sets,
  Tried,
  Welcome,
} from './pages.tsx';
import { SetPage } from './SetPage.tsx';
import { band, useBand } from './store.ts';

export type Place =
  | 'set'
  | 'ready'
  | 'more'
  | 'mine'
  | 'find'
  | 'sets'
  | 'crew'
  | 'guest'
  | 'spare'
  | 'shared'
  | 'tried'
  | 'paper';
export type Go = (p: Place) => void;

/** Where somebody was who went to sign in: the song that was open keeps its own place (`holdPlace`). */
const CAME = 'ordo.band.came';
const came = JSON.parse(sessionStorage.getItem(CAME) ?? '{}') as { set?: string; place?: Place };
sessionStorage.removeItem(CAME);

export function App() {
  const b = useBand();
  const [place, setPlace] = useState<Place>(came.place ?? 'set');
  const [set, setSet] = useState(came.set);
  const [open, setOpen] = useState<Open>();
  const [said, setSaid] = useState<string>();
  const opened = useRef(open);
  opened.current = open;
  const go: Go = setPlace;
  const back = useCallback(() => setPlace('set'), []);
  const onOpen = useCallback((o: Open) => setOpen(o), []);
  const closeChart = useCallback(() => {
    forgetPlace();
    setOpen(undefined);
    const { live, led } = band.now;
    // Somebody leads this set beside what the booth runs: it stays the one to go on with.
    const plan = opened.current?.plan;
    if (led?.plan && plan === led.plan) setSet(led.plan);
    // The set of whoever plays now, also after somebody looked at another one.
    else if (live.from === 'service') setSet(undefined);
    // The way back to the band may have opened a song of another set than the one looked at before.
    else if (plan) setSet((was) => (((was && band.planOf(was)) || band.next())?.id === plan ? was : plan));
  }, []);
  const toSet = useCallback(() => {
    closeChart();
    setPlace('set');
  }, [closeChart]);
  const signIn = () => {
    if (open) holdPlace(open);
    sessionStorage.setItem(CAME, JSON.stringify({ set: open?.plan ?? set, place }));
    location.assign('../?then=band');
  };

  // Keep browser history in sync with sub-pages and open charts so native Back
  // unwinds Sheet -> Chart -> sub-page -> Set without leaving the Band app.
  useEffect(() => {
    installHistoryTracker();
  }, []);
  const inSubPage = place !== 'set';
  useEffect(() => {
    if (!inSubPage) return;
    return pushHistoryLayer(() => setPlace('set'));
  }, [inSubPage]);
  const chartOpen = !!open;
  useEffect(() => {
    if (!chartOpen) return;
    return pushHistoryLayer(() => closeChart());
  }, [chartOpen, closeChart]);

  useEffect(() => {
    const read = () => {
      const h = new URLSearchParams(location.hash.slice(1));
      const code = h.get('code');
      if (code) void openCode(code).catch((e) => setSaid(e instanceof Error ? e.message : String(e)));
      const s = h.get('set');
      if (s) {
        setSet(s);
        setOpen(undefined);
        setPlace('set');
      }
    };
    read();
    addEventListener('hashchange', read);
    // A notification was touched while ordo is open (NEWS-5).
    const told = (e: MessageEvent) => {
      const to = (e.data as { open?: string } | null)?.open;
      if (to) location.hash = new URL(to).hash;
    };
    navigator.serviceWorker?.addEventListener('message', told);
    return () => {
      removeEventListener('hashchange', read);
      navigator.serviceWorker?.removeEventListener('message', told);
    };
  }, []);
  // Where one was, after a crash or a look at something else (TURN-6).
  const ready = b.ready;
  useEffect(() => {
    if (!ready || location.hash) return;
    const l = lastPlace();
    if (l && (l.song || (l.plan && band.planOf(l.plan)))) setOpen(l);
  }, [ready]);
  useEffect(() => {
    b.askForSongs();
  });

  if (!b.ready) return <div className="page" />;
  const plan = (set && b.planOf(set)) || b.next();
  if (open) return <ChartPage open={open} onOpen={onOpen} onSet={toSet} onSignIn={signIn} />;
  if (!b.me && !b.now.live.items.length)
    return (
      <>
        <Welcome />
        {said && (
          <div className="says">
            <div className="say bad" role="alert">
              <p>{said}</p>
            </div>
          </div>
        )}
      </>
    );
  if (toAsk()) return <First />;
  switch (place) {
    case 'ready':
      return <Ready plan={plan} onBack={back} onSignIn={signIn} />;
    case 'more':
      return <More plan={plan} go={go} onBack={back} />;
    case 'mine':
      return <Mine onBack={back} />;
    case 'find':
      return <Find onBack={back} onOpen={onOpen} />;
    case 'sets':
      return (
        <Sets
          current={plan?.id}
          onBack={back}
          onSet={(id) => {
            setSet(id);
            setPlace('set');
          }}
        />
      );
    case 'tried':
      return <Tried onBack={back} />;
    case 'spare':
    case 'shared':
      return <Codes kind={place} plan={plan} onBack={back} />;
    case 'crew':
      if (plan) return <Crew plan={plan} onBack={back} />;
      break;
    case 'guest':
      if (plan) return <Codes kind="guest" plan={plan} onBack={back} />;
      break;
    case 'paper':
      if (plan) return <Paper plan={plan} onBack={back} />;
      break;
  }
  if (!plan)
    return (
      <div className="page mid">
        <h2>There is no set to come</h2>
        <p>As soon as somebody plans the next one, it is here by itself.</p>
        <div className="row">
          <button type="button" className="bt" onClick={() => go('sets')}>
            Other sets
          </button>
          <button type="button" className="bt" onClick={() => go('find')}>
            Find any song
          </button>
          <button type="button" className="bt" onClick={() => go('more')}>
            More
          </button>
        </div>
        {DEMO && <p className="soft">In the demo, give a plan in Booth a date.</p>}
      </div>
    );
  return (
    <>
      <HomeHint />
      <SetPage
        plan={plan}
        onOpen={(o) => {
          picked(o);
          onOpen(o);
        }}
        go={go}
        onSignIn={signIn}
      />
    </>
  );
}
