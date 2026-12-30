/** A picture's crop, mask, flip and file. */
import { type ImageCrop, isPictureFrame, type ShapeObject } from '@ordo/domain';
import { change, selectObject, useEditor } from '../editorStore.ts';
import {
  type PictureFlip,
  type PictureMask,
  type PictureSize,
  fillFrame,
  replacePicture,
  setCrop,
  setFlip,
  setMask,
} from '../ops/index.ts';
import { tools018Of } from '../editorTools018.ts';
import { fillableFrame } from '../ops/userLock.ts';
import { getSlide, updateObject } from '../ops.ts';
import { openLayout } from '../ops/layouts.ts';
import type { LockTools } from './locks.ts';
import { onImage } from './target.ts';

// ---- D: picture ops ----------------------------------------------------------------------------------

/** Crop a picture (the crop handles' drags coalesce per object). */
export function cropPicture(objectId: string, crop: ImageCrop | undefined): void {
  onImage(objectId, (o) => setCrop(o, crop), `crop:${objectId}`);
}

export function maskPicture(objectId: string, mask: PictureMask | undefined): void {
  onImage(objectId, (o) => setMask(o, mask));
}

export function flipPicture(objectId: string, flip: PictureFlip): void {
  onImage(objectId, (o) => setFlip(o, flip));
}

/**
 * Puts a picture in an empty picture place of a slide: the selected one, else the topmost one `fits` allows. False when
 * there is none, and the picture is then added on its own.
 */
export function fillPictureFrame(
  slideId: string,
  media: PictureSize,
  fits: (o: ShapeObject) => boolean = () => true,
  tools: LockTools = tools018Of(),
): boolean {
  const s = useEditor.getState();
  const slide = s.draft && getSlide(s.draft, slideId);
  if (!slide || s.liveLocked || openLayout(s.draft, slideId)) return false;
  // A place a user lock holds (follow-up 0.17.0) takes no picture: it is added on its own.
  const free = slide.objects.filter((o) => fillableFrame(o, tools) && fits(o));
  const frame = free.find((o) => s.objectIds.includes(o.id)) ?? free.at(-1);
  if (!frame) return false;
  // A Lock position only stays on the picture that fills the place.
  const fill = (o: ShapeObject) => ({ ...fillFrame(o, media), ...(o.lock ? { lock: o.lock } : {}) });
  change((p) => updateObject(p, slideId, frame.id, (o) => (isPictureFrame(o) ? fill(o) : o)));
  if (s.slideId === slideId) selectObject(frame.id);
  return true;
}

/** 'Replace' a picture (aspect-preserving re-crop). */
export function replacePictureWith(objectId: string, media: PictureSize): void {
  const s = useEditor.getState();
  if (s.slideId && fillPictureFrame(s.slideId, media, (o) => o.id === objectId)) return;
  onImage(objectId, (o) => replacePicture(o, media));
}
