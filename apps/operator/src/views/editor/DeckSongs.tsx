import type { Presentation, Slide } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Menu } from '../../components/Menu.tsx';
import { type OrderStep, OrderStrip } from '../../components/OrderStrip.tsx';
import { useMediaLookup } from '../../hooks.ts';
import { moveItem } from '../../lib/arrangement.ts';
import { compareVersions, findSongs, versionsOf } from '../../lib/songVersions.ts';
import { useLibrary } from '../../state/library.ts';
import { dismissToast, toast } from '../../state/toasts.ts';
import { MediaPickerDialog } from './BackgroundPicker.tsx';
import { SlidePic } from './DeckTools.tsx';
import { change, matchAgain, onlyThisOne, selectSlide, useEditor } from './editorStore.ts';
import { pasteSlides } from './ops/clipboard.ts';
import { deckThemeOf, inThemeOf } from './ops/deckLook.ts';
import {
  changingText,
  orderText,
  readOrder,
  setSongBackground,
  setSongLines,
  setSongLook,
  setSongOrder,
  songAt,
  type SongLookKind,
  songOrder,
  songSections,
  slidesBySection,
  songToAdd,
} from './ops/deckSongs.ts';
import { type LinesLeft, linesLeftText, linesOf } from './ops/deckLines.ts';
import { getSlide } from './ops.ts';

/** "Song…" (design/31 W14, J19, J20): one of the library's songs, put in as slides in its own look or the deck's. */
export function SongDialog({ p, onClose }: { p: Presentation; onClose: () => void }) {
  const all = useLibrary((s) => s.data.presentations);
  const [query, setQuery] = useState('');
  const [id, setId] = useState<string>();
  const found = useMemo(() => findSongs(all, query), [all, query]);
  const song = all.find((x) => x.id === id);
  return (
    <Dialog title="Song" onClose={onClose} width={1040}>
      <div className="song-add">
        <div className="song-list">
          <input
            type="search"
            autoFocus
            aria-label="Search songs"
            placeholder="Title or a line from the song"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && found[0]) setId(found[0].id);
            }}
          />
          {found.map((s) => (
            <button
              key={s.id}
              type="button"
              className="ghost"
              aria-pressed={s.id === id}
              onClick={() => setId(s.id)}
            >
              <span>{s.title}</span>
              {s.meta.author && <span className="muted small">{s.meta.author}</span>}
            </button>
          ))}
          {!found.length && (
            <span className="muted small" style={{ padding: 10 }}>
              {query.trim() ? 'No song has these words.' : 'The library has no songs yet.'} Songs are added in
              ordo Booth.
            </span>
          )}
        </div>
        {song ? (
          <ChosenSong key={song.id} p={p} song={song} all={all} onSong={setId} onClose={onClose} />
        ) : (
          <div className="center muted">Choose a song to see how it will look.</div>
        )}
      </div>
    </Dialog>
  );
}

