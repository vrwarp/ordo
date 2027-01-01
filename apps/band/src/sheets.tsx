/** What opens over a chart. Each says first whom it is for: everyone, or only me (ALL-6). */
import {
  type BandPlan,
  type BandSection,
  type BandSong,
  type BandWho,
  capoShapes,
  INSTRUMENTS,
  type Instrument,
  type ItemBand,
  keyAt,
  keyBy,
  keyName,
  keysLike,
  newId,
  parseKey,
  type PlannedSong,
  sameKey,
  startsWith,
  twoLanguages,
} from '@ordo/domain';
import { type CSSProperties, useState } from 'react';
import type { Alone } from './Chart.tsx';
import { notesAt } from './Chart.tsx';
import type { With } from './follow.ts';
import { keyAtSection } from './keys.ts';
import { keyOf, Lines } from './Lines.tsx';
import { band, useBand } from './store.ts';
import { Pick, Sheet } from './ui.tsx';

export const NAMES: Record<Instrument, string> = {
  guitar: 'Guitar',
  keys: 'Keys',
  bass: 'Bass',
  vocals: 'Vocals',
  drums: 'Drums',
  two: 'Two at one iPad',
};
const KEYS_SHOWN = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_SHOWN = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
const keysFor = (k: string | undefined): string[] => {
  const key = parseKey(k);
  const all = key?.minor ? MINOR_SHOWN : KEYS_SHOWN;
  // Where two spellings are usual, the one in use is the one shown.
  return all
    .map((x) => (sameKey(x, k) ? k! : x))
    .filter((x) => !key || keysLike(key).includes(x) || sameKey(x, k));
};

export function KeySheet(p: {
  s: PlannedSong;
  /** The key the chart is in without a shift, and the one the song has come to where one is. */
  base: string | undefined;
  here: string | undefined;
  /** The one it is drawn for: none with numbers, or for two. */
  capo: number;
  plan: string | undefined;
  alone: Alone;
  onAlone: (a: Alone) => void;
  onClose: () => void;
  quiet: boolean;
}) {
  const b = useBand();
  const { s } = p;
  const mine = b.doc('mine', s.song) ?? {};
  const own = s.usual ?? s.key;
  const everyone = !!p.plan && !b.me?.guest;
  const setMine = (x: Partial<typeof mine>) => {
    const next = { ...mine, ...x };
    for (const k of Object.keys(next) as (keyof typeof next)[]) if (next[k] === undefined) delete next[k];
    b.write('mine', s.song, next);
  };
  const key = parseKey(mine.read ?? s.key);
  /** The key of the chords on the page, for one that sounds: below the capo. */
  const reads = (k: string) => (p.capo ? keyBy(k, -p.capo) : k);
  const shapes = p.capo ? `With capo ${p.capo}: the key of the chords on the page` : undefined;
  const guitar = b.mine().instrument === 'guitar' || !b.mine().instrument;
  const [more, setMore] = useState(guitar || !!mine.capo);
  const song = b.songs.get(s.song);
  return (
    <Sheet title={`Key of ${s.title}`} onClose={p.onClose}>
      {everyone && (
        <Pick
          label={p.quiet ? 'Everyone is in … (this iPad hears nobody now)' : 'Everyone'}
          hint={own && s.usual ? `The song’s own key is ${own}` : undefined}
          value={keysFor(s.key).find((k) => sameKey(k, s.key))}
          of={keysFor(s.key).map((k) => [k, k + (sameKey(k, own) && s.usual ? ' · own' : '')] as const)}
          onPick={(k) => {
            if (p.quiet) setMine({ read: k });
            b.change(p.plan!, s, { key: sameKey(k, own) ? null : k });
            p.onClose();
          }}
        />
      )}
      <hr />
      {more && key ? (
        <Pick
          label="Only me: capo"
          value={mine.capo ?? 0}
          of={[
            [0, 'No capo'] as const,
            ...capoShapes(key)
              .filter((c) => c.capo)
              .slice(0, 6)
              .map((c) => [c.capo, `Capo ${c.capo} (${c.reads})`] as const),
          ]}
          onPick={(c) => setMine({ capo: c || undefined })}
        />
      ) : (
        key && (
          <button type="button" className="bt" onClick={() => setMore(true)}>
            I play with a capo
          </button>
        )
      )}
      <hr />
      <Pick
        label="Only me: the key I read"
        hint={`The band plays ${s.key ?? 'without a key'}${shapes ? `. ${shapes}` : ''}`}
        value={mine.read ?? ''}
        of={[
          ['', p.capo && s.key ? `As the band (${reads(s.key)})` : 'As the band'] as const,
          ...keysFor(s.key)
            .filter((k) => !sameKey(k, s.key))
            .map((k) => [k, reads(k)] as const),
        ]}
        onPick={(k) => setMine({ read: k || undefined })}
      />
      <hr />
      <Pick
        label="Only me, until this song is closed"
        hint={shapes}
        value={p.alone.shift}
        of={[
          [0, 'As it is'] as const,
          ...([1, 2, -1] as const).map(
            (n) =>
              [
                n,
                `${n > 0 ? '+' : '−'}${n === 2 ? '1' : '½'}${p.here ? ` ${reads(keyBy(p.here, n))}` : ''}`,
              ] as const,
          ),
          ...(song?.links ?? []).flatMap((l) => {
            const [a, z] = [parseKey(p.base), parseKey(l.key)];
            if (!a || !z || sameKey(p.base, l.key)) return [];
            const up = (KEYS_SHOWN.length + semis(z) - semis(a)) % 12;
            return [
              [
                up > 6 ? up - 12 : up,
                `${l.name}: ${keyName(keyAt(z, 0))}${p.capo ? ` (${reads(l.key!)})` : ''}`,
              ] as const,
            ];
          }),
        ].filter((x, i, xs) => xs.findIndex((y) => y[0] === x[0]) === i)}
        onPick={(shift) => {
          p.onAlone({
            ...p.alone,
            shift,
            why: shift && ![1, 2, -1].includes(shift) ? 'recording' : undefined,
          } as Alone);
          // One touch, in the middle of a song (W25.d).
          p.onClose();
        }}
      />
    </Sheet>
  );
}
const semis = (k: { tonic: unknown; minor: boolean }) => {
  const name = keyName({ ...(k as Parameters<typeof keyName>[0]), minor: false });
  const at = KEYS_SHOWN.findIndex((x) => sameKey(x, name));
  return Math.max(at, 0);
};

