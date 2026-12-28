/** The words of a section with their chords over them. */
import {
  type BandSection,
  chartGroups,
  hasWords,
  movesWithKey,
  oneLanguage,
  parseKey,
  type Reading,
  readChart,
  type ShownLine,
  type SongKey,
} from '@ordo/domain';
import { Fragment, memo } from 'react';

const Bars = ({ l }: { l: ShownLine }) => {
  let last = 0;
  const out: { t: string; chord: boolean }[] = [];
  for (const c of l.chords) {
    out.push({ t: l.text.slice(last, c.at), chord: false }, { t: c.c, chord: true });
    last = c.at;
  }
  out.push({ t: l.text.slice(last), chord: false });
  return (
    <div className="bars">
      {out.map((x, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one line, which is drawn anew as a whole
        <Fragment key={i}>{x.chord ? <b>{x.t}</b> : <i>{x.t}</i>}</Fragment>
      ))}
    </div>
  );
};

export const Lines = memo(function Lines(p: {
  section: BandSection;
  from: SongKey | null;
  read: Reading;
  began?: SongKey;
  words?: boolean;
  brief?: boolean;
  lang?: 'both' | 'han' | 'other';
}) {
  let lines = readChart(p.section.lines, p.from, p.read, p.began);
  if (p.lang && p.lang !== 'both') lines = oneLanguage(lines, p.lang);
  // Who sings has no use for bars and chords; who plays drums has none for the words.
  if (p.words) lines = lines.map((l) => ({ ...l, chords: [] })).filter((l) => hasWords(l) || l.note);
  if (p.brief) lines = lines.filter((l) => l.bars || l.note || l.key);
  return (
    <>
      {lines.map((l, i) => {
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a line has no name of its own
          <Fragment key={i}>
            {l.note && <div className="dir">{l.note}</div>}
            {l.key && <div className="dir">Key: {l.key}</div>}
            {l.bars ? (
              <Bars l={l} />
            ) : (
              l.text.trim() !== '' && (
                <div className={`ln${l.chords.length ? '' : ' plain'}`}>
                  {chartGroups(l).map((g, j) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: as above
                    <span className="g" key={j}>
                      {g.map((c, k) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: as above
                        <span key={k}>
                          {!!l.chords.length && (
                            <b
                              className={c.chord && (c.chord.check || !movesWithKey(c.chord.c)) ? 'odd' : ''}
                            >
                              {c.chord?.c ?? ''}
                            </b>
                          )}
                          {c.words}
                        </span>
                      ))}
                    </span>
                  ))}
                </div>
              )
            )}
          </Fragment>
        );
      })}
    </>
  );
});

export const keyOf = (k: string | undefined): SongKey | undefined => parseKey(k) ?? undefined;
