import type { ManifestFile } from '@ordo/domain';

/** How many cues past the live one count as "near": their pictures are fetched with the media images. */
export const FILL_NEAR_CUES = 3;

export type FillRanks = {
  fonts: ReadonlySet<string>;
  /** Picture files of the live cue and the next FILL_NEAR_CUES cues. */
  near: ReadonlySet<string>;
  /** Picture file -> its distance in cues from the live position (forward, wrapping). Not a medium's or a font's. */
  pictures: ReadonlyMap<string, number>;
};

/**
 * The fill's order (guidance 63 step 2): what has no fallback first. A font 0; a media image, or a picture of a
 * near cue, 1; other media (video, audio) 2; the remaining pictures 3, nearest cue first. A picture has a fallback
 * (the live draw), a media image or a clip has none. Stable within a rank (manifest order). With no pictures this
 * is the order the fill had before B1: fonts, images, the rest.
 */
export function fillOrder(files: readonly ManifestFile[], o: FillRanks): ManifestFile[] {
  const rank = (f: ManifestFile) => {
    if (o.fonts.has(f.hash)) return 0;
    if (o.pictures.has(f.hash)) return o.near.has(f.hash) ? 1 : 3;
    return f.mime.startsWith('image/') ? 1 : 2;
  };
  return files
    .map((f, i) => ({ f, i, r: rank(f) }))
    .sort(
      (a, b) =>
        a.r - b.r ||
        (a.r === 3 ? (o.pictures.get(a.f.hash) ?? 0) - (o.pictures.get(b.f.hash) ?? 0) : 0) ||
        a.i - b.i,
    )
    .map((x) => x.f);
}

/**
 * The picture ranks from the service: each row no wider than `maxWidth` (the only ones a screen fetches) whose file
 * is not also a medium's or a font's (a shared hash ranks as media) gets the smallest forward distance, in cues,
 * from `live` to a cue showing its slide (a slide used twice takes the nearer). No live cue: playlist order.
 */
export function pictureRanks(
  cues: readonly { presentationId?: string; slideId?: string }[],
  live: number | undefined,
  rows: readonly { presentationId: string; slideId: string; size: number; file: string }[],
  notPictures: ReadonlySet<string>,
  maxWidth: number,
): { pictures: Map<string, number>; near: Set<string> } {
  const at = new Map<string, number[]>();
  cues.forEach((c, i) => {
    if (!c.presentationId || !c.slideId) return;
    const k = `${c.presentationId}\u0000${c.slideId}`;
    const l = at.get(k);
    if (l) l.push(i);
    else at.set(k, [i]);
  });
  const n = cues.length;
  const pictures = new Map<string, number>();
  for (const r of rows) {
    if (r.size > maxWidth || notPictures.has(r.file)) continue;
    const idx = at.get(`${r.presentationId}\u0000${r.slideId}`);
    if (!idx) continue;
    const d = Math.min(...idx.map((i) => (live === undefined ? i : (i - live + n) % n)));
    pictures.set(r.file, Math.min(d, pictures.get(r.file) ?? Number.POSITIVE_INFINITY));
  }
  const near = new Set<string>();
  if (live !== undefined) for (const [h, d] of pictures) if (d <= FILL_NEAR_CUES) near.add(h);
  return { pictures, near };
}

/** After a GO, far picture downloads wait this long (the GO's own draw is over or already judged late: Q123.a). */
export const FILL_YIELD_MS = 400;
/** A far picture download never waits longer than this (rapid GOs must not starve the fill for a whole song). */
export const FILL_YIELD_MAX_MS = 5000;

/**
 * How much longer a far picture download waits for live work (guidance 63 step 3); 0: go now. It waits while a
 * live job is drawing and until FILL_YIELD_MS after the last GO, never more than FILL_YIELD_MAX_MS in all.
 */
export function quietWait(o: {
  now: number;
  waitingSince: number;
  lastGoAt: number;
  liveBusy: boolean;
}): number {
  const cap = o.waitingSince + FILL_YIELD_MAX_MS - o.now;
  if (cap <= 0) return 0;
  if (o.liveBusy) return cap;
  return Math.max(0, Math.min(o.lastGoAt + FILL_YIELD_MS - o.now, cap));
}