export function TempoSheet(p: {
  s: PlannedSong;
  flash: boolean;
  onFlash: (x: boolean) => void;
  onClose: () => void;
}) {
  const b = useBand();
  const mine = b.doc('mine', p.s.song) ?? {};
  const guest = !!b.me?.guest;
  const tempo = mine.tempo ?? p.s.tempo;
  const [taps, setTaps] = useState<number[]>([]);

  const setTempo = (bpm: number | undefined) => {
    const next = { ...mine };
    if (bpm === undefined) {
      delete next.tempo;
      if (!p.s.tempo) p.onFlash(false);
    } else {
      next.tempo = Math.min(400, Math.max(20, Math.round(bpm)));
    }
    b.write('mine', p.s.song, next);
  };

  const onTap = () => {
    const t = performance.now();
    const recent = taps.length && t - taps.at(-1)! > 2500 ? [] : taps;
    const all = [...recent, t].slice(-8);
    setTaps(all);
    if (all.length >= 2) {
      const beat = (all.at(-1)! - all[0]!) / (all.length - 1);
      if (beat > 150) setTempo(60_000 / beat);
    }
  };

  return (
    <Sheet title={`Tempo of ${p.s.title}`} onClose={p.onClose}>
      <div className="tempo-top">
        <div className="tempo-now">
          <strong>{tempo ?? '—'}</strong>
          <small>
            {mine.tempo
              ? 'Only you'
              : p.s.tempo
                ? `${p.s.time ? `${p.s.time} · ` : ''}Song’s tempo`
                : 'Not set'}
          </small>
        </div>
        {!!tempo && (
          <button
            type="button"
            className={`bt${p.flash ? ' go' : ''}`}
            aria-pressed={p.flash}
            onClick={() => p.onFlash(!p.flash)}
          >
            {p.flash ? 'Stop flashing' : 'Flash the beat'}
          </button>
        )}
      </div>
      {!guest && (
        <>
          <button
            type="button"
            className={`tempo-pad${p.flash && tempo ? ' beat' : ''}`}
            style={tempo ? ({ '--beat': `${60 / tempo}s` } as CSSProperties) : undefined}
            onClick={onTap}
          >
            <span>Tap tempo</span>
            <small>{taps.length ? '●'.repeat(Math.min(taps.length, 4)) : 'Tap here in time'}</small>
          </button>
          <div className="row tempo-acts">
            {!!tempo && (
              <>
                <button type="button" className="bt" onClick={() => setTempo(tempo - 5)}>
                  −5
                </button>
                <button type="button" className="bt" onClick={() => setTempo(tempo - 1)}>
                  −1
                </button>
                <button type="button" className="bt" onClick={() => setTempo(tempo + 1)}>
                  +1
                </button>
                <button type="button" className="bt" onClick={() => setTempo(tempo + 5)}>
                  +5
                </button>
              </>
            )}
            {mine.tempo !== undefined && (
              <button
                type="button"
                className="bt tempo-reset"
                onClick={() => {
                  setTaps([]);
                  setTempo(undefined);
                }}
              >
                {p.s.tempo ? `Reset to ${p.s.tempo}` : 'Clear tempo'}
              </button>
            )}
          </div>
        </>
      )}
    </Sheet>
  );
}

