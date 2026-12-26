/**
 * Song-section swell for generated backgrounds (design/32 §5.7): maps a slide cue's section label
 * (Verse, Chorus, Bridge, Tag, Intro, Prayer, etc.) to a target light/openness level in 0..1, and eases
 * smoothly between levels without jumps or flashing.
 */

/** Steady level when Swell is off or a section label is unrecognised. */
export const SWELL_DEFAULT = 0.5;

/** Named song moments the mixer lets a designer preview. */
export const SWELL_SECTIONS = [
  { id: 'quiet', label: 'Quiet', level: 0.2 },
  { id: 'verse', label: 'Verse', level: 0.32 },
  { id: 'pre', label: 'Pre-chorus', level: 0.55 },
  { id: 'chorus', label: 'Chorus', level: 0.78 },
  { id: 'bridge', label: 'Bridge', level: 0.95 },
  { id: 'tag', label: 'Tag', level: 0.42 },
] as const;

/** Easing durations (ms) for a full 0..1 swing: 4 s rising, 8 s settling. */
export const SWELL_UP_MS = 4000;
export const SWELL_DOWN_MS = 8000;

/** Maps a cue's section label (e.g. "Verse 1", "Pre-Chorus", "Bridge 2") to a swell level 0..1. */
export function swellLevel(sectionLabel?: string): number {
  if (!sectionLabel) return SWELL_DEFAULT;
  const s = sectionLabel
    .toLowerCase()
    .replace(/[^a-z]+/g, ' ')
    .trim();
  if (!s) return SWELL_DEFAULT;
  if (/\b(pre\s*chorus|prechorus|pre\s*refrain|lift|build|turnaround)\b/.test(s)) return 0.55;
  if (/\b(bridge|vamp|climax|peak|solo|channel)\b/.test(s)) return 0.95;
  if (/\b(chorus|refrain|hook|response|alleluia|hallelujah|gloria)\b/.test(s)) return 0.78;
  if (/\b(tag|coda|reprise)\b/.test(s)) return 0.42;
  if (/\b(verse|stanza|v)\b/.test(s)) return 0.32;
  if (
    /\b(intro|outro|ending|prayer|selah|interlude|instrumental|spoken|reading|scripture|meditation|blank|title)\b/.test(
      s,
    )
  )
    return 0.2;
  return SWELL_DEFAULT;
}

/** Advances an eased swell level toward `target` by `dtMs` using asymmetric rise/fall rates. */
export function stepSwell(
  current: number,
  target: number,
  dtMs: number,
  upMs = SWELL_UP_MS,
  downMs = SWELL_DOWN_MS,
): number {
  const diff = target - current;
  if (dtMs <= 0 || Math.abs(diff) < 1e-4) return target;
  const dur = diff > 0 ? upMs : downMs;
  const step = Math.min(Math.abs(diff), dtMs / Math.max(1, dur));
  const next = current + Math.sign(diff) * step;
  return Math.abs(target - next) < 1e-4 ? target : next;
}