function ChosenSong({
  p,
  song,
  all,
  onSong,
  onClose,
}: {
  p: Presentation;
  song: Presentation;
  all: readonly Presentation[];
  onSong: (id: string) => void;
  onClose: () => void;
}) {
  const motion = useLibrary((s) => s.data.settings.motion);
  const license = useLibrary((s) => s.data.settings.general.ccliLicense);
  const media = useMediaLookup();
  // The versions stay where they are while one after the other is chosen.
  const versions = useMemo(
    () => versionsOf(all, song).sort((a, b) => a.title.localeCompare(b.title) || (a.id < b.id ? -1 : 1)),
    [all, song],
  );
  const texts = useMemo(() => (versions.length > 1 ? compareVersions(versions) : []), [versions]);
  const cards = useRef<HTMLDivElement>(null);
  // A long version opens where it differs.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cards are other ones when the versions are
  useEffect(() => {
    for (const card of cards.current?.children ?? []) {
      const first = card.querySelector('mark')?.closest('span');
      if (first) card.scrollTop += first.getBoundingClientRect().top - card.getBoundingClientRect().top - 36;
    }
  }, [texts]);
  const own = songOrder(song);
  const [order, setOrder] = useState(own);
  const [lines, setLines] = useState(0);
  const sections = useMemo(() => songSections(song), [song]);
  const { codes, unknown } = readOrder(order, sections);
  const left = sections.filter((s) => !codes.includes(s.code));
  const bad = !!unknown.length || !codes.length;

  // After the open slide; after the whole song when that is a slide of one.
  const slideId = useEditor((s) => s.slideId);
  const at = songAt(p, slideId)?.song.parts.at(-1)?.slides.at(-1)?.id ?? slideId;
  const made = useMemo(() => {
    const after = getSlide(p, at);
    const deck = inThemeOf(p, after);
    const theme = deckThemeOf(p, after)?.id;
    const opts = { order, license, ...(lines ? { lines } : {}) };
    const themed = songToAdd(song, deck, { ...opts, look: 'deck' });
    return {
      song: songToAdd(song, deck, { ...opts, look: 'song' }),
      deck: theme ? { ...themed, slides: themed.slides.map((s) => ({ ...s, theme })) } : themed,
    };
  }, [p, at, song, order, license, lines]);

  const add = (look: SongLookKind) => {
    let ids: string[] = [];
    let full = false;
    change((d) => {
      const r = pasteSlides(d, at, made[look].slides);
      ids = r.ids;
      full = !!r.full;
      return r.p;
    });
    if (full) toast('This section is full. Add the song to another section.', 'warn');
    if (!ids.length) return;
    selectSlide(ids[0]!);
    const now = useEditor.getState().draft;
    const use = now && getSlide(now, ids[0]!)?.song?.use;
    if (use) sayLinesLeft(made[look].left, use, lines);
    onClose();
  };
  const bg = media(made.song.slides[0]?.backgroundMediaId ?? '');
  const moves = bg?.kind === 'video' || (!!bg?.generated && !!motion?.enabled && motion.moving);
  const look = (kind: SongLookKind, title: string, what: string) => (
    <button type="button" disabled={bad} onClick={() => add(kind)} data-song-look={kind}>
      <b>{title}</b>
      <span className="muted small moves">{what}</span>
      {made[kind].slides
        .filter((s) => !s.hidden)
        .slice(0, 2)
        .map((s) => (
          <SlidePic key={s.id} slide={s} deck={p} />
        ))}
    </button>
  );
  return (
    <div className="song-chosen">
      {versions.length > 1 && (
        <div>
          <div className="small muted" style={{ marginBottom: 6 }}>
            The library has {versions.length} versions. Marked lines are not in all of them.
          </div>
          <div className="song-versions" ref={cards}>
            {versions.map((v, i) => (
              <button key={v.id} type="button" aria-pressed={v.id === song.id} onClick={() => onSong(v.id)}>
                <b>{v.title}</b>
                {texts[i]!.map((s, k) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the sections of one version, in order
                  <span key={k}>
                    <i>{s.label}</i>
                    {s.lines.map((l, n) => {
                      const t = `${l.text}\n`;
                      // biome-ignore lint/suspicious/noArrayIndexKey: the lines of one section, in order
                      return l.only ? <mark key={n}>{t}</mark> : <span key={n}>{t}</span>;
                    })}
                  </span>
                ))}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="song-options">
        {song.arrangements.length > 0 && (
          <label className="field">
            <span>Arrangement</span>
            <select
              value={song.arrangements.findIndex((a) => songOrder(song, a.id) === order)}
              onChange={(e) => setOrder(songOrder(song, song.arrangements[Number(e.target.value)]?.id))}
            >
              <option value={-1} disabled>
                Custom
              </option>
              {song.arrangements.map((a, i) => (
                <option key={a.id} value={i}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <LinesSelect value={lines} own onChange={setLines} />
      </div>
      {(() => {
        const byCode = new Map(sections.map((s) => [s.code, s]));
        const seen = new Map<string, number>();
        const steps: OrderStep[] = codes.map((code) => {
          const occ = seen.get(code) ?? 0;
          seen.set(code, occ + 1);
          const sec = byCode.get(code);
          return {
            key: `${code}#${occ}`,
            id: code,
            short: code,
            label: sec?.label ?? code,
            removable: codes.length > 1,
          };
        });
        const available = sections.map((s) => ({ id: s.code, short: s.code, label: s.label }));
        return (
          <OrderStrip
            surface="inline"
            group={`deck-song-dialog-${song.id}`}
            steps={steps}
            available={available}
            onMove={(from, to) => setOrder(moveItem(codes, from, to).join(' '))}
            onRemove={(idx) => setOrder(codes.filter((_, i) => i !== idx).join(' '))}
            onAdd={(code) => setOrder([...codes, code].join(' '))}
            textEditor={{
              value: order,
              ariaLabel: 'Order',
              title: `Sections: ${sections.map((s) => s.code).join(', ')}`,
              onCommit: (text) => {
                setOrder(text);
                const parsed = readOrder(text, sections);
                return !parsed.unknown.length && parsed.codes.length > 0;
              },
            }}
          />
        );
      })()}
      <span className={`small ${bad ? '' : 'muted'}`} role={bad ? 'alert' : undefined} data-song-left>
        {unknown.length
          ? `This song has no ${unknown.join(', ')}. It has ${sections.map((s) => s.code).join(', ')}.`
          : !codes.length
            ? `Write an order, like “${own}”.`
            : left.length
              ? `Not in this order: ${left.map((s) => s.label).join(', ')}. ${left.length > 1 ? 'They’re included as hidden slides' : 'It’s included as a hidden slide'}, one click away during the service.`
              : ' '}
      </span>
      <b>Click a look to add the song</b>
      <div className="song-looks">
        {look(
          'song',
          'The song’s look',
          bg ? `With its background${moves ? ', which moves' : ''}` : 'It has no background',
        )}
        {look('deck', 'This deck’s theme', 'The colors and font of the surrounding slides')}
      </div>
    </div>
  );
}

/** Every section of song `use` given `n` lines on a slide, and said which of them were not. */
function putLines(use: string, n: number, anyway = false): void {
  const s = useEditor.getState();
  const open = s.slideId && s.draft ? getSlide(s.draft, s.slideId) : undefined;
  let left: LinesLeft[] = [];
  change(
    (d) => {
      const r = setSongLines(d, use, n, { anyway });
      left = r.left;
      return r.p;
    },
    { lockExempt: 'slide' },
  );
  const now = useEditor.getState().draft;
  if (now && open && !getSlide(now, open.id)) {
    const first = now.sections.flatMap((x) => x.slides).find((x) => x.song?.part === open.song?.part);
    if (first) selectSlide(first.id);
  }
  sayLinesLeft(left, use, n);
}

/** One such message at a time: an older one would offer lines chosen before. */
let linesSaid = 0;

function sayLinesLeft(left: readonly LinesLeft[], use: string, n: number): void {
  dismissToast(linesSaid);
  const said = linesLeftText(left);
  if (!said) return;
  const deck = useEditor.getState().id;
  linesSaid = toast(
    said.text,
    'warn',
    15_000,
    said.anyway
      ? {
          label: 'Change anyway',
          // Another deck may be open by then.
          run: () => useEditor.getState().id === deck && putLines(use, n, true),
        }
      : undefined,
  );
}

function LinesSelect(props: {
  value: number;
  own?: boolean;
  disabled?: boolean;
  onChange: (n: number) => void;
}) {
  return (
    <label className={props.own ? 'field' : 'small'}>
      <span>Lines per slide</span>
      <select
        value={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(Number(e.target.value))}
      >
        {props.own && <option value={0}>As in the song</option>}
        {[1, 2, 3, 4, 5, 6, 8].map((n) => (
          <option key={n} value={n}>
            {n}
          </option>
        ))}
        {props.value > 8 || props.value === 7 ? <option value={props.value}>{props.value}</option> : null}
      </select>
    </label>
  );
}

/** What an edit of a slide that repeats in its song changes, or how one that was changed alone comes back. */
export function SongRepeatNote({ p, slide, readOnly }: { p: Presentation; slide: Slide; readOnly: boolean }) {
  const at = useMemo(() => songAt(p, slide.id), [p, slide.id]);
  const edit = useEditor((s) => s.songEdit);
  if (!at) return null;
  const { song, part } = at;
  const same = song.parts.filter((x) => x.code === part.code);
  const was = part.slides[0]!.song.was;
  const like = was ? song.parts.find((x) => x.code === was) : undefined;
  if (edit && !edit.alone && edit.part === part.part && same.length > 1)
    return (
      <div className="song-note" role="status" data-song-note>
        <span className="grow">{changingText(part.label, same.length)}</span>
        <button type="button" className="small" disabled={readOnly} onClick={onlyThisOne}>
          Only this one
        </button>
      </div>
    );
  if (!like) return null;
  return (
    <div className="song-note" role="status" data-song-note>
      <span className="grow">
        {part.code} differs from the other “{like.label}”.
      </span>
      <button
        type="button"
        className="small"
        disabled={readOnly}
        onClick={() => matchAgain(song.use, part.part)}
      >
        Make it match again
      </button>
    </div>
  );
}

/** Above a song's slide: the song's order, lines, look and background, and what an edit of a repeat changes. */
export function DeckSongBar({ p, slide, readOnly }: { p: Presentation; slide: Slide; readOnly: boolean }) {
  const at = useMemo(() => songAt(p, slide.id), [p, slide.id]);
  const library = useLibrary((s) => s.data.presentations.find((x) => x.id === slide.song?.of));
  const current = at ? orderText(at.song) : '';
  const [wrongState, setWrongState] = useState<{ at: string; msg: string }>({ at: '', msg: '' });
  const wrong = wrongState.at === current ? wrongState.msg : '';
  const setWrong = (msg: string) => setWrongState({ at: current, msg });
  const [picking, setPicking] = useState(false);
  if (!at) return null;
  const { song, part } = at;
  const use = song.use;
  const shown = song.parts.filter((x) => !x.hidden);
  const available = [...song.parts]
    .sort((a, b) => a.n - b.n)
    .filter((x, i, arr) => arr.findIndex((y) => y.code === x.code) === i)
    .map((x) => ({ id: x.code, short: x.code, label: x.label }));
  const codes = available.map((x) => x.short);

  const applyOrder = (nextText: string): boolean => {
    if (nextText.trim() === current) {
      setWrong('');
      return true;
    }
    let unknown: string[] = [];
    // The song's own commands rewrite its slides whole (follow-up 0.17.0 item 2): whole-slide writes, as Duplicate.
    change(
      (d) => {
        const r = setSongOrder(d, use, nextText);
        unknown = r.unknown;
        return r.p;
      },
      { lockExempt: 'slide' },
    );
    if (unknown.length) {
      setWrong(`This song has no ${unknown.join(', ')}. It has ${codes.join(', ')}.`);
      return false;
    }
    setWrong('');
    const now = useEditor.getState().draft;
    const then =
      now &&
      songAt(
        now,
        song.parts.flatMap((x) => x.slides.map((s) => s.id)).find((x) => getSlide(now, x)),
      );
    // The open slide may have gone with its repeat.
    if (then && !getSlide(now, slide.id)) {
      const first = then.song.parts.find((x) => !x.hidden)?.slides[0] ?? then.song.parts[0]!.slides[0]!;
      selectSlide(first.id);
    }
    return true;
  };
  const steps: OrderStep[] = shown.map((x) => ({
    key: x.part,
    id: x.code,
    short: x.code,
    label: x.label,
    active: x.part === part.part,
    removable: shown.length > 1,
  }));
  return (
    <>
      <div className="song-bar" data-song-bar>
        <b className="small">{song.title}</b>
        <OrderStrip
          surface="inline"
          group={`deck-song-${use}`}
          steps={steps}
          available={available}
          disabled={readOnly}
          onMove={(from, to) =>
            applyOrder(
              moveItem(
                shown.map((x) => x.code),
                from,
                to,
              ).join(' '),
            )
          }
          onRemove={(idx) =>
            applyOrder(
              shown
                .filter((_, i) => i !== idx)
                .map((x) => x.code)
                .join(' '),
            )
          }
          onAdd={(code) => applyOrder([...shown.map((x) => x.code), code].join(' '))}
          onSelectStep={(idx) => {
            const first = shown[idx]?.slides[0];
            if (first) selectSlide(first.id);
          }}
          textEditor={
            !readOnly
              ? {
                  value: current,
                  error: wrong,
                  ariaLabel: 'Order',
                  title: `Sections: ${codes.join(', ')}`,
                  onCommit: applyOrder,
                  onCancel: () => setWrong(''),
                }
              : undefined
          }
        />
        <LinesSelect
          value={linesOf(slidesBySection(song.parts))}
          disabled={readOnly}
          onChange={(n) => putLines(use, n)}
        />
        <Menu
          label="Look"
          disabled={readOnly}
          items={[
            {
              label: library ? 'The song’s look' : 'The song’s look (no longer in the library)',
              disabled: !library,
              onSelect: () =>
                library &&
                change((d) => setSongLook(d, use, { kind: 'song', song: library }), { lockExempt: 'deck' }),
            },
            {
              label: 'This deck’s theme',
              onSelect: () => change((d) => setSongLook(d, use, { kind: 'deck' }), { lockExempt: 'deck' }),
            },
            { label: 'Background for the whole song…', onSelect: () => setPicking(true) },
          ]}
        />
      </div>
      <SongRepeatNote p={p} slide={slide} readOnly={readOnly} />
      {picking && (
        <MediaPickerDialog
          title="Background for the whole song"
          backgroundsFirst
          kinds={['image', 'video']}
          onClose={() => setPicking(false)}
          onPick={(m) => {
            setPicking(false);
            change((d) => setSongBackground(d, use, m.id), { lockExempt: 'background' });
          }}
        />
      )}
    </>
  );
}
