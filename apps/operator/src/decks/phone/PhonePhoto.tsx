import type { ImageCrop, ImageObject, Media, Slide } from '@ordo/domain';
import { fileUrl } from '@ordo/client';
import { lazy, type PointerEvent, Suspense, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { stillHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { heldBy, useLocks } from '../../state/slideLocks.ts';
import { toast } from '../../state/toasts.ts';
import { flipPicture, replacePictureWith } from '../../views/editor/actions.ts';
import { LockBar } from '../../views/editor/DeckTools.tsx';
import { change } from '../../views/editor/editorStore.ts';
import { updateObject } from '../../views/editor/ops.ts';
import { coverCrop, normalizeCrop } from '../../views/editor/ops/pictures.ts';
import { uploadFiles, UploadProgress } from '../../views/library/mediaShared.tsx';
import { Steps } from '../../views/editor/phone/PhoneParts.tsx';
import { type Part, panCrop, quarterTurn, shownPart, zoomCrop } from './phoneEdit.ts';
import { awake, PHOTO_ACCEPT, photoToSend } from './photoFile.ts';

const MediaPicker = lazy(() =>
  import('../../views/editor/BackgroundPicker.tsx').then((m) => ({ default: m.MediaPickerDialog })),
);

/** A photo of a slide: another one in its place, and how it lies in its frame. The frame itself is the slide's. */
export function PhonePhoto({
  slide,
  part,
  closed,
  onBack,
}: {
  slide: Slide;
  part: Part;
  closed: boolean;
  onBack: () => void;
}) {
  const locks = useLocks();
  const off = closed || !!heldBy(slide.id, locks) || locks.settling;
  const o = slide.objects.find((x) => x.id === part.id);
  const picture = o?.type === 'image' ? o : undefined;
  const media = useLibrary((s) => s.data.media.find((m) => m.id === picture?.mediaId));
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const put = (m: Media) => replacePictureWith(part.id, m);
  const send = async (f: File) => {
    setBusy(true);
    try {
      const [m] = await awake(async () => uploadFiles([await photoToSend(f)]));
      if (m) put(m);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'The photo could not be read.', 'warn', 10_000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <header className="ph-top">
        <button type="button" className="ghost ph-icon" aria-label="Back to the slide" onClick={onBack}>
          <Icon name="chevronLeft" size={24} />
        </button>
        <h1 className="ph-title">Photo</h1>
        <Steps off={off || busy} />
        <button type="button" className="ph-done" onClick={onBack}>
          OK
        </button>
      </header>
      <div className="ph-body">
        <LockBar slideId={slide.id} />
        {picture && media ? (
          <Frame slideId={slide.id} o={picture} media={media} off={off || busy} />
        ) : (
          <div className="ph-empty muted">
            {picture ? 'This photo is not here any more.' : 'No photo yet'}
          </div>
        )}
        <div className="ph-row">
          <button type="button" disabled={off || busy} onClick={() => file.current?.click()}>
            <Icon name="image" size={20} /> {busy ? 'Sending…' : 'From this phone'}
          </button>
          <button type="button" disabled={off || busy} onClick={() => setShared(true)}>
            Shared media
          </button>
        </div>
        <input
          ref={file}
          type="file"
          accept={PHOTO_ACCEPT}
          aria-label="Photo from this phone"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void send(f);
          }}
        />
        <UploadProgress />
        {picture && (
          <label className="field">
            <span>What it shows, for people who cannot see it</span>
            <input
              value={picture.alt ?? ''}
              disabled={off}
              onChange={(e) => {
                const alt = e.target.value;
                change((p) => updateObject(p, slide.id, part.id, (x) => ({ ...x, alt })), `alt:${part.id}`);
              }}
            />
          </label>
        )}
      </div>
      {shared && (
        <Suspense>
          <MediaPicker
            title="Shared media"
            kinds={['image']}
            needsSize
            onPick={(m) => {
              setShared(false);
              put(m);
            }}
            onClose={() => setShared(false)}
          />
        </Suspense>
      )}
    </>
  );
}

type At = { x: number; y: number };
const dist = (a: At, b: At) => Math.hypot(a.x - b.x, a.y - b.y);

/** The photo in its frame: a finger moves it, two make it larger. The buttons do the same. */
function Frame({ slideId, o, media, off }: { slideId: string; o: ImageObject; media: Media; off: boolean }) {
  // One that fills or fits its box is cut to it first: the same picture, and then it has a part to move.
  const from = useMemo(() => (o.fit === 'stretch' ? o.crop : coverCrop({ box: o.box }, media)), [o, media]);
  const [moving, setMoving] = useState<{ crop: ImageCrop }>();
  const crop = moving ? moving.crop : from;
  const stage = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el) return;
    const measure = () => setRoom({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  const turn = ((o.box.rotation ?? 0) * Math.PI) / 180;
  const [c, s] = [Math.abs(Math.cos(turn)), Math.abs(Math.sin(turn))];
  const { w, h } = o.box;
  const k = Math.min(room.w / (w * c + h * s), room.h / (w * s + h * c)) || 0;
  const size = { w: w * k, h: h * k };
  const part = shownPart(crop);
  const set = (next: ImageCrop | undefined) =>
    change(
      (p) =>
        updateObject(p, slideId, o.id, (x) => {
          if (x.type !== 'image') return x;
          const { crop: _was, ...rest } = x;
          const kept = normalizeCrop(next);
          return { ...rest, fit: 'stretch', ...(kept ? { crop: kept } : {}) };
        }),
      `crop:${o.id}`,
    );

  const touches = useRef(new Map<number, At>());
  const latest = useRef<ImageCrop | undefined>(undefined);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (off) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    touches.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    latest.current ??= from ?? { l: 0, t: 0, r: 0, b: 0 };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const was = touches.current.get(e.pointerId);
    if (!was || !latest.current || !size.w || !size.h) return;
    const now = { x: e.clientX, y: e.clientY };
    const other = [...touches.current].find(([id]) => id !== e.pointerId)?.[1];
    touches.current.set(e.pointerId, now);
    // The finger's way in the frame's own directions, for one that is turned or mirrored.
    const share = other ? 0.5 : 1;
    const dx = (now.x - was.x) * share;
    const dy = (now.y - was.y) * share;
    const x = dx * Math.cos(turn) + dy * Math.sin(turn);
    const y = -dx * Math.sin(turn) + dy * Math.cos(turn);
    let next = panCrop(latest.current, ((o.flipH ? -1 : 1) * x) / size.w, ((o.flipV ? -1 : 1) * y) / size.h);
    if (other && dist(was, other) > 8) next = zoomCrop(next, dist(now, other) / dist(was, other));
    latest.current = next;
    setMoving({ crop: next });
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    if (!touches.current.delete(e.pointerId) || touches.current.size) return;
    if (moving && latest.current) set(latest.current);
    latest.current = undefined;
    setMoving(undefined);
  };
  const rotate = (dir: -1 | 1) =>
    change((p) =>
      updateObject(p, slideId, o.id, (x) => {
        if (x.type !== 'image') return x;
        const box = quarterTurn(x, dir);
        const { crop: _was, ...rest } = x;
        const fresh = coverCrop({ box, ...(x.crop ? { crop: x.crop } : {}) }, media);
        return { ...rest, box, fit: 'stretch', ...(fresh ? { crop: fresh } : {}) };
      }),
    );
  const act = (label: string, run: () => void) => (
    <button type="button" disabled={off} onClick={run}>
      {label}
    </button>
  );
  return (
    <>
      <div ref={stage} className="ph-stage">
        <div
          className="ph-frame"
          data-photo-frame
          style={{
            width: size.w,
            height: size.h,
            transform: `translate(-50%, -50%) rotate(${o.box.rotation ?? 0}deg)`,
          }}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        >
          <img
            src={fileUrl(stillHash(media) ?? media.original.hash)}
            alt=""
            draggable={false}
            style={{
              width: `${100 / part.w}%`,
              height: `${100 / part.h}%`,
              left: `${(-part.l / part.w) * 100}%`,
              top: `${(-part.t / part.h) * 100}%`,
              ...(o.flipH || o.flipV
                ? {
                    transform: `scale(${o.flipH ? -1 : 1}, ${o.flipV ? -1 : 1})`,
                    transformOrigin: `${(part.l + part.w / 2) * 100}% ${(part.t + part.h / 2) * 100}%`,
                  }
                : {}),
            }}
          />
        </div>
      </div>
      <p className="muted small ph-hint">Drag the photo to move it. Pinch to make it larger.</p>
      <div className="ph-row" role="group" aria-label="The photo in its frame">
        {act('Larger', () => set(zoomCrop(from, 1.2)))}
        {act('Smaller', () => set(zoomCrop(from, 1 / 1.2)))}
        {act('Turn left', () => rotate(-1))}
        {act('Turn right', () => rotate(1))}
        {act('Mirror', () => flipPicture(o.id, { flipH: !o.flipH }))}
        {act('Fill the frame', () => set(coverCrop({ box: o.box }, media)))}
      </div>
      {/* The same as a drag, for those who cannot. */}
      <div className="ph-row" role="group" aria-label="Move the photo">
        {(
          [
            ['Left', -0.1, 0],
            ['Right', 0.1, 0],
            ['Up', 0, -0.1],
            ['Down', 0, 0.1],
          ] as const
        ).map(([label, x, y]) => (
          <button key={label} type="button" disabled={off} onClick={() => set(panCrop(from, x, y))}>
            {label}
          </button>
        ))}
      </div>
    </>
  );
}
