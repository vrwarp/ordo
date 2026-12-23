import { squash } from './fontname.ts';

/*
 * How ProPresenter on a Mac spaces the lines of a face: the ascent, descent and line gap of the face as macOS
 * reads them, in ems. ordo's pitch is `lineHeight` x size whatever the face, and the machine that shows the
 * slide often lacks the Mac's face and draws one with other metrics, so the importer writes the pitch and
 * the shift of the baseline into the slide from this table instead of asking the renderer's fonts.
 */

export type FaceMetrics = { asc: number; desc: number; gap: number };

const HELVETICA: FaceMetrics = { asc: 0.96, desc: 0.24, gap: 0 };
const TIMES: FaceMetrics = { asc: 0.891, desc: 0.216, gap: 0.042 };

/** By squashed family. Measured to a quarter pixel, but for the second group (baselines within 1 px) and the last (2 px). */
const METRICS: ReadonlyMap<string, FaceMetrics> = new Map([
  ['helvetica', HELVETICA],
  ['times', TIMES],
  ['timesnewroman', TIMES],
  ['arial', { asc: 0.905, desc: 0.212, gap: 0.033 }],
  ['helveticaneue', { asc: 0.952, desc: 0.213, gap: 0.028 }],
  ['applesdgothicneo', { asc: 0.9, desc: 0.3, gap: 0 }],

  // The pitch is what the faces' own numbers add up to, but the text sits lower (Avenir) or higher than those
  // have it: the split between ascent and descent is read off the slides.
  ['avenir', { asc: 1.043, desc: 0.323, gap: 0 }],
  ['centurygothic', { asc: 0.98, desc: 0.245, gap: 0 }],
  ['comicsansms', { asc: 1.08, desc: 0.313, gap: 0 }],

  ['futura', { asc: 1.039, desc: 0.26, gap: 0.029 }],
  ['georgia', { asc: 0.917, desc: 0.219, gap: 0 }],
]);

/** Faces whose bold is spaced differently. */
const BOLD_METRICS: ReadonlyMap<string, FaceMetrics> = new Map([
  ['helveticaneue', { asc: 0.975, desc: 0.217, gap: 0.029 }],
]);

/** The metrics of `family` (any spelling). ProPresenter draws a font it lacks in Helvetica, so that is the default. */
export function faceMetrics(family: string, weight = 400): FaceMetrics {
  const k = squash(family);
  const find = (key: string) => (weight >= 600 ? BOLD_METRICS.get(key) : undefined) ?? METRICS.get(key);
  return find(k) ?? find(k.replace(/(psmt|ps|mt)$/, '')) ?? HELVETICA;
}

/** The metrics at `sizePx`, in px: macOS rounds each to whole pixels, so a line of Times 70 is 80 px, not 80.4. */
export function faceMetricsPx(family: string, weight: number, sizePx: number): FaceMetrics {
  const m = faceMetrics(family, weight);
  return {
    asc: Math.round(m.asc * sizePx),
    desc: Math.round(m.desc * sizePx),
    gap: Math.round(m.gap * sizePx),
  };
}

/** Line pitch in ems, unrounded. */
export function naturalLineHeight(family: string, weight: number): number {
  const m = faceMetrics(family, weight);
  return m.asc + m.desc + m.gap;
}
