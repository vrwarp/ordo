import { WhichRoom } from './SetPage.tsx';
import {
  type BandPlan,
  type BandSong,
  capoShapes,
  hasChords,
  keyAt,
  keyBy,
  keyName,
  keyOfStep,
  parseKey,
  type PlannedSong,
  sameKey,
  type SongPdf,
  type Step,
  stepSeconds,
  stepsBetween,
  stepsOf,
} from '@ordo/domain';
import {
  Component,
  type CSSProperties,
  type ReactNode,
  type TouchList,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import { bandItem, leaders, nextSongAfter, placeFor, songAt, type With } from './follow.ts';
import { keyAtSection, keysOfSteps, startsOf } from './keys.ts';
import { keyOf, Lines } from './Lines.tsx';
import { marksOf, PdfPages, type Turner } from './Pdf.tsx';
import { isPlain, startFully } from './plain.ts';
import { KeySheet, NoteSheet, OrderSheet, TempoSheet, ViewSheet, WhoSheet } from './sheets.tsx';
import { band, useBand } from './store.ts';
import { dayText, Say, when } from './ui.tsx';
import { stayOn, wakeRefused, wakeSubscribe } from './wake.ts';

export type Open = { plan?: string; item?: string; song?: string; key?: string };
type SheetName = 'key' | 'tempo' | 'order' | 'who' | 'view' | { note: number };

const PALM = 45;
const TAP_MS = 400;

/** Which way a key turns (TURN-2): 0 is a key that turns nothing, undefined one that is for the browser, a field or a button. */
export function turnOf(e: KeyboardEvent): 1 | -1 | 0 | undefined {
  const t = e.target as HTMLElement | null;
  if (e.metaKey || e.ctrlKey || e.altKey || t?.closest('input,textarea,select,dialog')) return undefined;
  if ((e.key === ' ' || e.key === 'Enter') && t?.closest('button')) return undefined;
  if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) return 1;
  if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) return -1;
  return e.shiftKey || /^(Tab|F\d+|CapsLock|AltGraph)$/.test(e.key) ? undefined : 0;
}

/** The notes that stand at one place of the order. */
export function notesAt(s: PlannedSong, st: Step, plan: string | undefined) {
  return band
    .list('note')
    .filter(
      ({ data: n }) =>
        n.song === s.song &&
        n.section === st.section &&
        (!n.nth || n.nth === st.nth) &&
        (!n.plan || n.plan === plan),
    );
}
/** Notes whose section is no longer there: they stand at the first place, marked (NOTE-2). */
const lostNotes = (s: PlannedSong, plan: string | undefined) => {
  const has = new Set(s.sections.map((x) => x.id));
  return band
    .list('note')
    .filter(({ data: n }) => n.song === s.song && !has.has(n.section) && (!n.plan || n.plan === plan));
};

/** Reads the open song in another key by itself until it is closed: for a recording (PRAC-1), or a lift nobody planned. */
export type Alone = {
  shift: number;
  own?: boolean;
  why?: 'recording';
  /** Practice: how many words are hidden, and one section again and again. */
  hide?: number;
  loop?: boolean;
  /** From this song into the next one. */
  into?: boolean;
};

export function ChartPage(p: {
  open: Open;
  onOpen: (o: Open) => void;
  onSet: () => void;
  onSignIn: () => void;
}) {
  const b = useBand();
  const plan = p.open.plan ? b.planOf(p.open.plan) : undefined;
  const lone = p.open.song ? b.songs.get(p.open.song) : undefined;
  const alone = useMemo(() => (lone ? loneOf(lone, p.open.key) : undefined), [lone, p.open.key]);
  const all = plan ? b.songsOf(plan) : [];
  const now = all.find((s) => s.item === p.open.item) ?? alone;
  const was = useRef<PlannedSong[]>([]);
  // Left out: one goes past it (LIVE-3), unless it is the one that is open.
  const list = all.filter((x) => !x.skipped || x.item === p.open.item);
  if (list.length !== was.current.length || list.some((x, i) => x !== was.current[i])) was.current = list;
  const songs = was.current;
  // What is on the screen stays there whatever becomes of the set (ALL-1).
  const kept = useRef<PlannedSong>(undefined);
  if (now) kept.current = now;
  const s = now ?? kept.current;
  useEffect(() => {
    if (!s) return;
    b.open.add(s.song);
    return () => void b.open.delete(s.song);
  }, [b, s?.song, s]);
  useEffect(() => {
    if (!s && p.open.song) b.want(p.open.song, 0);
  }, [b, s, p.open.song]);
  if (!s)
    return (
      <div className="page mid">
        <h2>This song is not on this iPad</h2>
        <p>
          {b.net === 'ok' ? 'It may have been taken out.' : 'It is fetched as soon as there is a connection.'}
        </p>
        <button type="button" className="bt go" onClick={p.onSet}>
          To the set
        </button>
      </div>
    );
  return (
    <SongSafe key={s.item + s.song} s={s} onSet={p.onSet}>
      <OneSong
        s={s}
        gone={!now}
        plan={plan}
        songs={songs}
        onOpen={p.onOpen}
        onSet={p.onSet}
        onSignIn={p.onSignIn}
      />
    </SongSafe>
  );
}

/** A song that makes the page fail opens as plain text, and the others are not touched by it (TURN-7). */
class SongSafe extends Component<
  { s: PlannedSong; onSet: () => void; children: ReactNode },
  { bad: boolean }
> {
  override state = { bad: false };
  static getDerivedStateFromError() {
    return { bad: true };
  }
  override render() {
    if (!this.state.bad) return this.props.children;
    const { s } = this.props;
    return (
      <div className="page" data-plain={s.title}>
        <header>
          <button type="button" className="bt" onClick={this.props.onSet}>
            ☰ Set
          </button>
          <div className="tt">
            <h1>{s.title}</h1>
            <small>{s.key} · This song could only be opened as plain text</small>
          </div>
        </header>
        <pre>
          {s.sections.map((x) => `${x.label}\n${x.lines.map((l) => plainLine(l)).join('\n')}`).join('\n\n')}
        </pre>
      </div>
    );
  }
}
const plainLine = (l: PlannedSong['sections'][number]['lines'][number]): string => {
  try {
    return l.chords.reduceRight((t, c) => `${t.slice(0, c.at)}[${c.c}]${t.slice(c.at)}`, l.text);
  } catch {
    return l?.text ?? '';
  }
};
const loneOf = (song: BandSong, key?: string): PlannedSong => ({
  item: song.id,
  song: song.id,
  rev: song.rev,
  title: song.title,
  ...(song.author ? { author: song.author } : {}),
  ...((key ?? song.key) ? { key: key ?? song.key } : {}),
  ...(key && key !== song.key && song.key ? { usual: song.key } : {}),
  ...(song.tempo ? { tempo: song.tempo } : {}),
  ...(song.time ? { time: song.time } : {}),
  sections: song.sections,
  steps: stepsOf(song.orders[0]?.sections ?? song.sections.map((x) => x.id)),
  ownOrder: false,
});

