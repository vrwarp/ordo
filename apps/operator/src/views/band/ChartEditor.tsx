import {
  barLine,
  barsText,
  hasWords,
  isBandOnly,
  keyName,
  keysLike,
  knowsChord,
  likelyChords,
  parseKey,
  type Section,
  slipped,
  type SongKey,
  type SongLine,
  stepsBetween,
  keyAt,
  syllables,
  toNextSyllable,
  transposeChord,
  withChord,
} from '@ordo/domain';
import { type PointerEvent as Pointer, useMemo, useRef, useState } from 'react';
import { Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import './chartEditor.css';

export type EditSection = {
  id: string;
  label: string;
  lines: readonly SongLine[];
  /** Nobody but the band sees it. */
  band?: boolean;
};
type Place = { sec: string; line: number; at: number; chord?: number };

/**
 * Chords set, moved and taken away by touch (prd/16 EDIT-1, EDIT-5). A chord stands over a syllable; it can be dragged to
 * another, or go a letter at a time. `from` is the key the chart is written in, `shown` the one it is shown and typed in.
 */
export function ChartEditor({
  sections,
  from,
  shown,
  began,
  onLines,
  onSection,
}: {
  sections: readonly EditSection[];
  from: SongKey | null;
  shown?: SongKey | null;
  began?: ReadonlyMap<string, SongKey>;
  onLines: (section: string, lines: SongLine[]) => void;
  /** Rename or (undefined) take away a section that only the band sees. */
  onSection?: (section: string, label: string | undefined) => void;
}) {
  const [place, setPlace] = useState<Place>();
  const [typed, setTyped] = useState('');
  const drag = useRef<{ x: number; y: number; on: boolean; from: Place }>(undefined);
  const [over, setOver] = useState<{ sec: string; line: number; at: number }>();
  const to = shown ?? from;

  /** For each section and line, the key it is in as written and as shown. */
  const keys = useMemo(() => {
    const out = new Map<string, { here: SongKey; to: SongKey }[]>();
    if (!from || !to) return out;
    const steps = stepsBetween(from, to);
    let here = from;
    for (const s of sections) {
      here = began?.get(s.id) ?? here;
      out.set(
        s.id,
        s.lines.map((l) => {
          here = parseKey(l.key) ?? here;
          return { here, to: keyName(here) === keyName(from) ? to : keyAt(here, steps) };
        }),
      );
    }
    return out;
  }, [sections, from, to, began]);
  const show = (c: string, sec: string, n: number) => {
    const k = keys.get(sec)?.[n];
    return k && !c.startsWith('*') ? transposeChord(c, k.here, k.to) : c;
  };
  const write = (c: string, sec: string, n: number) => {
    const k = keys.get(sec)?.[n];
    return k && !c.startsWith('*') ? transposeChord(c, k.to, k.here) : c;
  };
  const sec = sections.find((s) => s.id === place?.sec);
  const line = place && sec?.lines[place.line];
  const chord = line && place.chord !== undefined ? line.chords[place.chord] : undefined;

  const setLine = (s: string, n: number, l: SongLine | undefined) => {
    const lines = [...sections.find((x) => x.id === s)!.lines];
    if (l) lines[n] = l;
    else lines.splice(n, 1);
    onLines(s, lines);
  };
  const add = (s: EditSection, l: SongLine, top: boolean) => {
    const n = place?.sec === s.id ? place.line : top ? 0 : s.lines.length;
    onLines(s.id, [...s.lines.slice(0, n), l, ...s.lines.slice(n)]);
    setPlace(undefined);
  };
  const choose = (p: Place | undefined) => {
    setPlace(p);
    const c = p?.chord !== undefined && sections.find((s) => s.id === p.sec)?.lines[p.line]?.chords[p.chord];
    setTyped(p && c ? show(c.c, p.sec, p.line) : '');
  };
  const put = (c: string) => {
    if (!place || !line || !c.trim()) return;
    const next = withChord(line, place.at, write(c.trim(), place.sec, place.line), place.chord);
    setLine(place.sec, place.line, next);
    setPlace({ ...place, chord: next.chords.findIndex((x) => x.at === place.at) });
    setTyped(c.trim());
  };
  const move = (at: number) => {
    if (!place || !line || !chord || at < 0 || at > line.text.length) return;
    const next = withChord(line, at, chord.c, place.chord);
    setLine(place.sec, place.line, next);
    setPlace({ ...place, at, chord: next.chords.findIndex((x) => x.at === at) });
  };
  const starts = line ? syllables(line.text) : [];

  const placeUnder = (e: Pointer) => {
    const hit = document
      .elementsFromPoint(e.clientX, e.clientY + (e.pointerType === 'mouse' ? 0 : 10))
      .map((x) => x.closest<HTMLElement>('[data-at]'))
      .find((x) => x);
    if (!hit) return undefined;
    return { sec: hit.dataset.sec!, line: Number(hit.dataset.line), at: Number(hit.dataset.at) };
  };
  const dragging = {
    onPointerMove: (e: Pointer) => {
      const d = drag.current;
      if (!d) return;
      if (!d.on && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return;
      d.on = true;
      setOver(placeUnder(e));
    },
    onPointerUp: (e: Pointer) => {
      const d = drag.current;
      drag.current = undefined;
      setOver(undefined);
      if (!d?.on) return;
      const t = placeUnder(e);
      const src = sections.find((s) => s.id === d.from.sec)!;
      const c = src.lines[d.from.line]!.chords[d.from.chord!]!;
      if (!t) return;
      const dst = sections.find((s) => s.id === t.sec)!;
      if (t.sec === d.from.sec && t.line === d.from.line) {
        setLine(t.sec, t.line, withChord(src.lines[t.line]!, t.at, c.c, d.from.chord));
      } else {
        const lines = [...src.lines];
        lines[d.from.line] = withChord(lines[d.from.line]!, -1, undefined, d.from.chord);
        const target = t.sec === src.id ? lines : [...dst.lines];
        target[t.line] = withChord(target[t.line]!, t.at, c.c);
        onLines(src.id, lines);
        if (t.sec !== src.id) onLines(t.sec, target);
      }
      setPlace(undefined);
    },
    onPointerCancel: () => {
      drag.current = undefined;
      setOver(undefined);
    },
  };

  const chords = (s: EditSection, n: number, at: number, until: number) =>
    s.lines[n]!.chords.map((c, i) => ({ c, i }))
      .filter(({ c }) => c.at >= at && c.at < until)
      .map(({ c, i }) => {
        const on = place?.sec === s.id && place.line === n && place.chord === i;
        const strange = !c.c.startsWith('*') && !knowsChord(c.c);
        return (
          <button
            key={`${c.at}-${c.c}`}
            type="button"
            className="ce-chord"
            aria-pressed={on}
            data-chord={c.c}
            data-look={c.check ? 'check' : strange ? 'unknown' : undefined}
            title={
              c.check
                ? 'The words under it have changed. Check where it goes.'
                : strange
                  ? 'Not a chord ordo knows: it stays the same in every key'
                  : undefined
            }
            onPointerDown={(e) => {
              e.currentTarget.releasePointerCapture?.(e.pointerId);
              drag.current = {
                x: e.clientX,
                y: e.clientY,
                on: false,
                from: { sec: s.id, line: n, at: c.at, chord: i },
              };
            }}
            onClick={() => choose(on ? undefined : { sec: s.id, line: n, at: c.at, chord: i })}
          >
            {c.c.startsWith('*') ? c.c.slice(1) : show(c.c, s.id, n)}
          </button>
        );
      });

  const words = (s: EditSection, l: SongLine, n: number) => {
    const cuts = [...new Set([0, ...syllables(l.text), ...l.chords.map((c) => c.at)])]
      .filter((c) => c < l.text.length)
      .sort((a, b) => a - b);
    const pieces = cuts.map((at, i) => ({ at, end: cuts[i + 1] ?? l.text.length }));
    const groups: (typeof pieces)[] = [];
    for (const p of pieces) {
      if (groups.length && !/\s$/.test(l.text.slice(0, p.at))) groups.at(-1)!.push(p);
      else groups.push([p]);
    }
    const end = l.text.length;
    return (
      <p className="ce-line" dir="auto">
        {groups.map((g) => (
          <span key={g[0]!.at} className="ce-word">
            {g.map(({ at, end: to }) => (
              <span
                key={at}
                className="ce-piece"
                data-sec={s.id}
                data-line={n}
                data-at={at}
                data-over={over?.sec === s.id && over.line === n && over.at === at ? true : undefined}
              >
                <span className="ce-over">{chords(s, n, at, to)}</span>
                <button
                  type="button"
                  className="ce-syl"
                  aria-label={`Chord over ${l.text.slice(at, to).trim() || 'the space'}`}
                  aria-pressed={place?.sec === s.id && place.line === n && place.at === at}
                  onClick={() => {
                    const has = l.chords.findIndex((c) => c.at === at);
                    choose({ sec: s.id, line: n, at, ...(has >= 0 ? { chord: has } : {}) });
                  }}
                >
                  {l.text.slice(at, to)}
                </button>
              </span>
            ))}
          </span>
        ))}
        <span
          className="ce-piece"
          data-sec={s.id}
          data-line={n}
          data-at={end}
          data-over={over?.sec === s.id && over.line === n && over.at === end ? true : undefined}
        >
          <span className="ce-over">{chords(s, n, end, Number.POSITIVE_INFINITY)}</span>
          <button
            type="button"
            className="ce-syl ce-end"
            aria-label="Chord after the line"
            aria-pressed={place?.sec === s.id && place.line === n && place.at === end}
            onClick={() => {
              const has = l.chords.findIndex((c) => c.at >= end);
              choose({ sec: s.id, line: n, at: end, ...(has >= 0 ? { chord: has } : {}) });
            }}
          >
            {'\u00a0'}
          </button>
        </span>
      </p>
    );
  };

  const other = (s: EditSection, l: SongLine, n: number) => {
    const gone = (
      <button
        type="button"
        className="ghost small icon-btn"
        aria-label="Take this line away"
        onClick={() => setLine(s.id, n, undefined)}
      >
        <Icon name="close" size={12} />
      </button>
    );
    if (l.key !== undefined)
      return (
        <div className="ce-other">
          <span>From here in</span>
          <Select
            ariaLabel="New key"
            value={l.key}
            options={[...new Set([...keysLike(parseKey(l.key) ?? from ?? parseKey('C')!), l.key])].map(
              (k) => ({
                value: k,
                label: from && to ? keyName(keyAt(parseKey(k)!, stepsBetween(from, to))) : k,
              }),
            )}
            onChange={(k) => setLine(s.id, n, { ...l, key: k })}
          />
          {gone}
        </div>
      );
    if (l.note !== undefined)
      return (
        <div className="ce-other">
          <Text
            label="Direction"
            value={l.note}
            placeholder="Drums in on beat 3"
            onDone={(note) => setLine(s.id, n, note ? { ...l, note } : undefined)}
          />
          {gone}
        </div>
      );
    const bars = barsText({ ...l, chords: l.chords.map((c) => ({ ...c, c: show(c.c, s.id, n) })) });
    return (
      <div className="ce-other">
        <Text
          label="Bars"
          value={bars}
          placeholder="G | D/F# | Em7 | C"
          onDone={(text) => {
            const b = barLine(text);
            setLine(
              s.id,
              n,
              text ? { ...b, chords: b.chords.map((c) => ({ ...c, c: write(c.c, s.id, n) })) } : undefined,
            );
          }}
        />
        {gone}
      </div>
    );
  };

  const here = place && keys.get(place.sec)?.[place.line];
  const quick = place
    ? likelyChords(
        here?.to ?? null,
        sections.flatMap((s) => s.lines.flatMap((l, n) => l.chords.map((c) => show(c.c, s.id, n)))),
      )
    : [];
  return (
    <div className="chart-editor" data-chart-editor {...dragging} data-dragging={over ? true : undefined}>
      {sections.map((s) => {
        const n = s.band ? 0 : slipped(s.lines);
        return (
          <section key={s.id} data-section={s.label}>
            <h3>
              {s.band && onSection ? (
                <Text label="Name of the section" value={s.label} onDone={(l) => l && onSection(s.id, l)} />
              ) : (
                s.label
              )}
              {s.band && <span className="tag">Band only</span>}
              {s.band && onSection && (
                <button type="button" className="ghost small" onClick={() => onSection(s.id, undefined)}>
                  Take it away
                </button>
              )}
            </h3>
            {s.lines.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: lines have no name, and may repeat
              <div key={i} data-row={i}>
                {hasWords(l) ? words(s, l, i) : other(s, l, i)}
              </div>
            ))}
            <div className="row wrap ce-add">
              <button
                type="button"
                className="ghost small"
                onClick={() => add(s, { text: '', chords: [], note: 'Direction' }, true)}
              >
                + Direction
              </button>
              <button
                type="button"
                className="ghost small"
                onClick={() => add(s, { ...barLine('| '), bars: true }, false)}
              >
                + Bars
              </button>
              {from && (
                <button
                  type="button"
                  className="ghost small"
                  onClick={() => add(s, { text: '', chords: [], key: keyName(keyAt(from, 2)) }, true)}
                >
                  + New key
                </button>
              )}
              {n > 0 && (
                <button
                  type="button"
                  className="ghost small"
                  title="For a chart whose chords slipped into the middle of a syllable"
                  onClick={() => onLines(s.id, s.lines.map(toNextSyllable))}
                >
                  {n === 1 ? '1 chord' : `${n} chords`} to the next syllable
                </button>
              )}
            </div>
          </section>
        );
      })}
      <div className="ce-tools" data-chord-tools data-idle={place ? undefined : true}>
        {place && line ? (
          <>
            <form
              className="row"
              onSubmit={(e) => {
                e.preventDefault();
                put(typed);
              }}
            >
              <input
                aria-label="Chord"
                placeholder="Chord"
                value={typed}
                size={7}
                maxLength={60}
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                onChange={(e) => setTyped(e.target.value)}
              />
              <button type="submit" className="small primary" disabled={!typed.trim()}>
                {chord ? 'Change' : 'Add'}
              </button>
            </form>
            <div className="ce-quick">
              {quick.map((c) => (
                <button key={c} type="button" className="small" onClick={() => put(c)}>
                  {c}
                </button>
              ))}
            </div>
            {chord && (
              <div className="row wrap ce-moves">
                <button
                  type="button"
                  className="small"
                  aria-label="A syllable back"
                  onClick={() => move(starts.filter((x) => x < place.at).at(-1) ?? 0)}
                >
                  ⇤
                </button>
                <button
                  type="button"
                  className="small"
                  aria-label="A letter back"
                  onClick={() => move(place.at - 1)}
                >
                  ←
                </button>
                <button
                  type="button"
                  className="small"
                  aria-label="A letter on"
                  onClick={() => move(place.at + 1)}
                >
                  →
                </button>
                <button
                  type="button"
                  className="small"
                  aria-label="A syllable on"
                  onClick={() => move(starts.find((x) => x > place.at) ?? line.text.length)}
                >
                  ⇥
                </button>
                {chord.check && (
                  <button
                    type="button"
                    className="small"
                    onClick={() =>
                      setLine(place.sec, place.line, withChord(line, place.at, chord.c, place.chord))
                    }
                  >
                    It is right here
                  </button>
                )}
                <button
                  type="button"
                  className="small danger"
                  onClick={() => {
                    setLine(place.sec, place.line, withChord(line, -1, undefined, place.chord));
                    setPlace(undefined);
                  }}
                >
                  Remove
                </button>
              </div>
            )}
          </>
        ) : (
          <span className="muted small">
            Touch a syllable to put a chord over it. Touch a chord to change it, or drag it to its place.
          </span>
        )}
      </div>
    </div>
  );
}

/** One line of text that counts when it is left. */
function Text(p: { label: string; value: string; placeholder?: string; onDone: (v: string) => void }) {
  const [text, setText] = useState<string>();
  return (
    <input
      aria-label={p.label}
      placeholder={p.placeholder}
      value={text ?? p.value}
      maxLength={300}
      onFocus={(e) => {
        setText(p.value);
        e.currentTarget.select();
      }}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (text !== undefined && text.trim() !== p.value) p.onDone(text.trim());
        setText(undefined);
      }}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  );
}

/** The sections of a song as its editor takes them. */
export const editSections = (
  sections: readonly Section[],
  lines: (s: Section) => SongLine[],
): EditSection[] =>
  sections
    .filter((s) => isBandOnly(s) || s.slides.length)
    .map((s) => ({ id: s.id, label: s.label, lines: lines(s), ...(s.slides.length ? {} : { band: true }) }));
