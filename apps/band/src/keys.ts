/** The key each section is in: a song can go up on its way by the plan, and can change key in its own chart. */
import {
  type BandSection,
  keyBy,
  keyName,
  keyOfStep,
  parseKey,
  type PlannedSong,
  sameKey,
  type SongKey,
  startKeys,
  type Step,
  stepsBetween,
} from '@ordo/domain';

/** The key each section starts in, as the song is written. */
export function startsOf(sections: readonly BandSection[], from: SongKey | null): Map<string, SongKey> {
  return from
    ? startKeys(
        sections.map((x) => ({ id: x.id, chart: x.lines })),
        from,
      )
    : new Map();
}
/** A key written in the song, as it is where the song is read in `key`; the same as readChart. */
const moved = (k: string, from: SongKey | null, key: string | undefined): string | undefined => {
  const to = parseKey(key);
  return from && to && !sameKey(k, keyName(from)) ? keyBy(k, stepsBetween(from, to)) : key;
};
/** The key a section starts in, `up` half steps higher than planned for the song, where the song is read in `read`. */
export function keyAtSection(
  s: Pick<PlannedSong, 'sections' | 'usual' | 'key'>,
  section: string | undefined,
  read: string | undefined,
  up = 0,
): string | undefined {
  const from = parseKey(s.usual ?? s.key);
  const began = section && startsOf(s.sections, from).get(section);
  const key = keyOfStep(read, up);
  return began ? moved(keyName(began), from, key) : key;
}
export type StepKey = {
  /** The song's key here, for its chords; and the one this section starts in. */
  key: string | undefined;
  at: string | undefined;
  /** How far the plan goes up or down here. */
  by: number;
  /** Another key than at the top or just before. Numbers are the same in every key, so there it is named. */
  other: boolean;
};
/** For each place of the order. */
export function keysOfSteps(
  s: Pick<PlannedSong, 'sections' | 'usual' | 'key'>,
  steps: readonly Step[],
  read: string | undefined,
): StepKey[] {
  const from = parseKey(s.usual ?? s.key);
  let last = read;
  return steps.map((st, i) => {
    const key = keyOfStep(read, st.up);
    const at = keyAtSection(s, st.section, read, st.up);
    const other = !!at && !(sameKey(at, read) && sameKey(at, last));
    const turn = s.sections.find((x) => x.id === st.section)?.lines.findLast((l) => parseKey(l.key))?.key;
    last = turn ? moved(turn, from, key) : at;
    return { key, at, by: st.up - (steps[i - 1]?.up ?? 0), other };
  });
}