export function OrderSheet(p: {
  s: PlannedSong;
  plan: string | undefined;
  at: number | undefined;
  onClose: () => void;
}) {
  const b = useBand();
  const { s } = p;
  const [ids, setIds] = useState(() => s.steps.map((x) => x.section));
  const [rises, setRises] = useState(() =>
    s.steps.flatMap((x, i) => {
      const by = x.up - (s.steps[i - 1]?.up ?? 0);
      return by ? [{ at: i, by }] : [];
    }),
  );
  const [pick, setPick] = useState(ids.length - 1);
  /** The key the picked one comes in, and `by` half steps from it: changes add up. */
  const keyThere = (by: number) =>
    keyAtSection(
      { ...s, sections: all },
      ids[pick],
      s.key,
      rises.reduce((n, r) => (r.at < pick ? n + r.by : n), by),
    );
  const [extra, setExtra] = useState<NonNullable<ItemBand['extra']>>([]);
  const all = [
    ...s.sections,
    ...extra.map((x) => ({ id: x.id, label: x.label, short: x.short, lines: [], band: true as const })),
  ];
  const may = !!p.plan && !b.me?.guest;
  const short = (id: string) =>
    all.find((x) => x.id === id)?.short || all.find((x) => x.id === id)?.label || '?';
  const label = (id: string) => all.find((x) => x.id === id)?.label || short(id);
  const changed =
    ids.join() !== s.steps.map((x) => x.section).join() ||
    extra.length > 0 ||
    risesText(rises) !==
      risesText(
        s.steps.flatMap((x, i) => {
          const by = x.up - (s.steps[i - 1]?.up ?? 0);
          return by ? [{ at: i, by }] : [];
        }),
      );
  const save = () => {
    const plan = b.planOf(p.plan!);
    const it = plan?.items.find((x) => x.id === s.item);
    const had = it?.kind === 'presentation' ? (it.band?.extra ?? []) : [];
    b.change(p.plan!, s, {
      sections: ids,
      ...(rises.length || s.steps.some((x) => x.up) ? { rises: rises.length ? rises : null } : {}),
      ...(extra.length ? { extra: [...had, ...extra] } : {}),
    });
    p.onClose();
  };
  /** After the picked one; a change of key stays with its own section. */
  const add = (id: string) => {
    setIds([...ids.slice(0, pick + 1), id, ...ids.slice(pick + 1)]);
    setRises(rises.map((r) => (r.at > pick ? { ...r, at: r.at + 1 } : r)));
    setPick(pick + 1);
  };
  const bars = (label: string, n: number) => {
    const id = newId();
    setExtra([
      ...extra,
      {
        id,
        label,
        short: label.slice(0, 2),
        chart: [{ text: Array.from({ length: n }, () => '  ').join('|'), chords: [], bars: true }] as never,
      },
    ]);
    add(id);
  };
  return (
    <Sheet title={`Order of ${s.title}`} onClose={p.onClose} wide>
      <h3>{may ? 'Everyone: slides and charts' : 'The order'}</h3>
      <div className="steps">
        {ids.map((id, i) => (
          <button
            type="button"
            className={`bt${i === p.at ? ' now' : ''}`}
            aria-pressed={i === pick}
            // biome-ignore lint/suspicious/noArrayIndexKey: a place of the order is known by its number
            key={i}
            onClick={() => setPick(i)}
          >
            {short(id)}
            {rises.find((r) => r.at === i) ? `+${rises.find((r) => r.at === i)!.by}` : ''}
          </button>
        ))}
      </div>
      {may && (
        <>
          <p className="soft">
            {p.at !== undefined ? 'It counts from the next section on. ' : ''}After “{label(ids[pick] ?? '')}
            ”:
          </p>
          <div className="row">
            {all.map((x) => (
              <button type="button" className="bt" key={x.id} onClick={() => add(x.id)}>
                + {x.label}
              </button>
            ))}
            <button
              type="button"
              className="bt"
              aria-label="Instrumental, 8 bars"
              onClick={() => bars('Instrumental', 8)}
            >
              + Instrumental, 8 bars
            </button>
          </div>
          <Pick
            label={`Key change from “${label(ids[pick] ?? '')}”`}
            value={rises.find((x) => x.at === pick)?.by ?? 0}
            of={[
              [0, s.key ? `No change (${keyThere(0)})` : 'No change'],
              [1, s.key ? `+½ (${keyThere(1)})` : 'Up ½'],
              [2, s.key ? `+1 (${keyThere(2)})` : 'Up 1'],
            ]}
            onPick={(by) =>
              setRises([...rises.filter((x) => x.at !== pick), ...(by ? [{ at: pick, by }] : [])])
            }
          />
          <div className="row">
            <button
              type="button"
              className="bt danger"
              disabled={ids.length < 2}
              onClick={() => {
                setIds(ids.filter((_, i) => i !== pick));
                setRises(
                  rises.filter((r) => r.at !== pick).map((r) => (r.at > pick ? { ...r, at: r.at - 1 } : r)),
                );
                setPick(Math.max(0, pick - 1));
              }}
            >
              Take “{label(ids[pick] ?? '')}” out
            </button>
          </div>
          <hr />
          <div className="row end">
            <button type="button" className="bt go" disabled={!changed} onClick={save}>
              For everyone
            </button>
            {!changed && <small>Change the order above to apply</small>}
            <button
              type="button"
              className="bt danger tempo-reset"
              onClick={() => {
                b.change(p.plan!, s, { skipped: !s.skipped });
                p.onClose();
              }}
            >
              {s.skipped ? 'Put the song back in' : 'Leave the song out'}
            </button>
          </div>
          <p className="soft">New words need slides: those are made in Booth.</p>
        </>
      )}
    </Sheet>
  );
}
const risesText = (r: { at: number; by: number }[]) =>
  [...r]
    .sort((a, b) => a.at - b.at)
    .map((x) => `${x.at}+${x.by}`)
    .join();

