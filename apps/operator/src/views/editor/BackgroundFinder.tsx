import type { GeneratedSpec, Media } from '@ordo/domain';
import {
  type CSSProperties,
  type KeyboardEvent,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { DeckSwatchesSource } from '../../components/deckSwatches.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import {
  ahead,
  answer,
  askFor,
  because,
  begin,
  choose,
  finish,
  goOn,
  hasMore,
  ideaName,
  type Kept,
  likedWhen,
  look,
  moreLike,
  NEWEST,
  others,
  readLiked,
  readSearch,
  recipeKey,
  replace,
  type Search,
  setOf,
  THEME,
  type Vote,
  writeLiked,
  writeSearch,
} from '../../lib/finder.ts';
import { freeName, layerValue, type MixStart, mixName } from '../../lib/mixer.ts';
import { knownFits, searchFits, songFits } from '../../lib/meaning.ts';
import { type SongWords, songWords } from '../../lib/songWords.ts';
import { THEMES, type Theme } from '../../lib/themes.ts';
import { generatedBackground, STILL_FAILED } from '../../services/generated.ts';
import { useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import type { LargeState, Named } from '../../workers/finder.worker.ts';
import { useFinderPictures } from './finderPictures.ts';
import GeneratedMixer, { WORDS } from './GeneratedMixer.tsx';
import { paletteThumb } from './generatedThumbs.ts';

/** How many steps Back can take. */
const STEPS = 60;
/** After so many refused pictures in one set it is not the recipe: the rest stay as they are. */
const REFUSED = 3;
/** The second click of a double click comes sooner than this, and nobody has looked at the new picture yet. */
const DOUBLE_MS = 400;

const SAYS: Record<LargeState, string | undefined> = {
  waiting: 'Getting ready…',
  shown: undefined,
  failed: 'This computer cannot draw this one. Try another one.',
  webgl: STILL_FAILED.webgl,
  lost: 'The graphics card stopped drawing. Close this and open it again.',
};

/**
 * The steps of the search and the liked ones, for when the dialog is opened again. They are in the browser's storage
 * too, to be there after a reload; the browser may refuse that, and these are always there.
 */
let before: readonly Search[] | undefined;
let kept: readonly Kept[] | undefined;

/** The browser's storage; undefined when it has none or refuses it. */
function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Writes in a task of its own: React runs the effects of a click within the click, and the picture is waited for. */
const later = (write: () => void) => void setTimeout(write);

const newSeed = () => Math.floor(Math.random() * 2 ** 31);

const named = (spec: GeneratedSpec): Named => ({ key: recipeKey(spec), spec });

/** What a picture is made of, for who does not see it. */
const partsOf = (spec: GeneratedSpec) =>
  (['light', 'colors', 'shade', 'shape', 'symbol', 'dust'] as const)
    .map((layer) => layerValue(spec, layer))
    .filter((part) => part !== 'None')
    .join(', ');

/**
 * The finder (design/32 "Finding one"): five generated backgrounds, one of them large and moving, and two answers.
 * After the fifth the next five come, closer to what was liked. Its rules are lib/finder.ts, what it chooses from
 * lib/ideas.ts, what words mean lib/meaning.ts, the drawing workers/finder.worker.ts.
 */
export default function BackgroundFinder(props: Props) {
  const deck = useContext(DeckSwatchesSource)?.presentation;
  const [song] = useState(() => songWords(deck));
  const [fits, setFits] = useState(() => (song ? knownFits(song.verses) : undefined));
  const [ready, setReady] = useState(!song || !!fits);
  useEffect(() => {
    if (ready || !song) return;
    let open = true;
    void songFits(song.verses).then((f) => {
      if (!open) return;
      setFits(f);
      setReady(true);
    });
    return () => {
      open = false;
    };
  }, [ready, song]);
  if (ready) return <Finder {...props} song={song && { ...song, read: { ...song.read, fits } }} />;
  const wait = (
    <Dialog title="Find a background" width={1060} onClose={props.onClose}>
      <div className="finder">
        <div className="mixer-preview finder-reading" role="status">
          Reading the song…
        </div>
      </div>
    </Dialog>
  );
  return typeof document === 'undefined' ? wait : createPortal(wait, document.body);
}

type Props = {
  /** What was searched for in the picker. */
  theme?: Theme;
  onPick: (m: Media) => void;
  onClose: () => void;
};

function Finder(props: Props & { song: SongWords | undefined }) {
  const { song } = props;
  const media = useLibrary((s) => s.data.media);
  const motion = useLibrary((s) => s.data.settings.motion);
  const sung = song?.sung ?? [];
  const [steps, setSteps] = useState<readonly Search[]>(() => {
    kept ??= readLiked(storage());
    before ??= readSearch(storage());
    const liked = kept.map((k) => k.spec);
    const { theme } = props;
    const all = goOn(before, liked, newSeed(), { song: song?.id, read: song?.read, theme });
    const last = all.at(-1)!;
    return [...all, ...(theme && last.theme !== theme ? [choose(last, theme)] : [])].slice(-STEPS);
  });
  /** Where the search was left, if it went on with one of last time; until the next step. */
  const [resumed, setResumed] = useState(() =>
    steps.slice(-1).find((s) => s.rounds === before?.at(-1)?.rounds),
  );
  const [stored] = useState(() => new Map(kept?.map((k) => [recipeKey(k.spec), k.still])));
  const [calm] = useState(
    () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [adjusting, setAdjusting] = useState<MixStart>();
  /** All the liked ones are looked at. */
  const [seeing, setSeeing] = useState(false);
  const [busy, setBusy] = useState<'drawing' | 'saving'>();
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const search = steps.at(-1)!;
  const set = setOf(search);
  const show = useMemo(() => named(search.at), [search.at]);
  const place = set.findIndex((p) => recipeKey(p.spec) === show.key);
  const { now, earlier } = useMemo(() => likedWhen(search), [search]);
  const want = useMemo(() => {
    const set = setOf(search).map((p) => p.spec);
    const specs = [...(seeing ? [...now, ...earlier] : []), ...set, ...ahead(search)];
    const all = [...specs, ...search.liked.slice(0, NEWEST)].map(named).filter((n) => !stored.get(n.key));
    return [...new Map(all.map((n) => [n.key, n])).values()];
  }, [search, stored, seeing, now, earlier]);
  const { host, state, stills } = useFinderPictures({
    show,
    playing: !adjusting && !seeing && !calm && motion?.moving !== false,
    want,
  });
  const stillOf = (spec: GeneratedSpec) => {
    const key = recipeKey(spec);
    return stills.get(key) ?? stored.get(key);
  };

  useEffect(() => {
    before = steps;
    later(() => writeSearch(storage(), steps));
  }, [steps]);
  const liked = search.liked.map((spec): Kept => {
    const still = stillOf(spec);
    return still ? { spec, still } : { spec };
  });
  const drawn = liked.slice(0, NEWEST).filter((k) => k.still).length;
  useEffect(() => {
    kept = liked;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: written when one comes, goes or gets its still.
  useEffect(() => {
    later(() => writeLiked(storage(), liked));
  }, [search.liked, drawn]);

  /** When something was last pressed that brought another picture. */
  const came = useRef(-DOUBLE_MS);
  /** One step on; Back returns to the one before. */
  const go = (next: Search) => {
    came.current = performance.now();
    setResumed(undefined);
    setSteps((all) => [...all, next].slice(-STEPS));
  };
  /** Another look at the same step. */
  const put = (next: Search) => setSteps((all) => [...all.slice(0, -1), next]);
  const back = () => {
    if (steps.length < 2) return;
    setResumed(undefined);
    setSteps((all) => all.slice(0, -1));
  };
  /** Nobody answers a picture that is not there yet. */
  const say = (vote: Vote) => {
    if (state === 'shown') go(answer(search, vote));
  };
  const beside = (by: number) => {
    const p = set[Math.max(0, Math.min(set.length - 1, place + by))]!;
    put(look(search, p.spec));
  };

  const refused = useRef({ set: 0, count: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `set` and `put` are of this very search.
  useEffect(() => {
    if (refused.current.set !== search.rounds.length)
      refused.current = { set: search.rounds.length, count: 0 };
    const bad = set.find((p) => {
      const key = recipeKey(p.spec);
      return !p.vote && (stills.get(key) === null || (state === 'failed' && key === show.key));
    });
    if (!bad || refused.current.count >= REFUSED) return;
    refused.current.count++;
    put(replace(search, bad.spec));
  }, [search, show, stills, state]);

  // The button that had the focus may be gone with its step; the dialog takes it, so that the keys go on.
  useEffect(() => {
    if (!adjusting && !seeing && document.activeElement === document.body)
      host.current?.closest<HTMLElement>('.dialog')?.focus({ preventScroll: true });
  });
  const row = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a step shows its liked one, or the newest.
  useEffect(() => {
    const on = row.current?.querySelector('[aria-current="true"]') ?? row.current?.firstElementChild;
    on?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [search]);
  const themes = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the one that is on may be out of a narrow row.
  useEffect(() => {
    themes.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [search.theme]);

  const [text, setText] = useState(search.asked?.text ?? '');
  const [asking, setAsking] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Back and the themes change what is searched for.
  useEffect(() => setText(search.asked?.text ?? ''), [search.asked]);
  const ask = async () => {
    const q = text.trim();
    if (q === (search.asked?.text ?? '')) return;
    if (!q) return go(choose(search, undefined));
    setAsking(true);
    const fits = await searchFits(q);
    if (!open.current) return;
    setAsking(false);
    go(askFor(search, q, fits));
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const { key } = e;
    // In the search box the keys are for writing.
    if (e.target instanceof HTMLInputElement) return;
    const said = key === 'ArrowLeft' ? 'skip' : key === 'ArrowRight' ? 'like' : undefined;
    const by = key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0;
    // A held key counts once, on a focused button too.
    const held = e.repeat && key === 'Enter';
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (!said && !by && key !== 'Backspace' && !held) return;
    e.preventDefault();
    if (e.repeat) return;
    if (said) say(said);
    else if (by) beside(by);
    else back();
  };

  const name = () =>
    freeName(
      ideaName(search.at) ?? mixName(search.at),
      media.map((m) => m.name),
    );
  const done = (m: Media) => {
    const ended = finish(before!, newSeed());
    before = ended;
    later(() => writeSearch(storage(), ended));
    props.onPick(m);
  };
  const use = async () => {
    setBusy('drawing');
    try {
      const m = await generatedBackground(name(), search.at, (step) => {
        if (open.current) setBusy(step);
      });
      // Closed while it was made: it is in the library, and nothing is changed behind the user's back.
      if (open.current) done(m);
    } catch (e) {
      toast(errorText(e), 'error', 10000);
    } finally {
      if (open.current) setBusy(undefined);
    }
  };

  /** The still, or until there is one the picture's own colours, dark. */
  const picture = (spec: GeneratedSpec): CSSProperties => {
    const still = stillOf(spec);
    return {
      background: still
        ? `#000 center / cover no-repeat url(${still})`
        : `linear-gradient(#0009, #0009), ${paletteThumb(spec.colors).backgroundImage}`,
    };
  };
  const tile = (spec: GeneratedSpec) => {
    const { key } = named(spec);
    return {
      type: 'button',
      'aria-label': partsOf(spec),
      'aria-current': key === show.key,
      style: picture(spec),
      onClick: () => {
        came.current = performance.now();
        put(look(search, spec));
        setSeeing(false);
      },
    } as const;
  };
  const badge = SAYS[state];
  const off = state === 'webgl' || state === 'lost';
  const vote = place < 0 ? 'like' : set[place]!.vote;
  const says =
    resumed?.at === search.at
      ? 'You are back where you left off.'
      : motion?.moving === false && search.rounds.length === 1 && vote !== 'like'
        ? 'Movement is off in Settings, so these stand still.'
        : because(search);

  const word = (theme?: Theme) => {
    const { name, holds } = theme ? THEME[theme] : { name: 'Anything', holds: undefined };
    const on = search.theme === theme && !search.asked;
    return (
      <button
        key={name}
        type="button"
        className={`small${on ? ' on' : ''}`}
        aria-pressed={on}
        title={holds}
        disabled={off}
        onClick={() => !on && go(choose(search, theme))}
      >
        {name}
      </button>
    );
  };
  const head = (
    <div className="ed-seg-bar finder-themes" ref={themes} role="group" aria-label="What it is about">
      {word()}
      {sung.length > 0 && (
        <span className="finder-sung" role="group" aria-label="In your song">
          <span aria-hidden="true">In your song:</span>
          {sung.map(word)}
        </span>
      )}
      {THEMES.filter((t) => !sung.includes(t)).map(word)}
    </div>
  );

  const footer = (
    <>
      {steps.length > 1 && (
        <button type="button" className="finder-back" onClick={back}>
          <Icon name="undo" size={16} />
          Back
        </button>
      )}
      {search.liked.length > 0 && (
        <button type="button" className="finder-see" onClick={() => setSeeing(true)}>
          See all {search.liked.length}
        </button>
      )}
      <div
        className="finder-liked"
        ref={row}
        role="group"
        aria-label="The ones you like"
        // A mouse wheel turns one way only; the row lies the other way.
        onWheel={(e) => {
          e.currentTarget.scrollLeft += e.deltaY;
        }}
      >
        {search.liked.slice(0, NEWEST).map((spec) => (
          <button key={recipeKey(spec)} {...tile(spec)} />
        ))}
        {!search.liked.length && <span className="muted">The ones you like stay here.</span>}
      </div>
      <button
        type="button"
        disabled={off || !!busy}
        onClick={() => setAdjusting({ from: 'mine', name: name(), spec: search.at })}
      >
        Adjust
      </button>
      <button type="button" className="primary" disabled={off || !!busy} onClick={() => void use()}>
        {busy === 'drawing' ? 'Drawing…' : busy === 'saving' ? 'Saving…' : 'Use this background'}
      </button>
    </>
  );
  const dialog = (
    <>
      <div
        style={{ display: 'contents' }}
        onKeyDown={onKeyDown}
        // Not for any button: where "See all" was closed by the first click, the second falls on what lay under it.
        onClickCapture={(e) => {
          if (e.detail > 1 && performance.now() - came.current < DOUBLE_MS) e.stopPropagation();
        }}
      >
        <Dialog title="Find a background" head={head} width={1060} onClose={props.onClose} footer={footer}>
          <div className="finder" aria-busy={!!busy}>
            <form
              className="finder-ask"
              role="search"
              onSubmit={(e) => {
                e.preventDefault();
                void ask();
              }}
            >
              <input
                type="search"
                enterKeyHint="search"
                aria-label="Describe what you want"
                placeholder="Or describe what you want, for example: a quiet night by the sea"
                maxLength={120}
                value={text}
                disabled={off}
                onChange={(e) => setText(e.target.value)}
              />
              <button type="submit" disabled={off || asking}>
                {asking ? 'Searching…' : 'Search'}
              </button>
            </form>
            <div
              className="mixer-preview"
              ref={host}
              data-state={state}
              role="img"
              aria-label={badge ?? partsOf(search.at)}
              style={picture(search.at)}
            >
              <div className="mixer-words" aria-hidden="true">
                {(song?.lines ?? WORDS).map((line) => (
                  <span key={line}>{line}</span>
                ))}
              </div>
              {badge && <span className="ed-video-badge">{badge}</span>}
            </div>
            <div className="finder-set" role="group" aria-label="These five">
              {set.map((p) => (
                <button key={recipeKey(p.spec)} {...tile(p.spec)}>
                  {p.vote && (
                    <span className={`said ${p.vote}`}>
                      {p.vote === 'like' && <Icon name="thumbUp" size={16} />}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="finder-says">
              <span role="status">
                {!off && ideaName(search.at) && <b>{ideaName(search.at)}. </b>}
                {!off && says}
              </span>
              {resumed && !off && (
                <button
                  type="button"
                  onClick={() => go(begin(search.liked, newSeed(), { song: song?.id, read: song?.read }))}
                >
                  Start over
                </button>
              )}
            </div>
            <div className="finder-do">
              <div className="finder-answers" role="group" aria-label="Your answer">
                {(['skip', 'like'] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    className={v}
                    aria-pressed={vote === v}
                    disabled={off}
                    onClick={() => say(v)}
                  >
                    <Icon name={v === 'like' ? 'thumbUp' : 'skip'} size={22} />
                    {v === 'like' ? 'Like' : 'Skip'}
                  </button>
                ))}
              </div>
              <div className="finder-next">
                <button type="button" disabled={off || !hasMore(search)} onClick={() => go(moreLike(search))}>
                  More like this
                </button>
                <button type="button" disabled={off} onClick={() => go(others(search))}>
                  Show five others
                </button>
              </div>
            </div>
          </div>
        </Dialog>
      </div>
      {seeing && (
        <Dialog title="The ones you like" width={1060} onClose={() => setSeeing(false)}>
          <div className="finder-all">
            {[
              { name: 'This search', list: now },
              { name: 'Earlier', list: earlier },
            ].map(
              ({ name, list }) =>
                list.length > 0 && (
                  <section key={name} className="col" aria-label={name}>
                    {list.length < search.liked.length && <h4>{name}</h4>}
                    <div className="stills">
                      {list.map((spec) => (
                        <button key={recipeKey(spec)} {...tile(spec)} />
                      ))}
                    </div>
                  </section>
                ),
            )}
          </div>
        </Dialog>
      )}
      {adjusting && (
        <GeneratedMixer
          start={adjusting}
          lines={song?.lines}
          onPick={done}
          onClose={() => setAdjusting(undefined)}
        />
      )}
    </>
  );
  // Out of the page's fields: a click on a label round the picker would press the picker's first button.
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}
