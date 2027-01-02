/** What is drawn over the objects: the marquee, layout art, guides, spelling marks and empty boxes. */
import {
  type Box,
  LOGICAL_HEIGHT,
  LOGICAL_WIDTH,
  type Media,
  type SlideObject,
  type TextObject,
  rgbaCss,
} from '@ordo/domain';
import { drawImageFit, drawObject, isRichText, selectionRects, type slideBudget } from '@ordo/renderer';
import type Konva from 'konva';
import { type RefObject, useEffect, useLayoutEffect, useState } from 'react';
import { Layer, Line, Shape } from '../konva.ts';
import { stillHash } from '../../../services/thumbs.ts';
import { useEditor } from '../editorStore.ts';
import type { Prompt } from '../prompts.ts';
import { SeenRect } from '../seenLines.tsx';
import type { Guides } from '../snapping.ts';
import type { Word } from '../../../spelling/spelling.ts';
import { type MarqueeDrag, marqueeBox, marqueeRectAttrs } from '../marquee.ts';
import { imageFor, loadDrawerOf, readGeomOf } from './images.ts';
import { textCanvas } from './text.ts';
import { local, unrotatedFor } from './turn.ts';

export type MarqueeFeed = (drag: MarqueeDrag | undefined) => void;

/**
 * 0.18 ES1 (`MARQUEE_ON`), deepen 2: the box select's dashed box, in its place among the handles. SlideCanvas feeds
 * it each pointer move (`feed`); only this component re-renders, and react-konva redraws its layer, so a drag over
 * a slide of many objects no longer re-renders the canvas and every object node per move.
 */
export function MarqueeBox(props: { feed: RefObject<MarqueeFeed | undefined>; scale: number }) {
  const [drag, setDrag] = useState<MarqueeDrag | undefined>(undefined);
  const { feed, scale } = props;
  useLayoutEffect(() => {
    const f = feed as { current: MarqueeFeed | undefined };
    f.current = setDrag;
    return () => {
      if (f.current === setDrag) f.current = undefined;
    };
  }, [feed]);
  const shown = drag ? marqueeBox(drag, scale) : undefined;
  if (!shown) return null;
  return <SeenRect name="marquee" box={marqueeRectAttrs(shown)} scale={scale} fill="rgba(59,130,246,0.08)" />;
}

/** What the slide's layout shows on it: a picture under the slide's own objects, out of the pointer's way. */
export function LayoutArt(props: {
  art: readonly SlideObject[];
  media: (id: string) => Media | undefined;
  tick: number;
  density: number;
  budget: ReturnType<typeof slideBudget>;
  /** Told when what is drawn may have changed, so the edit layer's snapshot of it is not used. */
  onDrawn: () => void;
}) {
  const { art, tick, density, onDrawn } = props;
  // biome-ignore lint/correctness/useExhaustiveDependencies: what the drawing depends on
  useEffect(onDrawn, [art, tick, density, onDrawn]);
  return (
    <Shape
      name="layout-art"
      listening={false}
      perfectDrawEnabled={false}
      sceneFunc={(context) => {
        const ctx = context._context as CanvasRenderingContext2D;
        for (const o of props.art) {
          readGeomOf(o);
          loadDrawerOf(o);
          const b = o.box;
          ctx.save();
          ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
          ctx.rotate(((b.rotation ?? 0) * Math.PI) / 180);
          ctx.translate(-b.w / 2, -b.h / 2);
          if (o.type === 'text') {
            const t = textCanvas(o, props.tick, props.density);
            ctx.drawImage(
              t.canvas,
              -t.margins.l,
              -t.margins.t,
              t.canvas.width / t.density,
              t.canvas.height / t.density,
            );
          } else if (o.type === 'image') {
            const img = imageFor(stillHash(props.media(o.mediaId)));
            if (img) drawImageFit(ctx, img, local(b), 1, o.fit, o.opacity, o.radius, o.crop, undefined, o);
          } else drawObject(ctx, { ...o, box: local(b) }, 1);
          ctx.restore();
        }
      }}
    />
  );
}

