import type { Cue, Slide } from '@ordo/domain';

export type GridTile = { cue: Cue; slide: Slide; n: number };
export type GridPart = { key: string; label: string; hidden: boolean; tiles: GridTile[] };
export type GridGroup = { key: string; song?: string; tiles: GridTile[]; parts: GridPart[] };

/** The slides of a show as its grid has them: a song's by its sections (design/31 W14), the others as they come. */
export function gridGroups(cues: readonly Cue[], slides: readonly Slide[]): GridGroup[] {
  const byId = new Map(slides.map((s) => [s.id, s]));
  const out: GridGroup[] = [];
  let use: string | undefined;
  let n = 0;
  for (const cue of cues) {
    if (cue.kind !== 'slide') continue;
    n++;
    const slide = byId.get(cue.slideId ?? '');
    if (!slide) continue;
    const { song } = slide;
    let g = out.at(-1);
    if (!g || use !== song?.use) {
      g = { key: `${cue.index}`, ...(song ? { song: song.title || 'Song' } : {}), tiles: [], parts: [] };
      out.push(g);
    }
    use = song?.use;
    const tile = { cue, slide, n };
    g.tiles.push(tile);
    if (!song) continue;
    let part = g.parts.at(-1);
    if (!part || part.key.split(' ')[1] !== song.part) {
      part = { key: `${cue.index} ${song.part}`, label: song.label, hidden: true, tiles: [] };
      g.parts.push(part);
    }
    part.tiles.push(tile);
    part.hidden &&= !!cue.hidden;
  }
  return out;
}
