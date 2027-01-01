import { isPictureFrame, type ShapeObject, type Slide, type SlideObject } from '@ordo/domain';

/** An empty place marked for a QR code: a picture place to all else, so no screen shows it and a picture goes in it too. */
export const QR_PLACE = 'qr';
export const isQrPlace = (o: SlideObject | undefined): o is ShapeObject =>
  !!o && isPictureFrame(o) && o.origin?.ph === QR_PLACE;

/** The code `o` in the place `at`, square and as large as fits. */
function placedQr(o: ShapeObject, at: ShapeObject): ShapeObject {
  const side = Math.min(at.box.w, at.box.h);
  const { x, y, w, h, rotation } = at.box;
  return { ...o, box: { x: x + (w - side) / 2, y: y + (h - side) / 2, w: side, h: side, rotation } };
}

/** `s` with `o` in its free place for a QR code; undefined where `o` is no code or there is no such place. */
export function qrIntoPlace(s: Slide, o: SlideObject, id?: string): Slide | undefined {
  if (o.type !== 'shape' || !o.qr) return undefined;
  const at = s.objects.find(
    (x): x is ShapeObject => isQrPlace(x) && !x.locked && (id ? x.id === id : !x.lock),
  );
  return at && { ...s, objects: s.objects.map((x) => (x === at ? placedQr(o, at) : x)) };
}
