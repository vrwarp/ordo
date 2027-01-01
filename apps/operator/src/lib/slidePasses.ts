import { type Slide, type SlideObject, slideContent } from '@ordo/domain';
import { CLAMP, clampSlide } from '@ordo/renderer/clamp.ts';

/**
 * A slide past what one draw takes (`clampSlide`: 200 objects, 16 pictures), cut into slides to draw over each other,
 * bottom first: everything it draws is in one of them. The drawing is the same as of the whole slide, source over
 * source. Undefined for every other slide, which is drawn as it is. The outputs have their own way (renderer
 * `frame.ts`); this one is for pictures of a slide that nobody waits for frame by frame (`thumb.worker.ts`).
 */
export function slidePasses(slide: Slide): Slide[] | undefined {
  const whole = clampSlide(slide, 'bake');
  if (whole.objects.length <= clampSlide(slide).objects.length) return undefined;
  const { objects, pictureMediaId } = slideContent(whole);
  const passes: Slide[] = [];
  let chunk: SlideObject[] = [];
  let media = new Set<string>();
  const flush = () => {
    // The page or reference picture lies under everything: the first pass has it.
    const first = !passes.length && !!pictureMediaId;
    passes.push(clampSlide(first ? { ...whole, objects: chunk } : { id: whole.id, objects: chunk }));
    chunk = [];
    media = new Set();
  };
  for (const o of objects) {
    const more = o.type === 'image' && !media.has(o.mediaId);
    if (chunk.length >= CLAMP.maxObjects || (more && media.size >= CLAMP.maxImagesPerSlide)) flush();
    chunk.push(o);
    if (o.type === 'image') media.add(o.mediaId);
  }
  flush();
  return passes;
}
