import {
  type ImageCrop,
  type ImageObject,
  type LineDash,
  newId,
  type ShapeGeom,
  type ShapeObject,
} from '@ordo/domain';
import type { Msg } from '../proto.ts';
import { scaleBox, shapeGeomFromPath, slideScale, type SlideSize } from '../pro7-geometry.ts';
import { type Ctx, note, skip } from '../pro7-context.ts';
import { colorOf, gradientFrom, shadowOf } from '../pro7-paint.ts';
import { opacityOf } from '../pro7-text.ts';
import { pro7UrlPaths } from './paths.ts';

/*
 * Shapes and pictures of a slide.
 */

const DASH_STYLE: Record<string, LineDash> = {
  STYLE_SOLID_LINE: 'solid',
  STYLE_SQUARE_DASH: 'dot',
  STYLE_SHORT_DASH: 'dash',
  STYLE_LONG_DASH: 'longDash',
};

/** A rectangle, ellipse or polygon/bezier geometry with a solid fill, gradient and/or a stroke. */
export function shapeObjectFrom(el: Msg, size: SlideSize, ctx: Ctx): ShapeObject | null {
  const box = scaleBox(el.bounds, size, el.rotation ?? 0);
  const pathInfo = shapeGeomFromPath(el.path as Msg | undefined, box);
  if (!pathInfo) return null;
  const { shape, radius, geom } = pathInfo;

  const fillMsg = el.fill as Msg | undefined;
  const strokeMsg = el.stroke as Msg | undefined;
  const gradient = fillMsg?.enable && fillMsg.gradient ? gradientFrom(fillMsg.gradient as Msg) : undefined;
  const fill = fillMsg?.enable ? (colorOf(fillMsg.color) ?? gradient?.stops[0]?.color) : undefined;
  const scale = slideScale(size).s;
  const stroke =
    strokeMsg?.enable && typeof strokeMsg.width === 'number' && strokeMsg.width > 0
      ? {
          width: Math.round(strokeMsg.width * scale * 100) / 100,
          color: colorOf(strokeMsg.color) ?? { r: 0, g: 0, b: 0, a: 1 },
        }
      : undefined;
  if (!fill && !stroke && !gradient) return null;

  const shadow = shadowOf(el.shadow as Msg | undefined, scale);
  const dashStyle = strokeMsg?.style ? DASH_STYLE[strokeMsg.style as string] : undefined;
  const dash = dashStyle && dashStyle !== 'solid' ? dashStyle : undefined;
  const feather = el.feather as Msg | undefined;
  const softEdge =
    feather?.enable && typeof feather.radius === 'number' && feather.radius > 0
      ? Math.round(feather.radius * Math.min(box.w, box.h) * 0.5 * 100) / 100
      : undefined;
  const fm = el.flipMode as string | number | undefined;
  const flipH = fm === 'FLIP_MODE_HORIZONTAL' || fm === 'FLIP_MODE_BOTH' || fm === 2 || fm === 3;
  const flipV = fm === 'FLIP_MODE_VERTICAL' || fm === 'FLIP_MODE_BOTH' || fm === 1 || fm === 3;

  const obj: ShapeObject = {
    id: newId(),
    type: 'shape',
    box,
    shape,
    opacity: opacityOf(el, ctx),
    radius,
    ...(geom ? { geom } : {}),
    ...(fill ? { fill } : {}),
    ...(gradient ? { gradient } : {}),
    ...(stroke ? { stroke } : {}),
    ...(shadow ? { shadow } : {}),
    ...(dash ? { dash } : {}),
    ...(softEdge && softEdge > 0 ? { softEdge } : {}),
    ...(flipH ? { flipH: true } : {}),
    ...(flipV ? { flipV: true } : {}),
  };
  return obj;
}