/** Whom the band's page goes with, across songs: it lasts longer than one chart. */
const going: {
  away: boolean /** The song the band was at then. */;
  from?: string;
  lead?: string;
  notLead?: string;
  notBooth?: string;
  /** The end of the sign-in they have been told of. */
  notSignIn?: number;
} = { away: false };
/** Which of the two it goes with. Who goes with somebody of the band, or leads, is not moved over to the booth without a touch (W14.c). */
function whom({ service, lead }: ReturnType<typeof leaders>): With | undefined {
  const theirs = !!lead && (going.lead === lead.run || band.leading());
  if (service && going.notBooth !== service.run && !(theirs && going.notBooth === undefined)) return service;
  return theirs ? lead : lead ? undefined : service;
}
/** A song somebody picks from the set: another one than the band's is a look ahead, and the band's own is the way back (W26). */
export function picked(o: Open): void {
  const { live, led } = band.now;
  const at = (going.lead && going.lead === led?.run ? led.pos : undefined) ?? live.pos;
  if (!at || !o.item || band.leading()) return;
  // Where there is no song, the one to come is where the band goes: to have it open is to follow.
  going.away = at.item !== o.item && songAt(live, at.item) !== o.item;
  going.from = at.item;
}
const PLACE = 'ordo.band.place';
export const lastPlace = (): (Open & { at: number; t: number }) | undefined => {
  try {
    const x = JSON.parse(localStorage.getItem(PLACE) ?? 'null');
    return x && Date.now() - x.t < 6 * 3600_000 ? x : undefined;
  } catch {
    return undefined;
  }
};
const keepPlace = (o: Open, at: number) => {
  try {
    localStorage.setItem(PLACE, JSON.stringify({ ...o, at, t: Date.now() }));
  } catch {
    // It is only for coming back.
  }
};
/** Signing in leads back to what is open now, however long ago it was opened. */
export const holdPlace = (o: Open) => {
  const l = JSON.parse(localStorage.getItem(PLACE) ?? 'null') as { at?: number } | null;
  keepPlace(o, l?.at ?? 0);
};
/** It went with the band when the page ended: opened again without the hub it knows of nobody, and says so (W30.g). */
const WENT = 'ordo.band.went';
const wentBefore = Date.now() - Number(localStorage.getItem(WENT) ?? 0) < 6 * 3600_000;
export const forgetPlace = () => localStorage.removeItem(PLACE);

