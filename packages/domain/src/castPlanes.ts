import { slideContent } from './content.ts';
import type { Slide } from './schemas.ts';

/**
 * A slide on a TV where a video plays (design/46): what is below the video, with the video's own still, and what is above
 * it. `clip.of`: the object it plays in, or without one it lies under all of the slide. Without a clip the slide is whole.
 */
export function castPlanes(slide: Slide, clip?: { of?: string }): { under: Slide; over?: Slide } {
  if (!clip) return { under: slide };
  const drawn = slideContent(slide);
  const { imported, pptx, prerender: _p, ...rest } = slide;
  if (clip.of === undefined) {
    const under: Slide = { id: slide.id, objects: [] };
    if (!drawn.objects.length && !drawn.pictureMediaId) return { under };
    // The page of an imported slide lies over the video too.
    const page = drawn.pictureMediaId ? { ...(imported ? { imported } : {}), ...(pptx ? { pptx } : {}) } : {};
    return { under, over: { ...rest, ...page, objects: slide.objects } };
  }
  const at = drawn.objects.findIndex((o) => o.id === clip.of);
  // An object that is not drawn has nothing above it.
  if (at < 0) return { under: slide };
  const above = drawn.objects.slice(at + 1);
  // The slide's own list, so that what is left out of it is still left out.
  const upTo = slide.objects.slice(0, slide.objects.findIndex((o) => o.id === clip.of) + 1);
  return {
    under: { ...slide, objects: upTo },
    ...(above.length ? { over: { ...rest, objects: above } } : {}),
  };
}
