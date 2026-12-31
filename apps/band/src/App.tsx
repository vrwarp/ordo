import { DEMO } from '@ordo/client';
import { installHistoryTracker, pushHistoryLayer } from '@ordo/client/historyLayers.ts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChartPage, forgetPlace, picked, lastPlace, type Open } from './Chart.tsx';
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

export function App() {
  const b = useBand();
  const [trail, setTrail] = useState<Place[]>([]);
  const place: Place = trail[trail.length - 1] ?? 'set';
  const [set, setSet] = useState<string>();
  const [open, setOpen] = useState<Open>();
  const [said, setSaid] = useState<string>();
  const opened = useRef(open);
  opened.current = open;
  const go: Go = useCallback((p) => {
    setTrail((t) => (p === 'set' ? [] : t[t.length - 1] === p ? t : [...t, p]));
  }, []);
  const back = useCallback(() => {
    setTrail((t) => t.slice(0, -1));
  }, []);
  const onOpen = useCallback((o: Open) => setOpen(o), []);
  const closeChart = useCallback(() => {
    forgetPlace();
    setOpen(undefined);
    const { live, led } = band.now;
    // Somebody leads this set beside what the booth runs: it stays the one to go on with.
    if (led?.plan && opened.current?.plan === led.plan) setSet(led.plan);
    // The set of whoever plays now, also after somebody looked at another one.
    else if (live.from === 'service') setSet(undefined);
  }, []);
  const toSet = useCallback(() => {
    closeChart();
    setTrail([]);
  }, [closeChart]);

  // Keep browser history in sync with the sub-page trail and open chart so native Back
  // steps back along the exact path (Sheet -> Chart -> Find -> More -> Set).
  useEffect(() => {
    installHistoryTracker();
  }, []);
  const trailReleases = useRef<(() => void)[]>([]);
  useEffect(() => {
    const rels = trailReleases.current;
    while (rels.length < trail.length) {
      rels.push(pushHistoryLayer(() => setTrail((t) => t.slice(0, -1))));
    }
    while (rels.length > trail.length) {
      rels.pop()?.();
    }
  }, [trail.length]);
  useEffect(
    () => () => {
      for (const rel of trailReleases.current.splice(0).reverse()) rel();
    },
    [],
  );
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
        setTrail([]);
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
  if (open) return <ChartPage open={open} onOpen={onOpen} onSet={toSet} />;
  if (!b.me && !b.now.live.items.length)
    return (
      <>
        <Welcome />
        {said && (
          <div className="say bad" role="alert">
            <p>{said}</p>
          </div>
        )}
      </>
    );
  if (toAsk()) return <First />;
  switch (place) {
    case 'ready':
      return <Ready plan={plan} onBack={back} />;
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
            setTrail([]);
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
      />
    </>
  );
}
