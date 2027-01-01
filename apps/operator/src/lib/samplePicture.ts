import { dressedSlide, type Presentation, type Slide } from '@ordo/domain';

const SAMPLE: Record<string, string> = { title: 'Title', ctrTitle: 'Title', subTitle: 'Subtitle' };
/** Slide `s` of template `t` as a picture of it: what its empty boxes ask for is in them, or a new one would look empty. */
export function samplePicture(t: Presentation, s: Slide): Slide {
  const shown = dressedSlide(t, s);
  return {
    ...shown,
    objects: shown.objects.map((o) =>
      o.type === 'text' && !o.text && o.origin?.ph
        ? {
            ...o,
            text: o.prompt ?? SAMPLE[o.origin.ph.split(':')[0]!] ?? 'Words',
            opacity: o.opacity * 0.8,
          }
        : o,
    ),
  };
}
