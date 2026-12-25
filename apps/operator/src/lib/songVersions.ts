import { isTitleSectionId, type Presentation } from '@ordo/domain';
import { songWords } from '../views/editor/ops/deckSongs.ts';
import { normalize, presentationDoc } from './search.ts';

/** A title without what tells versions apart: "Grace (Youth)" and "Grace - 2024" are both "grace". */
const family = (title: string) => normalize(title.replace(/[([].*$|\s[-–—]\s.*$/g, '')) || normalize(title);

/** Songs whose title or words have all of `query`, those with it in the title first. */
export function findSongs(all: readonly Presentation[], query: string, limit = 60): Presentation[] {
  const q = normalize(query);
  const terms = q.split(' ').filter(Boolean);
  const scored: { p: Presentation; s: number }[] = [];
  for (const p of all) {
    if (p.kind !== 'song' || p.archived || !p.sections.some((s) => s.slides.length)) continue;
    const d = presentationDoc(p);
    if (!terms.every((t) => d.h.includes(t))) continue;
    // A line typed as it is sung comes before the same words here and there.
    const s = !q || d.t.startsWith(q) ? 0 : d.t.includes(q) ? 1 : d.h.includes(q) ? 2 : 3;
    scored.push({ p, s });
  }
  return scored
    .sort((a, b) => a.s - b.s || a.p.title.localeCompare(b.p.title))
    .slice(0, limit)
    .map((x) => x.p);
}

/** The library's other versions of `song`, itself first: the same title, or the same CCLI number. */
export function versionsOf(all: readonly Presentation[], song: Presentation): Presentation[] {
  const f = family(song.title);
  const same = (p: Presentation) =>
    p.kind === 'song' &&
    !p.archived &&
    p.id !== song.id &&
    (family(p.title) === f || (!!song.meta.ccli && p.meta.ccli === song.meta.ccli));
  return [song, ...all.filter(same).sort((a, b) => a.title.localeCompare(b.title))];
}

export type VersionText = { label: string; lines: { text: string; only: boolean }[] }[];

/** The words of each version by section; `only`: a line that at least one of the others does not have. */
export function compareVersions(songs: readonly Presentation[]): VersionText[] {
  const texts = songs.map((p) =>
    p.sections
      .filter((s) => s.slides.length && !isTitleSectionId(s.id))
      .map((s) => ({
        label: s.label,
        lines: s.slides.flatMap((x) => songWords(x).split('\n')).filter((l) => l.trim()),
      })),
  );
  const has = texts.map((t) => new Set(t.flatMap((s) => s.lines.map(normalize))));
  return texts.map((t) =>
    t.map((s) => ({
      label: s.label,
      lines: s.lines.map((text) => ({ text, only: has.some((h) => !h.has(normalize(text))) })),
    })),
  );
}