export function imageObjectFrom(el: Msg, size: SlideSize, ctx: Ctx): ImageObject | null {
  const mediaMsg = (el.fill as Msg | undefined)?.media as Msg | undefined;
  const paths = pro7UrlPaths(mediaMsg?.url);
  const path = paths[0];
  if (!path) return null;
  if (mediaMsg && ['liveVideo', 'webContent', 'audio'].includes(mediaElementKind(mediaMsg))) {
    skip(ctx, 'live video, web and audio elements');
    return null;
  }
  const id = ctx.media.resolve(paths, (m) => note(ctx, 'warn', m), ctx.item);
  if (!id) return null;
  const drawing = ((mediaMsg?.image ?? mediaMsg?.video) as Msg | undefined)?.drawing as Msg | undefined;
  const sb = drawing?.scaleBehavior as string | number | undefined;
  const scale = slideScale(size).s;
  const box = scaleBox(el.bounds, size, el.rotation ?? 0);
  const shadow = shadowOf(el.shadow as Msg | undefined, scale);
  const feather = el.feather as Msg | undefined;
  const softEdge =
    feather?.enable && typeof feather.radius === 'number' && feather.radius > 0
      ? Math.round(feather.radius * Math.min(box.w, box.h) * 0.5 * 100) / 100
      : undefined;
  const fm = el.flipMode as string | number | undefined;
  const flipH = fm === 'FLIP_MODE_HORIZONTAL' || fm === 'FLIP_MODE_BOTH' || fm === 2 || fm === 3;
  const flipV = fm === 'FLIP_MODE_VERTICAL' || fm === 'FLIP_MODE_BOTH' || fm === 1 || fm === 3;

  const pathInfo = shapeGeomFromPath(el.path as Msg | undefined, box);
  let radius = 0;
  let mask: ShapeGeom | undefined;
  if (pathInfo?.isNonRect) {
    if (pathInfo.radius > 0) {
      radius = pathInfo.radius;
    }
    if (pathInfo.shape === 'ellipse') {
      mask = { preset: 'ellipse' };
    } else if (pathInfo.geom) {
      mask = pathInfo.geom;
    }
  }

  let fit: 'contain' | 'cover' | 'stretch' =
    sb === 'SCALE_BEHAVIOR_FILL' || sb === 1
      ? 'cover'
      : sb === 'SCALE_BEHAVIOR_STRETCH' || sb === 2
        ? 'stretch'
        : 'contain';
  let crop: ImageCrop | undefined;

  const cropEnable = Boolean(drawing?.cropEnable ?? drawing?.crop_enable);
  const cropInsets = (drawing?.cropInsets ?? drawing?.crop_insets) as Msg | undefined;
  const customImageBounds = (drawing?.customImageBounds ?? drawing?.custom_image_bounds) as Msg | undefined;

  if (cropEnable && cropInsets) {
    let rawL = Number(cropInsets.left ?? 0);
    let rawT = Number(cropInsets.top ?? 0);
    let rawR = Number(cropInsets.right ?? 0);
    let rawB = Number(cropInsets.bottom ?? 0);
    const naturalSize = (drawing?.naturalSize ?? drawing?.natural_size) as Msg | undefined;
    const nw = Number(naturalSize?.width ?? 0);
    const nh = Number(naturalSize?.height ?? 0);
    if ((rawL > 1 || rawR > 1 || rawT > 1 || rawB > 1) && nw > 0 && nh > 0) {
      rawL /= nw;
      rawR /= nw;
      rawT /= nh;
      rawB /= nh;
    }
    const l = Math.max(0, Math.min(0.99, rawL));
    const t = Math.max(0, Math.min(0.99, rawT));
    const r = Math.max(0, Math.min(0.99, rawR));
    const b = Math.max(0, Math.min(0.99, rawB));
    const cl = Math.round(l * 10000) / 10000;
    const ct = Math.round(t * 10000) / 10000;
    const cr = Math.round(r * 10000) / 10000;
    const cb = Math.round(b * 10000) / 10000;
    if (cl + cr < 0.99 && ct + cb < 0.99 && (cl > 0 || ct > 0 || cr > 0 || cb > 0)) {
      crop = { l: cl, t: ct, r: cr, b: cb };
    }
  } else if ((sb === 'SCALE_BEHAVIOR_CUSTOM' || sb === 3) && customImageBounds) {
    const cw = Number((customImageBounds.size as Msg | undefined)?.width ?? 0);
    const ch = Number((customImageBounds.size as Msg | undefined)?.height ?? 0);
    const cx = Number((customImageBounds.origin as Msg | undefined)?.x ?? 0);
    const cy = Number((customImageBounds.origin as Msg | undefined)?.y ?? 0);
    const eb = el.bounds as Msg | undefined;
    const ew = Number((eb?.size as Msg | undefined)?.width ?? 0);
    const eh = Number((eb?.size as Msg | undefined)?.height ?? 0);
    if (cw > 0 && ch > 0 && ew > 0 && eh > 0) {
      const rawL = -cx / cw;
      const rawT = -cy / ch;
      const rawR = 1 - (ew - cx) / cw;
      const rawB = 1 - (eh - cy) / ch;
      const inRange = (v: number) => Number.isFinite(v) && v >= -10 && v <= 0.99;
      if (
        inRange(rawL) &&
        inRange(rawT) &&
        inRange(rawR) &&
        inRange(rawB) &&
        rawL + rawR < 0.99 &&
        rawT + rawB < 0.99
      ) {
        fit = 'stretch';
        crop = {
          l: Math.round(rawL * 10000) / 10000,
          t: Math.round(rawT * 10000) / 10000,
          r: Math.round(rawR * 10000) / 10000,
          b: Math.round(rawB * 10000) / 10000,
        };
      }
    }
  }

  return {
    id: newId(),
    type: 'image',
    box,
    mediaId: id,
    ...(mediaMsg && mediaElementKind(mediaMsg) === 'video' ? { play: playOf(id, mediaMsg) } : {}),
    fit,
    opacity: opacityOf(el, ctx),
    radius,
    ...(crop ? { crop } : {}),
    ...(mask ? { mask } : {}),
    ...(shadow ? { shadow } : {}),
    ...(softEdge && softEdge > 0 ? { softEdge } : {}),
    ...(flipH ? { flipH: true } : {}),
    ...(flipV ? { flipV: true } : {}),
  };
}