function OneSong(p: {
  s: PlannedSong;
  gone: boolean;
  plan: BandPlan | undefined;
  songs: PlannedSong[];
  onOpen: (o: Open) => void;
  onSet: () => void;
  onSignIn: () => void;
}) {
  const b = useBand();
  const me = b.mine();
  const mine = b.doc('mine', p.s.song) ?? {};
  const song = b.songs.get(p.s.song);
  const planId = p.plan?.id;
  const guitar = me.instrument === 'guitar';

  // ---- what is shown: a new key for the song that is open waits for a touch in a service (ALL-5) ----
  // A song of no set goes with nobody: what the band plays is `out` there. Which room is ours is asked first.
  const around = !planId && b.askRoom().length ? {} : leaders(b, planId);
  const { lead } = around;
  const service = planId ? around.service : undefined;
  const strict = !!service && !service.rehearsal;
  const [held, setHeld] = useState<{ key?: string; mine: boolean }>();
  const shownKey = useRef(p.s.key);
  const woke = useRef(Date.now());
  if (p.s.key !== shownKey.current && !held) {
    const mineIt = !!b.now.live.said && b.saidHere(b.now.live.said);
    if (strict && !mineIt && document.visibilityState === 'visible' && Date.now() - woke.current > 1500)
      setHeld({ key: shownKey.current, mine: false });
    else shownKey.current = p.s.key;
  }
  useEffect(() => {
    const back = () => {
      woke.current = Date.now();
      if (document.visibilityState === 'visible') setHeld(undefined);
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  const showIt = () => {
    shownKey.current = p.s.key;
    setHeld(undefined);
  };
  const [alone, setAlone] = useState<Alone>({ shift: 0 });
  const playKey = held ? held.key : p.s.key;
  const s: PlannedSong = useMemo(
    () => (alone.own && song ? { ...p.s, steps: stepsOf(song.orders[0]?.sections ?? []) } : p.s),
    [alone.own, song, p.s],
  );
  const from = parseKey(p.s.usual ?? p.s.key);
  // A song without a key cannot be read in another one.
  const ownKey = from ? mine.read : undefined;
  const baseKey = ownKey ?? playKey;
  const readKey = baseKey && alone.shift ? keyBy(baseKey, alone.shift) : baseKey;
  const capo = me.instrument === 'two' || me.show === 'numbers' ? 0 : (mine.capo ?? 0);

  const tempo = mine.tempo ?? s.tempo;

  // ---- which paper ----
  const pdfs = song?.pdfs ?? [];
  const chords = !!song && hasChords(song);
  const pdf: SongPdf | undefined =
    mine.open === 'chart'
      ? undefined
      : (pdfs.find((x) => (x.first ?? x.id) === mine.open) ??
        (chords ? undefined : (pdfs.find((x) => sameKey(x.key, playKey)) ?? pdfs[0])));
  const [broken, setBroken] = useState(false);
  const paper = pdf && !broken ? pdf : undefined;

  // ---- whom it goes with ----
  const plain = isPlain();
  const [plainSaid, setPlainSaid] = useState(plain);
  const turns = plain ? 'me' : (me.turns ?? 'band');
  const withWho = planId ? whom(around) : undefined;
  const out = planId ? undefined : whom(around);
  const askBooth =
    !!service && !!lead && (going.lead === lead.run || b.leading()) && going.notBooth === undefined;
  const iLead = b.leading() && withWho?.kind === 'lead';
  const wasWith = useRef(withWho?.run);
  const [, redraw] = useState(0);
  const again = useCallback(() => redraw((n) => n + 1), []);
  const booth = (withWho ?? out)?.kind === 'service';
  const heard = b.hubLive || ((b.talk?.linked() ?? 0) > 0 && !(booth && b.now.far));
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    if (heard) return setQuiet(false);
    const t = setTimeout(() => setQuiet(true), 2000);
    return () => clearTimeout(t);
  }, [heard]);
  /** It lost the band: it hears nobody, and went with somebody. */
  const adrift = quiet && (!!withWho || !!out || wentBefore);
  const withSome = !!withWho;
  const nobody = heard && !b.now.live.from;
  useEffect(() => {
    if (withSome) localStorage.setItem(WENT, String(Date.now()));
    else if (nobody) localStorage.removeItem(WENT);
  }, [withSome, nobody]);
  const [stay, setStay] = useState(false);
  const away = going.away || stay;
  const following = !!withWho && turns !== 'me' && !away && !b.shaky;
  useEffect(() => {
    b.follows = following;
  }, [b, following]);

  // ---- where it is ----
  const [at, setAt] = useState(() => {
    const l = lastPlace();
    // A song of no set has only itself to be known by.
    return l && (l.item ?? l.song) === p.s.item && l.at < p.s.steps.length ? l.at : 0;
  });
  const [last, setLast] = useState<number>();
  const pos = withWho?.pos;
  // Where the band was when it was last heard is not where it is: adrift, the own place is the only one there is.
  const hereNow = !adrift && pos?.item === s.item;
  const own = !withWho || adrift;
  const bandAt = hereNow && pos ? placeFor(pos, s) : undefined;
  const outside =
    hereNow && pos?.section && !s.steps.some((x) => x.section === pos.section) ? pos.section : undefined;
  const turner = useRef<Turner>(undefined);
  const open: Open = useMemo(
    () => (planId ? { plan: planId, item: s.item } : { song: s.song, ...(s.key ? { key: s.key } : {}) }),
    [planId, s.item, s.song, s.key],
  );
  const go = useCallback((to: number, how: 'hand' | 'band') => {
    setAt((was) => {
      setLast(was);
      return to;
    });
    turner.current?.to(to, how);
  }, []);
  useEffect(() => {
    keepPlace(open, at);
  }, [open, at]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only where it was when the song, or another paper of it, was opened
  useEffect(() => {
    turner.current?.to(at, 'hand');
  }, [paper?.id]);

  const { onOpen } = p;
  const songsNow = p.songs;
  // The band goes on.
  const step = pos ? `${pos.item}|${pos.at}|${pos.section ?? ''}|${pos.blank ? 1 : 0}|${pos.n}` : '';
  const taken = useRef('');
  useEffect(() => {
    const now = `${step}|${bandAt}|${outside}`;
    if (!pos || !following || iLead || !step) {
      taken.current = '';
      return;
    }
    if (taken.current === now) return;
    taken.current = now;
    if (pos.item === s.item) {
      if (turns === 'band' && bandAt !== undefined) go(bandAt, 'band');
      else if (outside) turner.current?.toSection(outside);
      return;
    }
    const target = songsNow.some((x) => x.item === pos.item) ? pos.item : nextSongAfter(b.now.live, pos.item);
    if (target && target !== s.item) onOpen({ plan: planId!, item: target });
  }, [step, following, iLead, turns, bandAt, outside, s.item, planId, onOpen, go, b, songsNow, pos]);
  useEffect(() => {
    if (withWho?.run !== wasWith.current) {
      wasWith.current = withWho?.run;
      if (withWho) going.away = false;
    }
  }, [withWho]);

  // ---- turning ----
  const at_ = useRef(at);
  at_.current = at;
  const index = songsNow.findIndex((x) => x.item === s.item);
  const neighbour = useCallback(
    (by: 1 | -1) => {
      const n = songsNow[index + by];
      if (n) onOpen({ plan: planId!, item: n.item });
    },
    [songsNow, index, onOpen, planId],
  );
  const left = useCallback(() => {
    if (withWho && !iLead && turns !== 'me' && !going.away) {
      going.away = true;
      going.from = pos?.item;
      again();
    }
  }, [withWho, iLead, turns, again, pos?.item]);
  /** By hand, or by the pedal: it wins over the band until the person goes back (ALL-3). */
  const unmarked = !!paper && !marksOf(paper).marks.length;
  const turn = useCallback(
    (by: 1 | -1, within = false) => {
      band.shaky = false;
      if (iLead) {
        // The band stands where it is until the leader has read all of the section; of a PDF nobody marked, all of it.
        if (unmarked) return turner.current?.turn(by, false) === 'ok' ? undefined : neighbour(by);
        if (turner.current?.turn(by, true) === 'ok') return;
        const to = at_.current + by;
        if (to >= s.steps.length || to < 0) return neighbour(by);
        go(to, 'hand');
        band.go(s.item, to, s.steps[to]?.section);
        return;
      }
      const r = turner.current?.turn(by, within);
      if (within) {
        // No marks, no section to stay in: it turns as any page does.
        if (r === 'unknown') turner.current?.turn(by, false);
        return;
      }
      // Past the end is the next song, where the band is not yet.
      if (r === 'end' && !songsNow[index + by]) return;
      left();
      if (r === 'end') return neighbour(by);
      const seen = turner.current?.at();
      if (seen !== undefined) setAt(seen);
    },
    [iLead, unmarked, s.steps, s.item, go, neighbour, left, songsNow, index],
  );
  const jump = (to: number) => {
    go(to, 'hand');
    if (iLead) band.go(s.item, to, s.steps[to]?.section);
    else left();
  };
  const toBand = (w: With) => {
    const item = bandItem(b, w.plan, w.pos);
    if (!item) return p.onSet();
    // Whoever leads finds their own place again, and the others are not taken to the top.
    if (w.pos?.item === item) keepPlace({ plan: w.plan, item }, Math.max(0, w.pos.at));
    onOpen({ plan: w.plan, item });
  };
  const goOut = useRef<() => void>(undefined);
  goOut.current = out && (() => toBand(out));
  const back = useCallback(() => {
    going.away = false;
    band.shaky = false;
    setStay(false);
    band.talk?.wake();
    if (goOut.current) goOut.current();
    else again();
  }, [again]);
  useEffect(() => {
    if (iLead) band.go(s.item, at_.current, s.steps[at_.current]?.section);
  }, [iLead, s.item, s.steps]);

  useEffect(() => {
    const swap = me.pedal?.swap;
    const within = !!me.pedal?.within;
    const down = (e: KeyboardEvent) => {
      if (document.querySelector('dialog[open]')) return;
      const by = turnOf(e);
      if (!by) return;
      e.preventDefault();
      band.talk?.here(true);
      // Held down: back to the band (FOLL-7).
      if (e.repeat) return back();
      turn((swap ? -by : by) as 1 | -1, within);
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, [turn, back, me.pedal?.swap, me.pedal?.within]);

  const press = useRef<{ x: number; y: number; t: number; n: number }>(undefined);
  const fingers = useRef(0);

  // ---- the screen stays on, but not through a talk (TURN-3, FOLL-11) ----
  const talkNow =
    !!pos && !songsNow.some((x) => x.item === pos.item) && !!nextSongAfter(b.now.live, pos.item);
  useEffect(() => {
    void stayOn(!talkNow);
    return () => void stayOn(false);
  }, [talkNow]);
  const dark = useSyncExternalStore(wakeSubscribe, wakeRefused);

  // ---- it scrolls by itself (PRAC-5) ----
  const [rolling, setRolling] = useState(false);
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    if (!rolling) return;
    const secs = stepSeconds(tempo ? { ...s, tempo } : s, song?.seconds);
    let step = at_.current;
    let t: ReturnType<typeof setTimeout>;
    const next = () => {
      t = setTimeout(
        () => {
          if (!alone.loop && ++step >= s.steps.length) return setRolling(false);
          go(step, 'band');
          next();
        },
        ((secs[step] ?? 8) * 1000) / speed,
      );
    };
    next();
    return () => clearTimeout(t);
  }, [rolling, s, tempo, song?.seconds, go, speed, alone.loop]);

  // Practice ends when a service begins, and says so (W12.n).
  const practising =
    rolling || !!alone.hide || !!alone.loop || !!alone.own || !!alone.into || alone.why === 'recording';
  const serviceRun = service?.run;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, as the service begins
  useEffect(() => {
    if (!serviceRun || !practising) return;
    setRolling(false);
    setAlone({ shift: 0 });
    band.tell('The booth has begun: what you had set for practice is off.');
  }, [serviceRun]);

  // Two fingers make the letters larger, and the lines break anew (W8.d).
  const pinch = useRef<{ d: number; size: number; now: number }>(undefined);
  const [pinched, setPinched] = useState<number>();
  const apart = (t: TouchList) => Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);

  const [sheet, setSheet] = useState<SheetName>();
  const [flash, setFlash] = useState(false);
  const [dim, setDim] = useState(true);
  const [nudge, setNudge] = useState(true);
  // The key the band plays at this place: a song can go up on its way. Whoever turned by hand is at the section in
  // sight, but a PDF nobody marked knows none: the band's.
  const keyNow = keyOfStep(playKey, s.steps[following || unmarked ? (bandAt ?? at) : at]?.up ?? 0);
  const pdfOff = !!paper && !!keyNow && !sameKey(paper.key, keyNow);
  // "OK" is for these two keys: when the band changes again, it is said again.
  const pdfKeys = `${paper?.id}|${paper?.key}|${keyNow}`;
  const [pdfOk, setPdfOk] = useState<string>();
  useEffect(() => setPdfOk((was) => (was === pdfKeys ? was : undefined)), [pdfKeys]);

  // ---- the page ----
  const theme = me.theme ?? 'dark';
  const starts = useMemo(() => startsOf(s.sections, from), [s.sections, from]);
  const shownSteps = outside ? [...s.steps, { section: outside, nth: 1, of: 1, up: 0 }] : s.steps;
  const newSteps = useNewSteps(s.steps);
  const keys = keysOfSteps(s, shownSteps, readKey);
  // The key in force where one is: a song can go up on its way, and change key in its chart.
  const inKey = (key: string | undefined) =>
    keyAtSection(s, shownSteps[at]?.section, key, shownSteps[at]?.up);
  const keyHere = inKey(readKey);
  const capoReads = keyHere && capo ? keyName(keyAt(parseKey(keyHere) ?? parseKey('C')!, -capo)) : undefined;
  const lost = lostNotes(s, planId);
  const prevSong = index > 0 ? songsNow[index - 1] : undefined;
  const nextSong = index >= 0 ? songsNow[index + 1] : undefined;
  const strip = useInStrip(at, outside ? s.steps.length : bandAt);
  const outPlan = out && b.planOf(out.plan);
  const bandPos = out ? out.pos : pos;
  const bandSong =
    bandPos && bandPos.item !== s.item
      ? (outPlan ? b.songsOf(outPlan) : songsNow).find((x) => x.item === bandPos.item)
      : undefined;
  const [outFrom] = useState(out?.pos?.item);
  const bandSection = hereNow && bandAt !== undefined ? labelOf(s, bandAt) : undefined;
  const late = b.at && Date.now() - b.at > 12 * 3600_000 && !b.hubLive;
  const followLead = () => {
    going.lead = lead!.run;
    going.away = false;
    if (planId) again();
    else toBand(lead!);
  };
  const offerLead =
    !!lead && !b.leading() && going.lead !== lead.run && going.notLead !== lead.run && !around.service;
  const other = b.now.live.from === 'service' && b.now.live.plan !== planId && !!planId;
  const next = b.now.live.next;
  // Corrected in the library while it runs (LIVE-8): the booth can take it in.
  const [known, setKnown] = useState(0);
  const inService = service && b.now.live.items.find((x) => x.id === s.item)?.rev;
  const earlier = inService !== undefined && !!song && inService < song.rev && known !== song.rev;

  const pill: { cls: string; text: string; small?: string; act: () => void } = iLead
    ? { cls: 'lead', text: 'You lead', small: 'Touch to stop', act: () => b.stopLeading() }
    : adrift
      ? {
          cls: 'off',
          text: 'Not following',
          small: b.net === 'offline' || !navigator.onLine ? 'No network' : 'ordo is not in reach',
          act: () => setSheet('who'),
        }
      : withWho && b.shaky
        ? { cls: 'off', text: 'Shaky connection', small: 'Touch to follow', act: back }
        : out || (withWho && turns !== 'me' && away)
          ? { cls: 'off', text: 'Back to the band', small: bandSong?.title ?? bandSection ?? '', act: back }
          : withWho && turns === 'me'
            ? {
                cls: 'me',
                text: 'You turn',
                small: bandSong?.title ?? bandSection ?? '',
                act: () => setSheet('who'),
              }
            : withWho
              ? {
                  cls: 'on',
                  text: withWho.by ? `With ${withWho.by}` : 'With the band',
                  small: withWho.away
                    ? `${withWho.by} is away`
                    : withWho.rehearsal
                      ? 'Rehearsal'
                      : turns === 'song'
                        ? 'By the song'
                        : withWho.by
                          ? ''
                          : (b.rooms.find((r) => r.id === b.here)?.name ?? ''),
                  act: () => setSheet('who'),
                }
              : lead && !b.leading()
                ? { cls: '', text: `Follow ${lead.by}`, small: `${lead.by} leads`, act: followLead }
                : {
                    cls: '',
                    text: 'On your own',
                    small: planId && !b.me?.guest ? 'Touch to lead' : '',
                    act: () => setSheet('who'),
                  };

  const size = pinched ?? me.size ?? 1;
  const style = { '--size': size } as CSSProperties;
  // On a phone there is room for one.
  const narrow = useSyncExternalStore(narrowSubscribe, () => NARROW.matches);
  const cols = plain || narrow ? 1 : (me.columns ?? 1);
  return (
    <div
      className={`chart ${theme}${alone.hide ? ` hide${alone.hide}` : ''}`}
      data-song={s.title}
      data-at={at}
      data-following={following || undefined}
      style={style}
      onClick={(e) => {
        // A button that was pressed by hand does not keep Space and Enter: they turn the page. By key (`detail` 0) it does.
        const t = e.target as HTMLElement;
        if (e.detail > 0 && !t.closest('dialog')) t.closest<HTMLElement>('button')?.blur();
      }}
    >
      <header>
        <button type="button" className="bt set" onClick={p.onSet}>
          {p.plan ? '☰ Set' : '‹ Back'}
        </button>
        <div className="tt">
          <h1>{s.title}</h1>
          <small>
            {p.gone
              ? 'No longer in the set'
              : talkNow
                ? `After: ${b.now.live.items.find((x) => x.id === pos?.item)?.title || 'the talk'}`
                : [
                    s.leader && `${s.leader} leads`,
                    !tempo && s.time,
                    !chords && !paper ? 'Words only' : '',
                    late ? `Copy from ${when(b.at)}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
          </small>
        </div>
        {(!!tempo || !b.me?.guest) && (
          <button
            type="button"
            className={`bpm${flash && tempo ? ' beat' : ''}`}
            style={tempo ? ({ '--beat': `${60 / tempo}s` } as CSSProperties) : undefined}
            aria-label={tempo ? `Tempo ${tempo}` : 'Tempo? Tap to set'}
            onClick={() => setSheet('tempo')}
          >
            {tempo ?? '?'}
            <small>{mine.tempo ? 'Only you' : tempo ? (s.time ?? 'bpm') : 'Tap tempo'}</small>
          </button>
        )}
        <button
          type="button"
          className={`key${capo ? ' capo' : ''}${alone.shift || ownKey || pdfOff ? ' odd' : ''}`}
          onClick={() => setSheet('key')}
          aria-label={keyText(keyHere, capo, capoReads)}
          data-key={keyHere}
        >
          {capoReads ?? keyHere ?? '?'}
          <small>
            {capo
              ? `Capo ${capo} · ${ownKey ? `Band: ${inKey(playKey)}` : keyHere}`
              : alone.why === 'recording'
                ? 'Recording'
                : alone.shift
                  ? 'Only you'
                  : ownKey
                    ? `Band: ${inKey(playKey)}`
                    : readKey && !sameKey(keyHere, readKey)
                      ? `from ${readKey}`
                      : p.s.usual
                        ? `was ${p.s.usual}`
                        : 'Key'}
          </small>
        </button>
        <button
          type="button"
          className={`fo ${pill.cls}`}
          onClick={pill.act}
          data-follow={pill.cls || 'none'}
        >
          {pill.text}
          {pill.small && <small>{pill.small}</small>}
        </button>
        <button
          type="button"
          className="bt sun"
          aria-label={theme === 'dark' ? 'Light' : 'Dark'}
          onClick={() => b.setMe({ theme: theme === 'dark' ? 'light' : 'dark' })}
        >
          {theme === 'dark' ? (
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
            </svg>
          ) : (
            <svg
              viewBox="0 0 24 24"
              width="22"
              height="22"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </button>
        <button type="button" className="bt" aria-label="My chart" onClick={() => setSheet('view')}>
          Aa
        </button>
      </header>
      <nav aria-label="Order" ref={strip}>
        {s.steps.map((st, i) => (
          <button
            type="button"
            // biome-ignore lint/suspicious/noArrayIndexKey: a place of the order is known by its number
            key={i}
            className={[
              i === at && own && 'on',
              i === bandAt && 'on',
              i === at && !own && i !== bandAt && 'mine',
              newSteps.has(i) && 'new',
            ]
              .filter(Boolean)
              .join(' ')}
            aria-current={i === bandAt || undefined}
            aria-label={labelOf(s, i)}
            onClick={() => jump(i)}
          >
            {shortOf(s, i)}
            {i === bandAt && last !== undefined && s.steps[last]?.section === st.section && last !== i
              ? ' ↻'
              : ''}
          </button>
        ))}
        {outside && (
          <span className="out on">{s.sections.find((x) => x.id === outside)?.label ?? 'Other'}</span>
        )}
        <button
          type="button"
          className="ord"
          onClick={() => setSheet('order')}
          aria-label="Order for everyone"
        >
          Order
        </button>
      </nav>
      <main
        onTouchStart={(e) => {
          if (e.touches.length === 2 && !paper)
            pinch.current = { d: apart(e.touches), size: me.size ?? 1, now: me.size ?? 1 };
        }}
        onTouchMove={(e) => {
          const g = pinch.current;
          if (!g || e.touches.length !== 2) return;
          g.now = Math.min(3, Math.max(0.6, Math.round(((g.size * apart(e.touches)) / g.d) * 20) / 20));
          setPinched(g.now);
        }}
        onTouchEnd={() => {
          const g = pinch.current;
          pinch.current = undefined;
          setPinched(undefined);
          if (g && g.now !== g.size) b.setMe({ size: g.now });
        }}
        onPointerDown={(e) => {
          // The first of them: one that was let go beside the page is not down any more.
          if (e.isPrimary) fingers.current = 0;
          fingers.current++;
          press.current = { x: e.clientX, y: e.clientY, t: Date.now(), n: fingers.current };
          setRolling(false);
          band.talk?.here(true);
        }}
        onPointerCancel={() => {
          fingers.current = Math.max(0, fingers.current - 1);
          press.current = undefined;
        }}
        onPointerUp={(e) => {
          fingers.current = Math.max(0, fingers.current - 1);
          const d = press.current;
          press.current = undefined;
          if (!d || d.n > 1 || (e.target as HTMLElement).closest('button, .say')) return;
          // A hand that rests is wide, or stays, or comes with others (TURN-5).
          if (Date.now() - d.t > TAP_MS || Math.max(e.width, e.height) > PALM) return;
          if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 12) return;
          const r = e.currentTarget.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width;
          if (x < 0.2) turn(-1);
          else if (x > 0.8) turn(1);
        }}
      >
        {paper ? (
          <PdfPages
            key={paper.id}
            pdf={paper}
            steps={s.steps}
            sections={s.sections}
            half={!!me.half}
            turner={turner}
            song={s.song}
            guest={!!b.me?.guest}
            lead={iLead}
            onBroken={() => setBroken(true)}
            onAt={setAt}
            onHand={left}
          />
        ) : (
          <Flow
            turner={turner}
            cols={cols}
            layout={me.layout ?? 'pages'}
            print={`${size}|${cols}|${me.layout}|${me.show}|${me.brief}|${me.lang}|${me.folded}|${alone.into ? 1 : 0}|${s.steps.length}|${readKey}|${capo}`}
            onAt={setAt}
            onHand={left}
          >
            {s.note && <div className="setnote">{s.note}</div>}
            {lost.map(({ doc, data }) => (
              <div className="note bad" key={doc.id}>
                Was at {data.label ?? 'a section that is gone'}: {data.text}
                <button type="button" onClick={() => b.write('note', doc.id, undefined)}>
                  Delete it
                </button>
              </div>
            ))}
            {shownSteps.map((st, i) => {
              const sec = s.sections.find((x) => x.id === st.section);
              if (!sec) return null;
              const ns = notesAt(s, st, planId);
              const { key, at: here, by, other } = keys[i]!;
              const nowHere = i === bandAt || (i >= s.steps.length && !!outside);
              const wrong = b
                .list('wrong')
                .filter(({ data }) => data.song === s.song && data.section === sec.id);
              return (
                <section
                  // biome-ignore lint/suspicious/noArrayIndexKey: a place of the order is known by its number
                  key={i}
                  data-step={i}
                  data-section={sec.id}
                  className={nowHere || (own && i === at) ? 'now' : ''}
                >
                  <button type="button" className="h" onClick={() => setSheet({ note: i })}>
                    {sec.label}
                    {st.of > 1 && (
                      <small>
                        {' '}
                        {st.nth} of {st.of}
                      </small>
                    )}
                    {sec.band && <small> · band only</small>}
                    {by !== 0 && i < s.steps.length && (
                      <em className="up">
                        {by > 0 ? 'Up' : 'Down'} to {here}
                      </em>
                    )}
                    {/* Numbers are the same in every key. */}
                    {(by === 0 || i >= s.steps.length) && other && me.show === 'numbers' && (
                      <small> · in {here}</small>
                    )}
                  </button>
                  {me.folded && ns.length > 0 && <em className="dot">●</em>}
                  {!me.folded &&
                    ns.map(({ doc, data }) => (
                      <em
                        key={doc.id}
                        className={`note ${doc.who === 'me' ? 'me' : ''}${b.outbox.some((o) => o.id === doc.id) ? ' unsent' : ''}`}
                      >
                        {data.text}
                        {doc.who === 'all' && doc.by && doc.by !== b.me?.name && <small> {doc.by}</small>}
                        {b.outbox.some((o) => o.id === doc.id) && b.net !== 'ok' && (
                          <small> not sent yet</small>
                        )}
                      </em>
                    ))}
                  {wrong.length > 0 && (
                    <em className="note bad">
                      Wrong here{wrong[0]!.data.chord ? `: ${wrong[0]!.data.chord}` : ''}
                    </em>
                  )}
                  <Lines
                    section={sec}
                    from={from}
                    read={{
                      ...(keyOf(key) ? { key: keyOf(key)! } : {}),
                      capo,
                      as: me.show === 'numbers' ? 'numbers' : 'letters',
                    }}
                    {...(starts.get(sec.id) ? { began: starts.get(sec.id)! } : {})}
                    words={me.show === 'words'}
                    brief={!!me.brief}
                    lang={me.lang ?? 'both'}
                  />
                </section>
              );
            })}
            {nextSong && (
              <div className="nextup">
                Next: {nextSong.title} {nextSong.key && <b>{nextSong.key}</b>}
              </div>
            )}
            {alone.into && nextSong && <FirstOf s={nextSong} />}
          </Flow>
        )}
      </main>
      {/* One thing at a time: what the person has to know first. */}
      {plainSaid ? (
        <Say
          id="plain"
          acts={[
            ['OK', () => setPlainSaid(false)],
            ['Everything again', startFully],
          ]}
        >
          ordo was closed by the iPad twice, so it is kept simple: one column, and it does not follow the
          band. You turn.
        </Say>
      ) : held ? (
        <Say id="key" tone="loud" acts={[['Show it', showIt]]}>
          Now in {p.s.key} for everyone{b.now.live.said ? ` (${b.now.live.said.by})` : ''}
        </Say>
      ) : b.askRoom().length ? (
        <WhichRoom />
      ) : askBooth ? (
        <Say
          id="booth"
          acts={[
            [
              'Follow the booth',
              () => {
                delete going.lead;
                going.away = false;
                if (b.leading()) b.stopLeading();
                again();
              },
            ],
            [
              b.leading() ? 'Go on leading' : `Stay with ${lead!.by}`,
              () => {
                going.notBooth = service!.run;
                again();
              },
            ],
          ]}
        >
          The booth is running now.
        </Say>
      ) : offerLead && !b.notice ? (
        <Say
          id="lead"
          tone="ok"
          acts={[
            [`Follow ${lead!.by}`, followLead],
            [
              'Not now',
              () => {
                going.notLead = lead!.run;
                again();
              },
            ],
          ]}
        >
          {lead!.by} is leading
          {lead!.pos && lead!.pos.item === s.item && lead!.pos.at >= 0 ? `: ${labelOf(s, lead!.pos.at)}` : ''}
          .
        </Say>
      ) : bandSong && (out || (withWho && away)) && (out ? outFrom : going.from) !== bandPos?.item ? (
        <Say id="nextsong" tone="loud" acts={[['Go there', back]]}>
          The band is at {bandSong.title}
        </Say>
      ) : b.notice ? (
        <Say
          id="notice"
          tone={b.notice.tone ?? 'ok'}
          acts={[
            ...(b.notice.undo
              ? ([
                  [
                    b.notice.undo.label,
                    () => {
                      const u = b.notice?.undo;
                      b.quiet();
                      u?.run();
                    },
                  ],
                ] as const)
              : []),
            ['OK', () => b.quiet()],
          ]}
        >
          {b.notice.text}
        </Say>
      ) : pdfOff && pdfOk !== pdfKeys ? (
        <Say
          id="pdfkey"
          acts={[
            ...(chords
              ? ([
                  [`Chord chart in ${keyNow}`, () => b.write('mine', s.song, { ...mine, open: 'chart' })],
                ] as const)
              : []),
            ['OK', () => setPdfOk(pdfKeys)],
          ]}
        >
          PDF in {paper.key ?? 'an unknown key'}, we play in {keyNow}.
          {!chords && paper.key ? ` ${helpFor(paper.key, keyNow, guitar)}` : ''}
        </Say>
      ) : broken && nudge ? (
        <Say id="pdf" acts={[['OK', () => setNudge(false)]]}>
          “{pdf?.name}” does not open here. This is the chord chart.
        </Say>
      ) : b.net === 'gone' ? (
        <Say id="gone" tone="bad">
          Your access has ended. The chart stays until the service is over.
        </Say>
      ) : b.net === 'signin' && going.notSignIn !== (b.me?.until ?? 0) ? (
        <Say
          id="signin"
          acts={[
            ['Sign in', p.onSignIn],
            [
              'Not now',
              () => {
                going.notSignIn = b.me?.until ?? 0;
                again();
              },
            ],
          ]}
        >
          Your sign-in has ended. The chart stays, but a new key or order may not reach it.
        </Say>
      ) : dark && dim ? (
        <Say
          id="dark"
          acts={[
            ['Keep it on', () => void stayOn(true)],
            ['OK', () => setDim(false)],
          ]}
        >
          The iPad lets the screen go dark. Its battery may be low.
        </Say>
      ) : other && !stay ? (
        <Say
          id="other"
          acts={[
            ['Go there', p.onSet],
            ['Stay here', () => setStay(true)],
          ]}
        >
          The booth runs {b.now.live.name || 'another set'}.
        </Say>
      ) : next && !b.saidHere(next) && next.song !== s.song ? (
        <Say
          id="next"
          tone="ok"
          acts={[['Have a look', () => onOpen({ song: next.song, ...(next.key ? { key: next.key } : {}) })]]}
        >
          Next: {next.title}
          {next.key ? `, in ${next.key}` : ''}. From {next.by}.
        </Say>
      ) : earlier ? (
        <Say id="earlier" acts={[['OK', () => setKnown(song!.rev)]]}>
          The service has the earlier version of this song. The chart here is the newer one.
        </Say>
      ) : talkNow && !b.hubLive && !quiet ? (
        <Say id="talk">The hub is away. Leave ordo open during the talk, and it goes on following.</Say>
      ) : null}
      {sheet === 'key' && (
        <KeySheet
          s={{ ...p.s }}
          base={baseKey}
          here={inKey(baseKey)}
          capo={capo}
          plan={planId}
          alone={alone}
          onAlone={setAlone}
          onClose={() => setSheet(undefined)}
          quiet={adrift}
        />
      )}
      {sheet === 'tempo' && (
        <TempoSheet s={s} flash={flash} onFlash={setFlash} onClose={() => setSheet(undefined)} />
      )}
      {sheet === 'order' && (
        <OrderSheet s={p.s} plan={planId} at={bandAt} onClose={() => setSheet(undefined)} />
      )}
      {sheet === 'who' && (
        <WhoSheet
          plan={p.plan}
          withWho={withWho}
          stay={stay}
          onStay={(x) => {
            setStay(x);
            if (!x) back();
          }}
          onClose={() => setSheet(undefined)}
        />
      )}
      {sheet === 'view' && (
        <ViewSheet
          s={s}
          song={song}
          alone={alone}
          onAlone={setAlone}
          rolling={rolling}
          speed={speed}
          onSpeed={setSpeed}
          onRoll={(x) => {
            setRolling(x);
            setSheet(undefined);
          }}
          onClose={() => setSheet(undefined)}
        />
      )}
      {typeof sheet === 'object' && (
        <NoteSheet
          s={s}
          step={sheet.note}
          plan={planId}
          onHere={() => {
            jump(sheet.note);
            setSheet(undefined);
          }}
          onClose={() => setSheet(undefined)}
        />
      )}
      {prevSong && <span hidden data-prev={prevSong.title} />}
      {capo > 0 && capoNews(p.s, capo, mine.read, playKey)}
      {p.plan?.serviceDate && <span hidden>{dayText(p.plan.serviceDate)}</span>}
    </div>
  );
}

/** How the next song begins, below the end of this one: to practise the way from one into the other (PRAC-3). */
function FirstOf({ s }: { s: PlannedSong }) {
  const b = useBand();
  const me = b.mine();
  const sec = s.sections.find((x) => x.id === s.steps[0]?.section);
  const from = parseKey(s.usual ?? s.key);
  const key = keyOf(keyOfStep(b.doc('mine', s.song)?.read ?? s.key, s.steps[0]?.up ?? 0));
  if (!sec) return null;
  const began = startsOf(s.sections, from).get(sec.id);
  return (
    <section className="into" data-into={s.title}>
      <strong className="h">
        {s.title}: {sec.label}
      </strong>
      <Lines
        section={sec}
        from={from}
        read={{
          ...(key ? { key } : {}),
          capo: b.doc('mine', s.song)?.capo ?? 0,
          as: me.show === 'numbers' ? 'numbers' : 'letters',
        }}
        {...(began ? { began } : {})}
        words={me.show === 'words'}
        brief={!!me.brief}
      />
    </section>
  );
}

/** The capo after a new key: the chords are right for it, and a better one is offered (VIEW-3). */
function capoNews(s: PlannedSong, capo: number, read: string | undefined, key: string | undefined) {
  if (read || !key) return null;
  return <CapoNews key={`${s.song}${key}`} s={s} capo={capo} now={key} />;
}
const capoFor = new Map<string, string>();
function CapoNews({ s, capo, now }: { s: PlannedSong; capo: number; now: string }) {
  const [was] = useState(() => capoFor.get(s.song));
  const [done, setDone] = useState(false);
  useEffect(() => {
    capoFor.set(s.song, now);
  }, [s.song, now]);
  const k = parseKey(now);
  if (done || !k || was === undefined || sameKey(was, now)) return null;
  const mine = band.doc('mine', s.song) ?? {};
  const best = capoShapes(k)[0]!;
  const reads = keyName(keyAt(k, -capo));
  if (best.capo === capo) return null;
  const set = (c: number) => {
    const { capo: _c, ...rest } = mine;
    band.write('mine', s.song, c ? { ...rest, capo: c } : rest);
    setDone(true);
  };
  return (
    <Say
      id="capo"
      acts={[
        [best.capo ? `Capo ${best.capo}` : 'No capo', () => set(best.capo)],
        [`Keep capo ${capo}`, () => setDone(true)],
      ]}
    >
      {best.capo
        ? `The key is now ${now}. Capo ${capo} reads ${reads}. Capo ${best.capo} reads ${best.reads}.`
        : `The key is now ${now}. Take the capo off: you read ${best.reads}.`}
    </Say>
  );
}

const keyText = (key: string | undefined, capo: number, reads: string | undefined) =>
  !key ? 'No key' : capo ? `Key ${key}, capo ${capo}, you read ${reads}` : `Key ${key}`;
function helpFor(from: string, to: string, guitar: boolean): string {
  const [a, z] = [parseKey(from), parseKey(to)];
  if (!a || !z) return '';
  const up = stepsBetween(a, z);
  const by = up > 6 ? up - 12 : up;
  return guitar && up > 0 && up <= 7
    ? `Capo ${up} makes it right.`
    : `Keyboard: transpose ${by > 0 ? '+' : '−'}${Math.abs(by)}.`;
}
export const labelOf = (s: PlannedSong, i: number): string => {
  const st = s.steps[i];
  const l = s.sections.find((x) => x.id === st?.section)?.label ?? '';
  return st && st.of > 1 ? `${l}, ${st.nth} of ${st.of}` : l;
};
export const shortOf = (s: Pick<PlannedSong, 'steps' | 'sections'>, i: number): string => {
  const st = s.steps[i]!;
  const x = s.sections.find((q) => q.id === st.section);
  const by = st.up - (s.steps[i - 1]?.up ?? 0);
  return `${x?.short || x?.label || '?'}${by ? (by > 0 ? `+${by}` : by) : ''}`;
};

/** Which places of the order were not there before the last change of it (VIEW-5). */
function useNewSteps(steps: readonly Step[]): ReadonlySet<number> {
  const was = useRef(steps);
  const [fresh, setFresh] = useState<ReadonlySet<number>>(new Set());
  useEffect(() => {
    const old = was.current.map((x) => x.section);
    const now = steps.map((x) => x.section);
    was.current = steps;
    if (old.join() === now.join()) return;
    let a = 0;
    while (a < old.length && old[a] === now[a]) a++;
    let z = 0;
    while (z < old.length - a && z < now.length - a && old.at(-1 - z) === now.at(-1 - z)) z++;
    setFresh(new Set(Array.from({ length: now.length - a - z }, (_, i) => a + i)));
  }, [steps]);
  return fresh;
}

/** The strip of the order goes along, alone and only as the place becomes another: a hand that looks ahead in it is left alone. */
function useInStrip(at: number, bandAt: number | undefined) {
  const strip = useRef<HTMLElement>(null);
  const last = useRef(at);
  const show = useCallback((i = last.current) => {
    last.current = i;
    const [b, e] = [strip.current, strip.current?.children[i]];
    if (!b || !e) return;
    const [o, r] = [b.getBoundingClientRect(), e.getBoundingClientRect()];
    // With the one before and after it in sight, nothing moves.
    if (r.left - r.width < o.left || r.right + r.width > o.right)
      b.scrollLeft += (r.left + r.right - o.left - o.right) / 2;
  }, []);
  useLayoutEffect(() => show(at), [show, at]);
  useLayoutEffect(() => {
    if (bandAt !== undefined) show(bandAt);
  }, [show, bandAt]);
  useEffect(() => {
    const again = () => show();
    addEventListener('resize', again);
    return () => removeEventListener('resize', again);
  }, [show]);
  return strip;
}

const NARROW = matchMedia('(max-width: 700px)');
const narrowSubscribe = (f: () => void) => {
  NARROW.addEventListener('change', f);
  return () => NARROW.removeEventListener('change', f);
};

/** The sections as pages of columns, or as one long column. */
function Flow(p: {
  turner: { current: Turner | undefined };
  cols: number;
  layout: 'pages' | 'scroll';
  /** Another one: everything stands elsewhere now. */
  print: string;
  onAt: (i: number) => void;
  onHand: () => void;
  children: React.ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cur = useRef(0);
  const auto = useRef(0);
  const pages = p.layout === 'pages';
  const { onAt, onHand } = p;
  const el = (i: number) => box.current?.querySelector<HTMLElement>(`[data-step="${i}"]`);
  const step = () => {
    const b = box.current!;
    const gap = Number.parseFloat(getComputedStyle(b).columnGap) || 0;
    return pages ? (b.clientWidth + gap) / p.cols : b.clientHeight;
  };
  const move = (to: number, smooth = false) => {
    const b = box.current;
    if (!b) return;
    auto.current = Date.now();
    b.parentElement!.scrollTop = 0;
    b.scrollTo({ [pages ? 'left' : 'top']: Math.max(0, to), behavior: smooth ? 'smooth' : 'instant' });
  };
  const place = (e: HTMLElement) => {
    const b = box.current!;
    const r = (e.getClientRects()[0] ?? e.getBoundingClientRect()) as DOMRect;
    const o = b.getBoundingClientRect();
    return pages ? r.left - o.left + b.scrollLeft : r.top - o.top + b.scrollTop;
  };
  const end = (e: HTMLElement) => {
    const b = box.current!;
    const rs = e.getClientRects();
    const r = rs[rs.length - 1]!;
    const o = b.getBoundingClientRect();
    return pages ? r.right - o.left + b.scrollLeft : r.bottom - o.top + b.scrollTop;
  };
  const seen = () => {
    const b = box.current!;
    const all = [...b.querySelectorAll<HTMLElement>('[data-step]')];
    const x = pages ? b.scrollLeft : b.scrollTop + b.clientHeight * 0.05;
    let at = 0;
    for (const e of all)
      if (place(e) <= x + 4 || (pages && place(e) < x + step() / 2)) at = Number(e.dataset.step);
    // The first one that begins on this page, when one does.
    const first = all.find((e) => place(e) >= x - 4);
    return first && (!pages || place(first) < x + b.clientWidth) && place(first) - x < step() * 0.5
      ? Number(first.dataset.step)
      : at;
  };
  const show = (e: HTMLElement | null | undefined, how: 'hand' | 'band') => {
    const b = box.current;
    if (!b || !e) return;
    const size = pages ? b.clientWidth : b.clientHeight;
    const here = pages ? b.scrollLeft : b.scrollTop;
    const at = place(e);
    const next = el(Number(e.dataset.step) + 1);
    // It is in sight already, and so is what comes next: nothing moves.
    if (how === 'band' && at >= here - 2 && (next ? end(next) : end(e)) <= here + size + 2) {
      // Unless the page was pulled up from under a message, and it is above the edge.
      const m = b.parentElement!;
      const r = e.getClientRects()[0] ?? e.getBoundingClientRect();
      if (r.top < m.getBoundingClientRect().top) m.scrollTop = 0;
      return;
    }
    move(pages ? Math.floor((at + 4) / step()) * step() : at - size * 0.04, how === 'band' && !pages);
  };
  useLayoutEffect(() => {
    p.turner.current = {
      to: (i, how) => {
        cur.current = i;
        show(el(i), how);
      },
      toSection: (id) =>
        show(box.current?.querySelector<HTMLElement>(`[data-section="${CSS.escape(id)}"]`), 'band'),
      at: seen,
      turn: (by, within) => {
        const b = box.current;
        if (!b) return 'end';
        const here = pages ? b.scrollLeft : b.scrollTop;
        const size = pages ? b.clientWidth : b.clientHeight;
        // The song ends with its last section: what lies below only lets that one come to the top.
        const last = [...b.querySelectorAll<HTMLElement>('section')].at(-1);
        const max = last ? Math.max(0, end(last) - size) : 0;
        const e = el(cur.current);
        const far = pages ? step() * p.cols : size * 0.82;
        if (within) {
          if (!e) return 'end';
          const lo = Math.max(
            0,
            pages ? Math.floor((place(e) + 4) / step()) * step() : place(e) - size * 0.04,
          );
          if (by > 0 ? end(e) <= here + size + 4 : here <= lo + 4) return 'end';
          move(by > 0 ? Math.min(max, here + far) : Math.max(lo, here - far));
          return 'ok';
        }
        if (by > 0 ? here >= max - 4 : here <= 4) return 'end';
        move(by > 0 ? Math.min(max, here + far) : here - far);
        // Where the hand went is where it is now: a resize keeps to it.
        cur.current = seen();
        return 'ok';
      },
    };
    return () => {
      p.turner.current = undefined;
    };
  });
  // Larger letters, another key: the same section stays in sight.
  // biome-ignore lint/correctness/useExhaustiveDependencies: what `print` stands for
  useLayoutEffect(() => {
    show(el(cur.current), 'hand');
  }, [p.print]);
  // Only when the size or the letters change, never because something was drawn anew: that would undo a turn.
  const again = useRef(() => {});
  useLayoutEffect(() => {
    again.current = () => show(el(cur.current), 'hand');
  });
  useEffect(() => {
    const now = () => again.current();
    addEventListener('resize', now);
    void document.fonts?.ready.then(now);
    return () => removeEventListener('resize', now);
  }, []);
  return (
    <div
      ref={box}
      className={`flow ${p.layout}`}
      style={{ '--cols': p.cols } as CSSProperties}
      onScroll={() => {
        // Pulled up from under a message: the page it turned to begins at its top again.
        if (pages || Date.now() - auto.current < 900) box.current!.parentElement!.scrollTop = 0;
        if (Date.now() - auto.current < 900) return;
        cur.current = seen();
        onAt(cur.current);
        onHand();
      }}
    >
      {p.children}
    </div>
  );
}