const USUAL = [
  'Drums out',
  'Keys only',
  'Build',
  'Soft',
  'Hold',
  'Cut',
  '2×',
  'All in',
  'Vocals only',
  'Tag',
];

export function NoteSheet(p: {
  s: PlannedSong;
  step: number;
  plan: string | undefined;
  onHere: () => void;
  onClose: () => void;
}) {
  const b = useBand();
  const st = p.s.steps[p.step];
  const sec = p.s.sections.find((x) => x.id === st?.section);
  const guest = !!b.me?.guest;
  const [who, setWho] = useState<BandWho>(guest || !p.plan ? 'me' : 'all');
  const [once, setOnce] = useState(false);
  const [keep, setKeep] = useState(!p.plan);
  const [text, setText] = useState('');
  const [typing, setTyping] = useState(false);
  if (!st || !sec) return null;
  const add = (t: string) => {
    if (!t.trim()) return;
    b.write(
      'note',
      newId(),
      {
        song: p.s.song,
        section: st.section,
        text: t.trim(),
        label: sec.label,
        ...(once && st.of > 1 ? { nth: st.nth } : {}),
        ...(keep || !p.plan ? {} : { plan: p.plan }),
      },
      who,
    );
    p.onClose();
  };
  const wrong = (line: number, chord: string | undefined, words: string) => {
    const id = newId();
    b.write(
      'wrong',
      id,
      {
        song: p.s.song,
        section: st.section,
        line,
        words,
        ...(chord ? { chord } : {}),
        ...(p.plan ? { plan: p.plan } : {}),
      },
      'all',
    );
    b.tell('Marked for after the service.', {
      label: 'Take it back',
      run: () => b.write('wrong', id, undefined),
    });
    p.onClose();
  };
  const here = notesAt(p.s, st, p.plan);
  const leading = b.leading();
  return (
    <Sheet title={sec.label} onClose={p.onClose}>
      <div className="row">
        <button type="button" className="bt go" onClick={p.onHere}>
          {leading ? 'Everyone here' : 'Go here'}
        </button>
      </div>
      <hr />
      {here.map(({ doc, data }) => (
        <p key={doc.id} className="had">
          <em className={`note ${doc.who === 'me' ? 'me' : ''}`}>{data.text}</em>
          <small>{doc.who === 'me' ? 'Only you' : `Everyone · ${doc.by ?? ''}`}</small>
          {(doc.who === 'me' || !guest) && (
            <button type="button" className="bt" onClick={() => b.write('note', doc.id, undefined)}>
              Take it back
            </button>
          )}
          {data.plan && (doc.who === 'me' || !guest) && (
            <button
              type="button"
              className="bt"
              onClick={() => {
                const { plan: _p, ...rest } = data;
                b.write('note', doc.id, rest);
              }}
            >
              Keep for the song
            </button>
          )}
        </p>
      ))}
      {!guest && (
        <Pick<BandWho>
          label="A note for"
          value={who}
          of={[
            ['all', 'Everyone'],
            ['me', 'Only me'],
          ]}
          onPick={setWho}
        />
      )}
      <div className="row">
        {USUAL.map((t) => (
          <button type="button" className="bt" key={t} onClick={() => add(t)}>
            {t}
          </button>
        ))}
        <button type="button" className="bt" onClick={() => setTyping(true)}>
          Type …
        </button>
      </div>
      {typing && (
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            add(text);
          }}
        >
          <input
            autoFocus
            aria-label="Your own words"
            maxLength={300}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" className="bt go">
            Save
          </button>
          <small>
            No keyboard? A pedal counts as one, and the iPad hides its own. Switch the pedal off, or use a
            usual word.
          </small>
        </form>
      )}
      <div className="row">
        {st.of > 1 && (
          <label>
            <input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} /> Only the{' '}
            {['first', 'second', 'third', 'fourth'][st.nth - 1] ?? `${st.nth}th`} time
          </label>
        )}
        {p.plan && (
          <div className="keep-wrap">
            <label>
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep for
              the song
            </label>
            <small>Stays on this song for future Sundays (unchecked = today’s set only).</small>
          </div>
        )}
      </div>
      {!guest && (
        <details>
          <summary>Something is wrong here</summary>
          <div className="wrongs">
            {sec.lines.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a line has no name of its own
              <p key={i}>
                {l.chords.map((c, j) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: as above
                  <button type="button" className="bt" key={j} onClick={() => wrong(i, c.c, l.text)}>
                    {c.c}
                  </button>
                ))}
                <button type="button" className="bt words" onClick={() => wrong(i, undefined, l.text)}>
                  {l.text.trim() || 'This line'}
                </button>
              </p>
            ))}
          </div>
        </details>
      )}
    </Sheet>
  );
}