/**
 * The kind of media an action or fill refers to. The element's `TypeProperties` oneof is authoritative;
 * the action's own `MediaType` playback oneof is a fallback (ProPresenter's exports put an empty `audio`
 * block on image actions, so it cannot be trusted on its own).
 */
export function mediaElementKind(
  m: Msg,
): 'image' | 'video' | 'audio' | 'liveVideo' | 'webContent' | 'unknown' {
  const el = (m.element ?? m) as Msg;
  for (const k of ['image', 'video', 'audio', 'liveVideo', 'webContent'] as const) if (el[k]) return k;
  if (m.element) for (const k of ['image', 'video', 'audio', 'liveVideo'] as const) if (m[k]) return k;
  return 'unknown';
}

/**
 * How a video or sound plays. ProPresenter writes it on the media element (`transport`, `video.endBehavior`) and
 * leaves the action's own playback block empty; the block is read only where the element says nothing.
 */
export function playbackOf(m: Msg): { loop: boolean; onEnd?: 'black'; muted: boolean } {
  const el = (m.element ?? m) as Msg;
  const own = (el.video ?? el.audio) as Msg | undefined;
  const action = (m.element ? (m.video ?? m.audio) : undefined) as Msg | undefined;
  const behavior = own?.transport?.playbackBehavior ?? action?.playbackBehavior;
  const end = String(own?.video?.endBehavior ?? action?.endBehavior ?? '');
  // A volume of zero is left out of the file: an audio block without one is silent.
  const sound = own?.audio as Msg | undefined;
  return {
    loop: behavior === 'PLAYBACK_BEHAVIOR_LOOP',
    ...(/_(BLACK|CLEAR)$/.test(end) ? { onEnd: 'black' as const } : {}),
    muted: !!sound && !(sound.volume > 0),
  };
}

/** The clip of a slide's video object: it starts with the slide and, unlike a background, is heard. */
export function playOf(mediaId: string, m: Msg): NonNullable<ImageObject['play']> {
  const { loop, onEnd, muted } = playbackOf(m);
  return { mediaId, start: 'auto', loop, ...(onEnd ? { onEnd } : {}), ...(muted ? { muted } : {}) };
}
