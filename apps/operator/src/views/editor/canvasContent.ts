import { type Media, type Slide, type SlideDrawing, slideContent } from '@ordo/domain';
import { stillHash } from '../../services/thumbs.ts';
import type { PreviewOverride } from './editorStore.ts';

/** What the editor canvas draws of a slide, with the file of its picture. */
export type CanvasContent = SlideDrawing & {
  /** The file hash of `pictureMediaId` (an image itself, a video's poster), when the library has it. */
  pictureHash?: string;
};

/**
 * What the editor's slide canvas draws (design/27 §5, §7.4): what every screen draws (`slideContent`), so
 * the editor shows the slide as the outputs will. A slide set to show its PowerPoint picture shows that
 * picture and only the objects added in ordo, which are the ones the canvas can select; a picture slide
 * shows its page picture under its objects.
 */
export function canvasContent(
  slide: Slide,
  media: (id: string) => Media | undefined,
  preview?: PreviewOverride,
): CanvasContent {
  const drawn = slideContent(withPreview(slide, preview));
  const pictureHash = drawn.pictureMediaId ? stillHash(media(drawn.pictureMediaId)) : undefined;
  return pictureHash ? { ...drawn, pictureHash } : drawn;
}

/**
 * Track I's hover preview (design-editor-tools §4.3): `slide` with the previewed object in place of the stored
 * one, before anything else reads the slide, so the canvas (its drawing budget included, `slideBudget`) shows
 * exactly what the committed edit would. Only for its slide and an object that is there; the slide itself
 * (the draft) is never changed.
 */
export function withPreview(slide: Slide, preview: PreviewOverride | undefined): Slide {
  if (!preview || preview.slideId !== slide.id) return slide;
  const i = slide.objects.findIndex((o) => o.id === preview.id);
  if (i < 0 || preview.object.id !== preview.id) return slide;
  const objects = [...slide.objects];
  objects[i] = preview.object;
  return { ...slide, objects };
}