export function Instruments(p: { value: Instrument | undefined; onPick: (i: Instrument) => void }) {
  return (
    <Pick
      label="What do you play?"
      hint="It only sets how charts begin. Everything can be changed."
      value={p.value}
      of={INSTRUMENTS.map((i) => [i, NAMES[i]] as const)}
      onPick={p.onPick}
    />
  );
}

const PREVIEW_KEY = keyOf('G')!;
const PREVIEW_SECTIONS: readonly { section: BandSection; note: string; me?: boolean; now?: boolean }[] = [
  {
    section: {
      id: 'preview-v1',
      label: 'Verse 1',
      short: 'V1',
      lines: [
        { text: '', chords: [], note: 'Softly, 4 bars in' },
        {
          text: 'Amazing grace, how sweet the sound',
          chords: [
            { at: 0, c: 'G' },
            { at: 15, c: 'C' },
            { at: 29, c: 'G' },
          ],
        },
        {
          text: 'That saved a wretch like me',
          chords: [
            { at: 0, c: 'Em7' },
            { at: 13, c: 'D' },
            { at: 25, c: 'G' },
          ],
        },
      ],
    },
    note: 'Keys & pad only',
    now: true,
  },
  {
    section: {
      id: 'preview-c1',
      label: 'Chorus',
      short: 'C',
      lines: [
        {
          text: '|   |   |   |   |',
          chords: [
            { at: 2, c: 'C' },
            { at: 6, c: 'G' },
            { at: 10, c: 'D' },
            { at: 14, c: 'Em7' },
          ],
          bars: true,
        },
        {
          text: 'I once was lost, but now am found',
          chords: [
            { at: 0, c: 'C' },
            { at: 17, c: 'G' },
            { at: 28, c: 'D' },
          ],
        },
        {
          text: 'Was blind, but now I see',
          chords: [
            { at: 0, c: 'Em7' },
            { at: 15, c: 'D' },
            { at: 21, c: 'G' },
          ],
        },
      ],
    },
    note: 'Build into drums',
    me: true,
  },
];

