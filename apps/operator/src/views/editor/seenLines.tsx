import type Konva from 'konva';
import { Rect } from 'react-konva';

/*
 * The lines the editor draws over a slide (the selection's frame, the box select, a cell): blue over a wider white
 * line. A slide may be any colour; on one as blue as the line its white edge is what shows, on a white one the blue.
 */
export const LINE = '#3b82f6';
export const EDGE = 'rgba(255, 255, 255, 0.92)';

/** A dashed box, in slide units. */
export function SeenRect(props: {
  name: string;
  box: { x: number; y: number; width: number; height: number };
  scale: number;
  fill?: string;
}) {
  const { box, scale } = props;
  return (
    <>
      <Rect {...box} stroke={EDGE} strokeWidth={3 / scale} listening={false} />
      <Rect
        name={props.name}
        {...box}
        stroke={LINE}
        strokeWidth={1 / scale}
        dash={[6 / scale, 4 / scale]}
        fill={props.fill}
        listening={false}
      />
    </>
  );
}

/** Strokes a box on a canvas, `width` wide in its units, with the white edge around it. */
export function strokeSeen(
  ctx: Pick<CanvasRenderingContext2D, 'strokeStyle' | 'lineWidth' | 'strokeRect'>,
  x: number,
  y: number,
  w: number,
  h: number,
  width: number,
): void {
  ctx.strokeStyle = EDGE;
  ctx.lineWidth = width * 2;
  ctx.strokeRect(x, y, w, h);
  ctx.strokeStyle = LINE;
  ctx.lineWidth = width;
  ctx.strokeRect(x, y, w, h);
}

const edged = new WeakSet<object>();

/** The white edge for a Transformer's frame and the line to its rotation handle, drawn under Konva's own stroke. */
export function edgeFrame(t: Konva.Transformer | null): void {
  const back = t?.findOne('.back') as Konva.Shape | undefined;
  if (!back || edged.has(back)) return;
  edged.add(back);
  const draw = back.sceneFunc();
  back.sceneFunc((ctx, shape) => {
    const under = new Proxy(ctx, {
      get(target, key) {
        if (key === 'fillStrokeShape')
          return (s: Konva.Shape) => {
            // The path is Konva's; the stroke is in screen pixels, as its own.
            const c = target._context;
            const ratio = target.canvas.getPixelRatio();
            c.save();
            c.setTransform(ratio, 0, 0, ratio, 0, 0);
            c.strokeStyle = EDGE;
            c.lineWidth = 3;
            c.stroke();
            c.restore();
            target.fillStrokeShape(s);
          };
        const v = Reflect.get(target, key, target);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    draw.call(shape, under, shape);
  });
}