/** The deck's own guide lines: dragged to move, off the slide to remove. */
export function DeckGuideLines({
  guides,
  scale,
  around,
  onChange,
}: {
  guides: Guides;
  scale: number;
  /** Where the slide is on the Stage (screen px). */
  around: { x: number; y: number };
  onChange?: (g: Guides) => void;
}) {
  const line = (axis: 'x' | 'y', at: number, i: number) => {
    const max = axis === 'x' ? LOGICAL_WIDTH : LOGICAL_HEIGHT;
    return (
      <Line
        key={`${axis}${i}`}
        name="deck-guide"
        x={axis === 'x' ? at : 0}
        y={axis === 'y' ? at : 0}
        points={axis === 'x' ? [0, 0, 0, LOGICAL_HEIGHT] : [0, 0, LOGICAL_WIDTH, 0]}
        stroke="#0891b2"
        strokeWidth={1.5 / scale}
        hitStrokeWidth={10 / scale}
        dash={[8 / scale, 5 / scale]}
        listening={!!onChange}
        draggable={!!onChange}
        dragBoundFunc={(p) => (axis === 'x' ? { x: p.x, y: around.y } : { x: around.x, y: p.y })}
        onMouseEnter={(e) => {
          const c = e.target.getStage()?.container();
          if (c) c.style.cursor = axis === 'x' ? 'ew-resize' : 'ns-resize';
        }}
        onMouseLeave={(e) => {
          const c = e.target.getStage()?.container();
          if (c) c.style.cursor = '';
        }}
        onDragEnd={(e) => {
          e.cancelBubble = true;
          const to = Math.round(axis === 'x' ? e.target.x() : e.target.y());
          const rest = guides[axis].filter((_, k) => k !== i);
          const gone = to <= 0 || to >= max;
          e.target.position(axis === 'x' ? { x: at, y: 0 } : { x: 0, y: at });
          onChange?.({ ...guides, [axis]: gone ? rest : guides[axis].map((v, k) => (k === i ? to : v)) });
        }}
      />
    );
  };
  return (
    <>
      {guides.x.map((v, i) => line('x', v, i))}
      {guides.y.map((v, i) => line('y', v, i))}
    </>
  );
}

export const guideBoxes = (g: Guides | undefined): Box[] =>
  g
    ? [
        ...g.x.map((x) => ({ x, y: Number.NEGATIVE_INFINITY, w: 0, h: 0, rotation: 0 })),
        ...g.y.map((y) => ({ x: Number.NEGATIVE_INFINITY, y, w: 0, h: 0, rotation: 0 })),
      ]
    : [];

/** A red wave under each misspelled word, but for the one being typed. */
export function SpellingMarks(props: {
  objects: readonly SlideObject[];
  mistakes: ReadonlyMap<string, readonly Word[]>;
  scale: number;
  nodes: Map<string, Konva.Shape>;
  /** Changes when a font arrives and the words move. */
  tick: number;
}) {
  const typing = useEditor((s) => s.inlineEditingId);
  const caret = useEditor((s) => s.textRange.caret);
  return (
    <Layer name="spelling" scaleX={props.scale} scaleY={props.scale} listening={false}>
      {props.objects.map((o) => {
        const words = props.mistakes
          .get(o.id)
          ?.filter((w) => !(typing === o.id && w.start <= caret && caret <= w.end));
        if (o.type !== 'text' || !words?.length) return null;
        return (
          <Shape
            key={o.id}
            name="spelling-mark"
            listening={false}
            perfectDrawEnabled={false}
            sceneFunc={(context) => {
              // While it is dragged or resized the marks wait where the words will be.
              const n = props.nodes.get(o.id);
              if (n && (n.isDragging() || n.scaleX() !== 1 || n.scaleY() !== 1)) return;
              const ctx = context._context as CanvasRenderingContext2D;
              const b = o.box;
              ctx.save();
              ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
              ctx.rotate(((b.rotation ?? 0) * Math.PI) / 180);
              ctx.translate(-b.w / 2, -b.h / 2);
              const rich = isRichText(o);
              if (rich) ctx.translate(-b.x, -b.y);
              const flat = rich ? unrotatedFor(o) : { ...o, box: local(b) };
              const step = 3 / props.scale;
              ctx.strokeStyle = '#e02424';
              ctx.lineWidth = 1.6 / props.scale;
              ctx.beginPath();
              for (const w of words)
                for (const r of selectionRects(ctx, flat, w.start, w.end)) {
                  const y = r.y + r.h - 2 / props.scale;
                  ctx.moveTo(r.x, y);
                  for (let x = r.x + step, up = true; x <= r.x + r.w; x += step, up = !up)
                    ctx.lineTo(x, up ? y - step * 0.8 : y);
                }
              ctx.stroke();
              ctx.restore();
            }}
          />
        );
      })}
    </Layer>
  );
}

/** An empty box of a layout and what it asks for. */
export function EmptyBox({
  o,
  prompt,
  scale,
  readOnly,
}: {
  o: TextObject;
  prompt: Prompt;
  scale: number;
  readOnly: boolean;
}) {
  const { align, valign } = o.style;
  return (
    <div
      className="ed-prompt"
      style={{
        left: o.box.x * scale,
        top: o.box.y * scale,
        width: o.box.w * scale,
        height: o.box.h * scale,
        transform: o.box.rotation ? `rotate(${o.box.rotation}deg)` : undefined,
        color: rgbaCss(prompt.color),
        borderColor: 'currentColor',
        fontSize: prompt.size,
        justifyContent: align === 'center' ? 'center' : align === 'right' ? 'flex-end' : 'flex-start',
        textAlign: align === 'center' || align === 'right' ? align : undefined,
        alignItems: valign === 'middle' ? 'center' : valign === 'bottom' ? 'flex-end' : 'flex-start',
        padding: `0 ${8 * scale}px`,
      }}
    >
      {readOnly ? '' : prompt.text}
    </div>
  );
}
