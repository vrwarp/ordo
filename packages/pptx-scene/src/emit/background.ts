import type { Gradient as OrdoGradient, Rgba as OrdoRgba, Slide } from '@ordo/domain';
import { bound, type EmitCtx, legacyColor, shape } from '../emit-ctx.ts';
import type { Affine, SlideScene } from '../ir.ts';
import { slideRect } from '../frame.ts';
import { mediaOf, pictureObject } from './pictures.ts';
import { BAKED_EFFECTS } from '../picture.ts';
import { gradientOf } from '../geom.ts';

/*
 * A slide's background.
 */

const WHITE: OrdoRgba = { r: 255, g: 255, b: 255, a: 1 };

export function emitBackground(ctx: EmitCtx, s: SlideScene, slide: Slide): void {
  const fill = s.background.fill;
  const rect = { ...slideRect(ctx.frame), rotation: 0 };
  const area = ctx.extend ? { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 } : rect;
  if (fill.kind === 'picture') {
    const p = fill.picture;
    const slideAspect = ctx.frame.cx / ctx.frame.cy;
    const sixteenNine = Math.abs(slideAspect - 16 / 9) < (16 / 9) * 0.01;
    // An unknown size is not taken for the slide's aspect: cover-fitting a 4:3 photo would cut it.
    const sameAspect = p.px !== undefined && Math.abs(p.px.w / p.px.h - slideAspect) <= slideAspect * 0.01;
    const plain = !p.crop && !p.fillRect && !p.tile && p.alpha === undefined && !p.effects?.length;
    // The slide background is drawn on black: a picture that may be transparent stays on white.
    if (sixteenNine && sameAspect && plain && p.px?.alpha === false) {
      slide.backgroundMediaId = mediaOf(ctx, p.part);
      return;
    }
    if (p.tile && !(p.px && ctx.bake)) ctx.log('a tiled background of unknown size is drawn stretched');
    if (p.effects?.some((name) => !BAKED_EFFECTS.has(name)))
      ctx.log('a background image is drawn without some of its effects');
    // PowerPoint and LibreOffice lay the background on white: a translucent picture, its transparent pixels
    // and the parts of the slide it leaves uncovered show white, not the frame's black.
    slide.objects.push(shape(ctx, rect, 'rect', WHITE));
    const unit: Affine = [ctx.frame.cx, 0, 0, ctx.frame.cy, 0, 0];
    const img = pictureObject(ctx, unit, p);
    if (img) slide.objects.push(img);
    return;
  }
  if (fill.kind === 'pattern') ctx.log('a pattern background is drawn as its blended color');
  const color = legacyColor(fill);
  const bg = shape(ctx, area, 'rect', color ? overWhite(color) : WHITE);
  // M6: a gradient over the background area, each stop laid on white (the first stop is the legacy colour).
  const gradient = gradientOf(fill, 0, ctx.log, overWhite);
  const framed = area.w !== rect.w || area.h !== rect.h || area.x !== rect.x || area.y !== rect.y;
  if (gradient && framed && gradient.kind === 'radial') {
    // Extended past a slide of another aspect: the slide's own gradient over the slide (a radial one is an
    // ellipse of the slide's aspect, which the frame's could not be), the frame around it in the colour the
    // gradient ends in (where the slide's gradient would carry on).
    const outer = gradient.stops.reduce((a, b) => (b.at >= a.at ? b : a)).color;
    bg.fill = outer;
    slide.objects.push(bg);
    const inner = shape(ctx, rect, 'rect', color ? overWhite(color) : WHITE);
    inner.gradient = gradient;
    slide.objects.push(inner);
    return;
  }
  if (gradient) bg.gradient = framed ? linearOverFrame(gradient, rect, area) : gradient;
  slide.objects.push(bg);
}

/**
 * A linear gradient laid over the slide area `rect` (as the slide defines it), expressed over the larger
 * `area` it is drawn on (the 16:9 frame of a slide of another aspect, `extendBackgrounds`): the same direction
 * in px (a `scaled` angle taken at the slide's aspect), the stops moved to where they fall on the frame's
 * gradient line, so that inside the slide it is the slide's gradient and the frame around it carries its end
 * colours on (the drawer pads past the stops).
 */
export function linearOverFrame(
  g: OrdoGradient,
  rect: { x: number; y: number; w: number; h: number },
  area: { x: number; y: number; w: number; h: number },
): OrdoGradient {
  const th = ((g.angle ?? 0) * Math.PI) / 180;
  let nx = g.scaled ? rect.h * Math.cos(th) : Math.cos(th);
  let ny = g.scaled ? rect.w * Math.sin(th) : Math.sin(th);
  const len = Math.hypot(nx, ny) || 1;
  nx /= len;
  ny /= len;
  const line = (b: { x: number; y: number; w: number; h: number }) => {
    const half = (Math.abs(b.w * nx) + Math.abs(b.h * ny)) / 2 || 0.5;
    const centre = (b.x + b.w / 2) * nx + (b.y + b.h / 2) * ny;
    return { from: centre - half, len: 2 * half };
  };
  const s = line(rect);
  const f = line(area);
  const at = (v: number) => Math.min(1, Math.max(0, (s.from + v * s.len - f.from) / f.len));
  const angle = ((((Math.atan2(ny, nx) * 180) / Math.PI) % 360) + 360) % 360;
  const { scaled: _scaled, ...rest } = g;
  return {
    ...rest,
    angle: Math.round(angle * 1e6) / 1e6,
    stops: g.stops.map((st) => ({ ...st, at: Math.round(at(st.at) * 1e6) / 1e6 })),
  };
}

/** A colour laid on white, as a slide background is: opaque. */
export function overWhite(c: OrdoRgba): OrdoRgba {
  const a = bound(c.a, 0, 1);
  const mix = (v: number) => Math.round(v * a + 255 * (1 - a));
  return { r: mix(c.r), g: mix(c.g), b: mix(c.b), a: 1 };
}
