import { DEFAULT_THEME, type Presentation, type Slide } from '@ordo/domain';
import type { Change, Library } from './library.ts';

/*
 * For a while words added on a phone got a box in fractions of a slide where slides count pixels, so they were
 * drawn in less than one pixel. Such a box becomes the lyric box of the deck's theme, as if it was made today. Each deck
 * gets a new version, so its history has the one before.
 */

/** The boxes phones wrote: of a pasted song, and of a slide with text. Nobody makes such a box by hand. */
const WROTE = [
  { x: 0.08, y: 0.25, w: 0.84, h: 0.5 },
  { x: 0.08, y: 0.28, w: 0.84, h: 0.28 },
] as const;
type Box = Presentation['sections'][number]['slides'][number]['objects'][number]['box'];
const wrong = (b: Box) => WROTE.some((w) => b.x === w.x && b.y === w.y && b.w === w.w && b.h === w.h);

const repaired = (s: Slide, box: Box): Slide =>
  s.objects.some((o) => o.type === 'text' && wrong(o.box))
    ? {
        ...s,
        objects: s.objects.map((o) => (o.type === 'text' && wrong(o.box) ? { ...o, box: { ...box } } : o)),
      }
    : s;

/** How many decks and songs it repaired. One that cannot be saved is left as it is (`failed`). */
export function repairPhoneBoxes(
  lib: Pick<Library, 'db' | 'presentations' | 'themes' | 'savePresentation' | 'emit'>,
  failed: (id: string, e: unknown) => void = () => undefined,
): number {
  const rows = lib.db.prepare(`SELECT id FROM presentations WHERE json LIKE '%"w":0.84,%'`).all() as {
    id: string;
  }[];
  const changes: Change[] = [];
  for (const { id } of rows) {
    try {
      const p = lib.presentations.must(id);
      const box = (lib.themes.get(p.themeId ?? '') ?? DEFAULT_THEME).lyricBox;
      const sections = p.sections.map((x) => ({ ...x, slides: x.slides.map((s) => repaired(s, box)) }));
      if (!sections.some((x, i) => x.slides.some((s, j) => s !== p.sections[i]!.slides[j]))) continue;
      const entity = lib.savePresentation({ ...p, sections }, { expectedRev: p.rev, by: 'ordo' });
      changes.push({ kind: 'presentation', id, rev: entity.rev, entity });
    } catch (e) {
      failed(id, e);
    }
  }
  if (changes.length) lib.emit(changes);
  return changes.length;
}
