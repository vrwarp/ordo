import {
  capoShapes,
  chordsOf,
  guessKey,
  hasWords,
  chartGroups,
  keyName,
  keysLike,
  isChordNumber,
  movesWithKey,
  parseKey,
  type Presentation,
  readChart,
  type Section,
  sectionChart,
  type ShownChord,
  type ShownLine,
  startKeys,
} from '@ordo/domain';
import { useMemo, useState } from 'react';
import '../i18n/chartStrings.ts';
import { t } from '../i18n/index.ts';
import './songChart.css';

/** A song's chords over its words, in the key, with the capo and in the letters or numbers its reader chooses. */
export function SongChart({
  p,
  steps,
  onKey,
}: {
  p: Presentation;
  steps: readonly { key: string; section: Section }[];
  /** Give the song the key its chords look like; without it the reader may not. */
  onKey?: (key: string) => void;
}) {
  const from = parseKey(p.meta.key);
  const [chosen, setChosen] = useState<string>();
  const [capo, setCapo] = useState(0);
  const [as, setAs] = useState<'letters' | 'numbers' | 'words'>('letters');
  const key = parseKey(chosen) ?? from;
  const charts = useMemo(
    () => new Map(steps.map((s) => [s.section.id, sectionChart(s.section)] as const)),
    [steps],
  );
  const began = from ? startKeys(p.sections, from) : undefined;
  const lost = [...charts.values()]
    .flatMap((ls) => ls.flatMap((l) => l.chords))
    .filter((c) => c.check).length;
  const guess = from ? undefined : guessKey(chordsOf(p.sections));
  const unknown = chordsOf(steps.map((s) => s.section)).some((c) => !movesWithKey(c));
  return (
    <div className="song-chart" data-song-chart>
      {from && key ? (
        <div className="song-chart-options" role="group" aria-label={t('chart.options')}>
          <label>
            {t('chart.key')}
            <select value={keyName(key)} onChange={(e) => setChosen(e.target.value)}>
              {[...new Set([...keysLike(from), keyName(from)])].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          <label>
            {t('chart.capo')}
            <select
              value={capo}
              disabled={as !== 'letters'}
              onChange={(e) => setCapo(Number(e.target.value))}
            >
              <option value={0}>{t('chart.noCapo')}</option>
              {capoShapes(key)
                .filter((s) => s.capo)
                .map((s) => (
                  <option key={s.capo} value={s.capo}>
                    {t('chart.capoAt', { n: s.capo, key: s.reads })}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t('chart.as')}
            <select value={as} onChange={(e) => setAs(e.target.value as typeof as)}>
              <option value="letters">{t('chart.letters')}</option>
              <option value="numbers">{t('chart.numbers')}</option>
              <option value="words">{t('chart.words')}</option>
            </select>
          </label>
        </div>
      ) : (
        <p className="song-chart-key">
          {guess ? t('chart.guess', { key: guess }) : t('chart.noKey')}{' '}
          {guess && onKey && (
            <button type="button" className="small" onClick={() => onKey(guess)}>
              {t('chart.take', { key: guess })}
            </button>
          )}
        </p>
      )}
      {p.meta.capo && <p className="muted">{t('chart.wrote', { n: p.meta.capo })}</p>}
      {lost > 0 && (
        <p className="song-chart-lost" role="note">
          {t('chart.checks', { n: lost })}
        </p>
      )}
      {unknown && <p className="muted">{t('chart.unknowns')}</p>}
      {steps.map(({ key: id, section }) => (
        <section key={id} data-step={id}>
          {section.label && <h2 dir="auto">{section.label}</h2>}
          <SongLines
            numbers={as === 'numbers'}
            lines={
              as === 'words'
                ? (charts.get(section.id) ?? []).filter(hasWords).map((l) => ({ ...l, chords: [] }))
                : readChart(
                    charts.get(section.id) ?? [],
                    from,
                    { key: key ?? undefined, capo: as === 'numbers' ? 0 : capo, as },
                    began?.get(section.id),
                  )
            }
          />
        </section>
      ))}
    </div>
  );
}

function ChordName({ chord, numbers }: { chord: ShownChord; numbers?: boolean }) {
  const said = chord.c.startsWith('*');
  const why = chord.check
    ? 'check'
    : said || movesWithKey(chord.c) || (numbers && isChordNumber(chord.c))
      ? undefined
      : 'unknown';
  return (
    <span
      className="song-chord"
      data-said={said || undefined}
      data-look={why}
      title={why && t(`chart.${why}`)}
    >
      {said ? chord.c.slice(1) : chord.c}
    </span>
  );
}

/** Chart lines as they are, in the key they are in. */
export function SongLines({ lines, numbers }: { lines: readonly ShownLine[]; numbers?: boolean }) {
  return (
    <div className="song-lines">
      {lines.map((l, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines have no name, and may repeat
        <Line key={i} l={l} numbers={numbers} />
      ))}
    </div>
  );
}

function Line({ l, numbers }: { l: ShownLine; numbers?: boolean }) {
  if (l.note) return <p className="song-line-note">{l.note}</p>;
  if (l.key) return <p className="song-line-key">{t('chart.newKey', { key: l.key })}</p>;
  const groups = chartGroups(l);
  return (
    <p className="song-line" dir="auto" data-chords={l.chords.length ? true : undefined} data-bars={l.bars}>
      {groups.map((g, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a line's words have no name, and may repeat
        <span key={i} className="song-word">
          {g.map((x, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: as above
            <span key={k} className="song-piece">
              {x.chord && <ChordName numbers={numbers} chord={x.chord} />}
              <span className="song-text">{x.words}</span>
            </span>
          ))}
        </span>
      ))}
    </p>
  );
}
