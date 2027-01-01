import type { Box, Presentation, ShapeObject, Slide } from '@ordo/domain';
import { type PointerEvent, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { deleteSelection, insertOnSlide } from '../../views/editor/actions.ts';
import { deckTheme } from '../../views/editor/deckTheme.ts';
import { LockBar, SlidePic } from '../../views/editor/DeckTools.tsx';
import { change, selectObjects } from '../../views/editor/editorStore.ts';
import { placeAtCentre } from '../../views/editor/insertPlace.ts';
import { objectName } from '../../views/editor/objectName.ts';
import { newText } from '../../views/editor/ops.ts';
import { newSlideLook } from '../../views/editor/ops/deckLook.ts';
import { pictureFrame } from '../../views/editor/ops/layouts.ts';
import { Steps } from '../../views/editor/phone/PhoneParts.tsx';
import { themeNow } from '../../views/editor/slideActions.ts';
import type { Guides } from '../../views/editor/snapping.ts';
import { moved, placed, resized, stacked, tapped, type Unit, unitsOf } from './phoneBoxes.ts';
import type { Part } from './phoneEdit.ts';

/** How near a line holds a box, in pixels of the screen. */
const NEAR = 5;
/** One tap of a button, in pixels of the slide. */
const STEP = 20;

type Drag = { id: number; x: number; y: number; how: 'move' | 'size'; far: boolean };

/** Where the boxes of a slide are and how large (design/28 §17.9). The outline follows the finger; the slide is drawn after. */
export default function PhoneBoxes({
  p,
  slide,
  closed,
  onOpen,
  onBack,
}: {
  p: Presentation;
  slide: Slide;
  closed: boolean;
  /** Open the words or the photo that was just added. */
  onOpen: (part: Pick<Part, 'key' | 'id' | 'kind'>) => void;
  onBack: () => void;
}) {
  const locks = useLocks();
  const off = closed || !!heldBy(slide.id, locks) || locks.settling;
  const [chosen, setChosen] = useState<string>();
  const [at, setAt] = useState<{ box: Box; guides: Guides }>();
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | undefined>(undefined);
  const units = unitsOf(slide);
  // Named in the order they are read, as in the list of the slide's page.
  const read = [...units].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const u = units.find((x) => x.id === chosen);
  const box = u && (at?.box ?? u.box);
  const others = units.filter((x) => x !== u).map((x) => x.box);

  const choose = (id: string | undefined) => {
    setChosen(id);
    selectObjects(units.find((x) => x.id === id)?.ids ?? []);
  };
  const put = (to: Box, key?: string) => u && change((q) => placed(q, slide.id, u, to), key);
  const scale = () => 1920 / (stage.current?.clientWidth || 1920);

  const down = (how: Drag['how']) => (e: PointerEvent<HTMLElement>) => {
    if (off || drag.current) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, how, far: false };
  };
  const move = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !u) return;
    const [sx, sy] = [e.clientX - d.x, e.clientY - d.y];
    // A tap that trembles is a tap.
    if (!d.far && Math.hypot(sx, sy) < 6) return;
    d.far = true;
    const k = scale();
    setAt(
      d.how === 'move'
        ? moved(u.box, sx * k, sy * k, others, NEAR * k)
        : resized(u.box, sx * k, sy * k, u.keeps, others, NEAR * k),
    );
  };
  const up = (e: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = undefined;
    if (d.far && at) put(at.box);
    else if (d.how === 'move' && e.type === 'pointerup') tap(e.clientX, e.clientY);
    setAt(undefined);
  };
  const tap = (x: number, y: number) => {
    const r = stage.current?.getBoundingClientRect();
    if (!r) return;
    const k = 1920 / r.width;
    choose(tapped(units, { x: (x - r.left) * k, y: (y - r.top) * k }, chosen));
  };

  const addText = () => {
    const theme = deckTheme(themeNow(p), p, slide);
    const o = placeAtCentre(newText(theme, 'Your words', true), { cx: 960, cy: 540 }, slide.objects);
    if (insertOnSlide(slide.id, [o])) onOpen({ key: o.id, id: o.id, kind: 'text' });
  };
  const addPhoto = () => {
    const frame = pictureFrame(newSlideLook(p, slide), { x: 460, y: 240, w: 1000, h: 600, rotation: 0 });
    const o: ShapeObject = placeAtCentre(frame, { cx: 960, cy: 540 }, slide.objects);
    if (insertOnSlide(slide.id, [o])) onOpen({ key: o.id, id: o.id, kind: 'place' });
  };
  const nudge = (label: string, dx: number, dy: number) => (
    <button
      key={label}
      type="button"
      disabled={off}
      onClick={() => box && put({ ...box, x: box.x + dx, y: box.y + dy }, `nudge:${u?.id}`)}
    >
      {label}
    </button>
  );
  const size = (label: string, dw: number, dh: number) => (
    <button
      key={label}
      type="button"
      disabled={off}
      onClick={() => {
        if (!u || !box) return;
        // Along the box's own sides, whichever way it is turned.
        const a = ((box.rotation ?? 0) * Math.PI) / 180;
        const [dx, dy] = u.keeps ? [dw + dh, ((dw + dh) * box.h) / box.w] : [dw, dh];
        const by = [dx * Math.cos(a) - dy * Math.sin(a), dx * Math.sin(a) + dy * Math.cos(a)] as const;
        put(resized(box, by[0], by[1], u.keeps).box, `size:${u.id}`);
      }}
    >
      {label}
    </button>
  );
  return (
    <>
      <header className="ph-top">
        <button type="button" className="ghost ph-icon" aria-label="Back to the slide" onClick={onBack}>
          <Icon name="chevronLeft" size={24} />
        </button>
        <h1 className="ph-title">Boxes</h1>
        <Steps off={off} />
        <button type="button" className="ph-done" onClick={onBack}>
          OK
        </button>
      </header>
      <div className="ph-body">
        <LockBar slideId={slide.id} />
        {/* biome-ignore lint/a11y/noStaticElementInteractions lint/a11y/useKeyWithClickEvents: the names under it choose too */}
        <div
          ref={stage}
          className="ph-slide ph-boxes"
          data-boxes
          onClick={(e) => {
            if (e.target === e.currentTarget && !off) tap(e.clientX, e.clientY);
          }}
        >
          <SlidePic slide={slide} deck={p} width={960} />
          {units.map((x) => (
            <span key={x.id} className="ph-spot" aria-hidden="true" style={place(x.box)} />
          ))}
          {at?.guides.x.map((x) => (
            <span key={`x${x}`} className="ph-line" style={{ left: `${(x / 1920) * 100}%`, insetBlock: 0 }} />
          ))}
          {at?.guides.y.map((y) => (
            <span key={`y${y}`} className="ph-line" style={{ top: `${(y / 1080) * 100}%`, insetInline: 0 }} />
          ))}
          {box && (
            <span
              className="ph-chosen"
              data-chosen-box={`${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.w)},${Math.round(box.h)}`}
              style={place(box)}
              onPointerDown={down('move')}
              onPointerMove={move}
              onPointerUp={up}
              onPointerCancel={up}
            >
              <span
                className="ph-handle"
                data-box-handle
                onPointerDown={down('size')}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
              />
            </span>
          )}
        </div>
        <div className="ph-row ph-names" role="group" aria-label="Boxes on this slide">
          {read.map((x) => (
            <button
              key={x.id}
              type="button"
              aria-pressed={x.id === chosen}
              className={x.id === chosen ? 'on' : ''}
              disabled={off}
              onClick={() => choose(x.id === chosen ? undefined : x.id)}
            >
              <span className="ellipsis" dir="auto">
                {nameOf(x)}
              </span>
            </button>
          ))}
          {!units.length && <span className="muted">Nothing on this slide can be moved here.</span>}
        </div>
        {u ? (
          <>
            <div className="ph-row" role="group" aria-label="Move the box">
              {nudge('Left', -STEP, 0)}
              {nudge('Right', STEP, 0)}
              {nudge('Up', 0, -STEP)}
              {nudge('Down', 0, STEP)}
            </div>
            <div className="ph-row" role="group" aria-label="Size of the box">
              {u.keeps
                ? [size('Larger', STEP, 0), size('Smaller', -STEP, 0)]
                : [
                    size('Wider', STEP, 0),
                    size('Narrower', -STEP, 0),
                    size('Taller', 0, STEP),
                    size('Shorter', 0, -STEP),
                  ]}
            </div>
            <div className="ph-row" role="group" aria-label="The box">
              <button
                type="button"
                disabled={off}
                onClick={() => change((q) => stacked(q, slide.id, u, 'front'))}
              >
                To front
              </button>
              <button
                type="button"
                disabled={off}
                onClick={() => change((q) => stacked(q, slide.id, u, 'back'))}
              >
                To back
              </button>
              <button
                type="button"
                className="danger"
                disabled={off}
                onClick={() => {
                  selectObjects(u.ids);
                  deleteSelection();
                  setChosen(undefined);
                }}
              >
                <Icon name="trash" size={18} /> Delete
              </button>
            </div>
          </>
        ) : (
          units.length > 0 && (
            <p className="muted small ph-hint">Tap a box, then drag it. Its corner makes it larger.</p>
          )
        )}
      </div>
      {!closed && (
        <div className="ph-bar" role="toolbar" aria-label="Add to this slide">
          <button type="button" className="ghost ph-tool ph-worded" disabled={off} onClick={addText}>
            <Icon name="textBox" size={18} /> <span>Add text</span>
          </button>
          <button type="button" className="ghost ph-tool ph-worded" disabled={off} onClick={addPhoto}>
            <Icon name="image" size={18} /> <span>Add a photo</span>
          </button>
        </div>
      )}
    </>
  );
}

const nameOf = (u: Unit): string => {
  if (u.ids.length > 1) return `Group of ${u.ids.length}`;
  const said = u.of.type === 'text' ? u.of.text : u.of.type === 'image' ? u.of.alt : undefined;
  return said?.replace(/\s+/g, ' ').trim() || objectName(u.of);
};
const place = (b: Box) => ({
  left: `${(b.x / 1920) * 100}%`,
  top: `${(b.y / 1080) * 100}%`,
  width: `${(b.w / 1920) * 100}%`,
  height: `${(b.h / 1080) * 100}%`,
  ...(b.rotation ? { transform: `rotate(${b.rotation}deg)` } : {}),
});