function ChartPreview() {
  const b = useBand();
  const me = b.mine();
  const size = me.size ?? 1;
  const cols = me.columns ?? 1;
  const layout = me.layout ?? 'pages';
  const theme = me.theme ?? 'dark';
  const pct = Math.round(size * 100);
  const flowStyle = { '--size': size, '--cols': cols } as CSSProperties;
  return (
    <div className="preview-wrap">
      <div className={`preview-card ${theme}`} aria-label="Chart preview">
        <div className="preview-bar">
          <span>Preview</span>
          <small>
            {pct}% · {cols === 2 ? 'Two columns' : 'One column'} ·{' '}
            {layout === 'scroll' ? 'Scrolling' : 'Pages'}
          </small>
        </div>
        <div className={`flow ${layout} preview-flow`} style={flowStyle}>
          {PREVIEW_SECTIONS.map(({ section, note, me: mine, now }) => (
            <section key={section.id} className={now ? 'now' : ''}>
              <div className="h">{section.label}</div>
              {me.folded ? (
                <em className="dot">●</em>
              ) : (
                <em className={`note${mine ? ' me' : ''}`}>{note}</em>
              )}
              <Lines
                section={section}
                from={PREVIEW_KEY}
                read={{
                  key: PREVIEW_KEY,
                  capo: 0,
                  as: me.show === 'numbers' ? 'numbers' : 'letters',
                }}
                words={me.show === 'words'}
                brief={!!me.brief}
              />
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

export function MyChart(p: { inSheet?: boolean } = {}) {
  const b = useBand();
  const me = b.mine();
  const size = me.size ?? 1;
  const Heading = p.inSheet ? 'h3' : 'h2';
  return (
    <div className="my-chart">
      <section className="chart-cat">
        <Heading className="chart-cat-h">How the chart looks</Heading>
        <Pick
          label="Show"
          value={me.brief ? 'brief' : (me.show ?? 'letters')}
          of={[
            ['letters', 'Chords'],
            ['numbers', 'Numbers'],
            ['words', 'Words only'],
            ['brief', 'Order and notes'],
          ]}
          onPick={(x) =>
            b.setMe(x === 'brief' ? { brief: true, show: 'letters' } : { brief: false, show: x as 'letters' })
          }
        />
        <div className="chart-visual">
          <div className="chart-opts">
            <fieldset className="pick">
              <legend>Size</legend>
              <div className="size-row">
                <button
                  type="button"
                  className="bt"
                  aria-label="Smaller"
                  disabled={size <= 0.6}
                  onClick={() => b.setMe({ size: Math.max(0.6, Math.round((size - 0.15) * 100) / 100) })}
                >
                  A−
                </button>
                <output className="size-val" aria-live="polite">
                  {Math.round(size * 100)}%
                </output>
                <button
                  type="button"
                  className="bt"
                  aria-label="Larger"
                  disabled={size >= 3}
                  onClick={() => b.setMe({ size: Math.min(3, Math.round((size + 0.15) * 100) / 100) })}
                >
                  A+
                </button>
              </div>
            </fieldset>
            <Pick
              label="Columns"
              value={me.columns ?? 1}
              of={[
                [1, 'One'],
                [2, 'Two'],
              ]}
              onPick={(columns) => b.setMe({ columns })}
            />
            <Pick
              label="Pages or scrolling"
              value={me.layout ?? 'pages'}
              of={[
                ['pages', 'Pages'],
                ['scroll', 'Scrolling'],
              ]}
              onPick={(layout) => b.setMe({ layout })}
            />
            <Pick
              label="Colours"
              value={me.theme ?? 'dark'}
              of={[
                ['dark', 'Dark'],
                ['light', 'Light'],
              ]}
              onPick={(theme) => b.setMe({ theme })}
            />
            <Pick
              label="Notes"
              value={!!me.folded}
              of={[
                [false, 'Shown'],
                [true, 'Folded away'],
              ]}
              onPick={(folded) => b.setMe({ folded })}
            />
          </div>
          <ChartPreview />
        </div>
        <Instruments
          value={me.instrument}
          onPick={(i) =>
            b.write('me', 'me', {
              ...startsWith[i],
              ...(me.theme ? { theme: me.theme } : {}),
              ...(me.turns ? { turns: me.turns } : {}),
            })
          }
        />
      </section>
      <section className="chart-cat">
        <Heading className="chart-cat-h">Turning pages and pedal</Heading>
        <Pick
          label="A PDF turns"
          value={!!me.half}
          of={[
            [false, 'A page'],
            [true, 'Half a page'],
          ]}
          onPick={(half) => b.setMe({ half })}
        />
        <Turns />
        <Pick
          label="My pedal"
          value={me.pedal?.swap ? 'swap' : 'usual'}
          of={[
            ['usual', 'Right goes on'],
            ['swap', 'Left goes on'],
          ]}
          onPick={(x) => b.setMe({ pedal: { ...me.pedal, swap: x === 'swap' } })}
        />
        <Pick
          label="The pedal moves"
          value={!!me.pedal?.within}
          of={[
            [false, 'Page by page'],
            [true, 'Inside the section: it never leaves the band'],
          ]}
          onPick={(within) => b.setMe({ pedal: { ...me.pedal, within } })}
        />
      </section>
    </div>
  );
}
const TURNS_HINT = {
  band: 'Follows the leader’s song and section turns.',
  song: 'Switches songs with the leader; you turn sections yourself.',
  me: 'Your chart only moves when you turn it.',
} as const;
export function Turns() {
  const b = useBand();
  const value = b.mine().turns ?? 'band';
  return (
    <Pick
      label="Who turns my pages"
      hint={TURNS_HINT[value]}
      value={value}
      of={[
        ['band', 'The band'],
        ['song', 'The band, by the song'],
        ['me', 'Me'],
      ]}
      onPick={(turns) => b.setMe({ turns })}
    />
  );
}

export function ViewSheet(p: {
  s: PlannedSong;
  song: BandSong | undefined;
  alone: Alone;
  onAlone: (a: Alone) => void;
  rolling: boolean;
  onRoll: (x: boolean) => void;
  speed: number;
  onSpeed: (x: number) => void;
  onClose: () => void;
}) {
  const b = useBand();
  const mine = b.doc('mine', p.s.song) ?? {};
  const pdfs = p.song?.pdfs ?? [];
  return (
    <Sheet title="My chart" onClose={p.onClose} wide>
      {pdfs.length > 0 && (
        <Pick
          label="This song opens as"
          value={mine.open ?? ''}
          of={[
            ['chart', 'Chord chart'] as const,
            ...pdfs.map((x) => [x.first ?? x.id, `${x.name}${x.key ? ` (${x.key})` : ''}`] as const),
          ]}
          onPick={(open) => b.write('mine', p.s.song, { ...mine, open })}
        />
      )}
      {(p.song?.links ?? []).length > 0 && (
        <fieldset className="pick">
          <legend>Recordings</legend>
          {p.song!.links!.map((l) => (
            <div key={l.id} className="link">
              <a className="bt" href={l.url} target="_blank" rel="noreferrer">
                ▶ {l.name}
              </a>
              <small>
                {[
                  l.key && `in ${l.key}`,
                  l.otherOrder && 'not our order',
                  l.dead && 'reported: does not open',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
              {!b.me?.guest && (
                <button
                  type="button"
                  className="bt"
                  onClick={() => {
                    const id = newId();
                    b.write(
                      'wrong',
                      id,
                      {
                        song: p.s.song,
                        section: 'link',
                        line: 0,
                        words: `The recording “${l.name}” does not open`,
                      },
                      'all',
                    );
                    b.tell('Whoever prepares the songs sees it.', {
                      label: 'Take it back',
                      run: () => b.write('wrong', id, undefined),
                    });
                    p.onClose();
                  }}
                >
                  It does not open
                </button>
              )}
            </div>
          ))}
        </fieldset>
      )}
      <Pick
        label="Practise"
        value={p.rolling}
        of={[
          [false, 'I turn'],
          [true, 'Scroll by itself'],
        ]}
        onPick={p.onRoll}
      />
      <Pick
        label="At the tempo"
        value={p.speed}
        of={[
          [0.7, '70%'],
          [0.8, '80%'],
          [0.9, '90%'],
          [1, 'As it is'],
        ]}
        onPick={p.onSpeed}
      />
      <Pick
        label="Again and again"
        value={!!p.alone.loop}
        of={[
          [false, 'The whole song'],
          [true, 'This section'],
        ]}
        onPick={(loop) => p.onAlone({ ...p.alone, loop })}
      />
      <Pick
        label="Into the next song"
        value={!!p.alone.into}
        of={[
          [false, 'Only this one'],
          [true, 'Show how the next one begins'],
        ]}
        onPick={(into) => p.onAlone({ ...p.alone, into })}
      />
      <Pick
        label="By heart: hide words"
        value={p.alone.hide ?? 0}
        of={[
          [0, 'None'],
          [1, 'A few'],
          [2, 'Half'],
          [3, 'All'],
        ]}
        onPick={(hide) => p.onAlone({ ...p.alone, hide })}
      />
      <Pick
        label="Order"
        value={!!p.alone.own}
        of={[
          [false, 'As we play it'],
          [true, 'The song’s own, until I close it'],
        ]}
        onPick={(own) => p.onAlone({ ...p.alone, own })}
      />
      {p.song && twoLanguages(p.song) && (
        <Pick
          label="Language"
          value={b.mine().lang ?? 'both'}
          of={[
            ['both', 'Both'],
            ['han', '中文'],
            ['other', 'Without 中文'],
          ]}
          onPick={(lang) => b.setMe({ lang })}
        />
      )}
      <hr />
      <MyChart inSheet />
    </Sheet>
  );
}

export function WhoSheet(p: {
  plan: BandPlan | undefined;
  withWho: With | undefined;
  stay: boolean;
  onStay: (x: boolean) => void;
  onClose: () => void;
}) {
  const b = useBand();
  const lead = b.lead_();
  const n = b.talk?.linked() ?? 0;
  return (
    <Sheet title="Who turns" onClose={p.onClose}>
      <Turns />
      {!b.now.live.from && (b.mine().turns ?? 'band') !== 'me' && (
        <p className="soft">No one is leading yet — you can turn pages yourself or take the lead below.</p>
      )}
      {p.withWho && (
        <button
          type="button"
          className="bt"
          onClick={() => {
            p.onStay(!p.stay);
            p.onClose();
          }}
        >
          {p.stay ? 'Go on with the band' : 'Stay here for this song'}
        </button>
      )}
      {p.plan && !b.me?.guest && (
        <>
          <hr />
          <div className="row">
            {b.leading() ? (
              <button
                type="button"
                className="bt go"
                onClick={() => {
                  b.stopLeading();
                  p.onClose();
                }}
              >
                Stop leading
              </button>
            ) : (
              <button
                type="button"
                className="bt go"
                onClick={() => {
                  b.lead(p.plan!.id);
                  p.onClose();
                }}
              >
                {lead ? `Lead instead of ${lead.by}` : 'Lead the band'}
              </button>
            )}
            <small>
              Whoever leads turns the charts of everyone who follows. Projection screens are unaffected.
            </small>
          </div>
        </>
      )}
      {b.rooms.length > 1 && (
        <Pick
          label="Room"
          hint="For today. It never changes by itself."
          value={b.here}
          of={b.rooms.map((r) => [r.id, r.runs ? `${r.name}: ${r.runs.name}` : r.name] as const)}
          onPick={(id) => b.goToRoom(id)}
        />
      )}
      <p className="soft">
        {b.hubLive ? 'Connected to hub. ' : 'Hub not in reach. '}
        {n ? `Linked to ${n} other ${n === 1 ? 'device' : 'devices'}: it goes on without the hub.` : ''}
      </p>
      {!b.hubLive && !n && <LinkByCode />}
    </Sheet>
  );
}

/** Two devices introduced to each other without the hub: a code each way (CONN-7). */
export function LinkByCode() {
  const [show, setShow] = useState<string>();
  const [scan, setScan] = useState(false);
  const [done, setDone] = useState(false);
  if (done) return <p>Linked.</p>;
  return (
    <div className="link">
      <p>To hear the others without the hub, show your code to somebody who hears them, or scan theirs.</p>
      <div className="row">
        <button type="button" className="bt go" onClick={() => void band.talk?.showCode().then(setShow)}>
          Show my code
        </button>
        <button type="button" className="bt" onClick={() => setScan(true)}>
          Scan a code
        </button>
      </div>
      {show && <Qr text={show} label="Hold this in front of the other iPad" />}
      {scan && (
        <Scan
          onText={(t) =>
            void band.talk?.readCode(t).then((r) => {
              if (!r) return;
              setScan(false);
              if ('show' in r) setShow(r.show);
              else setDone(true);
            })
          }
        />
      )}
    </div>
  );
}
import { Qr, Scan } from './qr.tsx';
