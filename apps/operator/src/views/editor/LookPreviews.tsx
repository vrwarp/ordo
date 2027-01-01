import { lookPropsJob } from '../../lib/lookPropsJob.ts';
import { type Look, type Media, type Presentation, type Slide, withoutBackdrops } from '@ordo/domain';
import type { PropsModel } from '@ordo/renderer/props.ts';
import { memo, useEffect, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { useMediaLookup } from '../../hooks.ts';
import { currentLayout } from '../../lib/layout.ts';
import {
  lookBackgroundId,
  type OnAirBackground,
  previewLooks,
  slideAndNext,
} from '../../lib/lookPreviews.ts';
import { navigate } from '../../useRoute.ts';
import { slideImages, stillHash, thumbs } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import type { ThumbJob } from '../../workers/thumb.worker.ts';

/** Re-render on edits at most every `ms` (typing in the editor must not queue a render per key). */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    if (v === value) return;
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, v, ms]);
  return v;
}

export function isKeyLook(look: Look): boolean {
  const c = look.clearColor;
  return look.kind === 'stream' || (c.g > 200 && c.r < 60 && c.b < 60);
}

/**
 * The thumbnail job of one look's preview of a slide: the slide as that look draws it on an output, with the
 * pictures the slide draws (`slideImages`, the outputs' rule of design/27 §5) and the look's background.
 */
export function lookPreviewJob(props: {
  look: Look;
  presentation: Presentation;
  slide: Slide;
  next?: Slide;
  media: (id: string) => Media | undefined;
  width: number;
  transparentClear?: boolean;
  /** SO-5: the venue logo (`settings.general.logoMediaId`), drawn when the look shows it (with LOOK_PROPS_ON). */
  logoMediaId?: string;
  /** For a slide on air: what the service runs behind it, drawn as the screens draw it (`planFrame`). */
  onAir?: OnAirBackground;
  /** For a slide on air: the props the service shows now (`propsModel`), in place of the made-up ones. */
  propsNow?: PropsModel;
}): ThumbJob {
  const { look, presentation: p, next, media, width, transparentClear, logoMediaId, onAir, propsNow } = props;
  const slide =
    onAir?.override && look.layers.background.visible ? withoutBackdrops(props.slide) : props.slide;
  // 0.16.0 SO-5: the look's props at a fixed sample instant, the logo's picture with them (only with LOOK_PROPS_ON).
  const logo = logoMediaId ? logoOf(logoMediaId, media) : undefined;
  const propsJob = propsNow
    ? { propsNow, ...(propsNow.logo && logo?.hash ? { images: { [logo.id]: logo.hash } } : {}) }
    : lookPropsJob(look, PROPS_SAMPLE_NOW, Intl.DateTimeFormat().resolvedOptions().timeZone, logo);
  const bgId = lookBackgroundId(look, p, slide, onAir);
  const nextShown = look.layers.slide.mode === 'lyricOnly' && look.layers.slide.nextSlide ? next : undefined;
  const { images, ...drawn } = propsJob;
  return {
    slide,
    look,
    isSong: p.kind === 'song',
    presentationKind: p.kind,
    bg: bgId ? stillHash(media(bgId)) : undefined,
    images: images ? { ...slideImages(slide, media), ...images } : slideImages(slide, media),
    width,
    height: Math.round((width * 9) / 16),
    clear: transparentClear ? { r: 0, g: 0, b: 0, a: 0 } : look.clearColor,
    nextSlide: nextShown,
    ...drawn,
  };
}

/** SO-5: the logo media and its still picture's hash, when it has one. */
function logoOf(id: string, media: (id: string) => Media | undefined): { id: string; hash?: string } {
  const hash = stillHash(media(id));
  return hash ? { id, hash } : { id };
}

/** SO-5: the instant a look preview's props show (fixed, so a preview's job, and its cache key, stay put). */
const PROPS_SAMPLE_NOW = Date.UTC(2026, 0, 4, 9, 55, 0);

/** A key look's switch: on, the key color as the screen sends it; off, the words over a made-up camera picture. */
const KEY_TOGGLE = 'Show key color';

/** One look's rendering of a slide, from the thumbnail worker; composites stream key over simulated camera by default. */
const LookPreview = memo(function LookPreview(props: {
  look: Look;
  presentation: Presentation;
  slide: Slide;
  next?: Slide;
  media: (id: string) => Media | undefined;
  width: number;
  onSelectLook?: (lookId: string) => void;
  logoMediaId?: string;
}) {
  const { look } = props;
  const isKey = isKeyLook(look);
  const [rawKey, setRawKey] = useState(false);
  const job = lookPreviewJob({ ...props, transparentClear: isKey && !rawKey });
  const key = thumbs.keyOf(job);
  const [shown, setShown] = useState<{ key: string; url: string } | undefined>(() => {
    const hit = thumbs.peek(key);
    return hit ? { key, url: hit } : undefined;
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: the key captures the job
  useEffect(() => {
    let alive = true;
    void thumbs.get(job).then((url) => {
      if (alive && url) setShown({ key, url });
    });
    return () => {
      alive = false;
    };
  }, [key]);
  const c = look.clearColor;
  return (
    <figure
      className={`look-preview${props.onSelectLook ? ' interactive' : ''}`}
      data-look-preview={look.kind}
      data-look-id={look.id}
      data-rendered={shown?.key === key ? 'current' : shown ? 'stale' : 'pending'}
      onClick={props.onSelectLook ? () => props.onSelectLook?.(look.id) : undefined}
      onContextMenu={(e) => {
        // The phone's frame mounts no menu of ours: a long press keeps the browser's.
        if (currentLayout() === 'compact') return;
        openContextMenu(
          e,
          [
            ...(props.onSelectLook
              ? [{ label: `Show ${look.name} large`, onSelect: () => props.onSelectLook?.(look.id) }]
              : []),
            ...(isKey
              ? [
                  {
                    label: KEY_TOGGLE,
                    checked: rawKey,
                    onSelect: () => setRawKey((v) => !v),
                  },
                ]
              : []),
            { kind: 'separator' },
            { label: 'Looks in Settings…', onSelect: () => navigate('#/settings/looks') },
          ],
          { ariaLabel: `${look.name} preview actions` },
        );
      }}
    >
      <figcaption className="look-preview-hdr">
        <span className="look-preview-name">{look.name}</span>
        {isKey && (
          <button
            type="button"
            className="look-key-badge"
            aria-pressed={rawKey}
            onClick={(e) => {
              e.stopPropagation();
              setRawKey((v) => !v);
            }}
          >
            {KEY_TOGGLE}
          </button>
        )}
      </figcaption>
      <div
        className={`look-preview-frame${isKey && !rawKey ? ' look-camera-sim' : ''}`}
        style={isKey && !rawKey ? undefined : { background: `rgba(${c.r},${c.g},${c.b},${c.a})` }}
      >
        {shown && <img src={shown.url} alt={`${look.name} preview`} />}
      </div>
    </figure>
  );
});

/** The slide as one look draws it, at 1280 px in the place of the canvas; the pills below it lead back. */
export function SingleLookStagePreview(props: { look: Look; presentation: Presentation; slideId?: string }) {
  const media = useMediaLookup();
  const themes = useLibrary((s) => s.data.themes);
  const ccliLicense = useLibrary((s) => s.data.settings.general.ccliLicense);
  const logoMediaId = useLibrary((s) => s.data.settings.general.logoMediaId);
  const p = useDebounced(props.presentation, 100);
  const { slide, next } = slideAndNext(p, props.slideId, { themes, ccliLicense });
  const isKey = isKeyLook(props.look);
  const [rawKey, setRawKey] = useState(false);

  const job = slide
    ? lookPreviewJob({
        look: props.look,
        presentation: p,
        slide,
        next,
        media,
        width: 1280,
        transparentClear: isKey && !rawKey,
        ...(logoMediaId ? { logoMediaId } : {}),
      })
    : undefined;
  const key = job ? thumbs.keyOf(job) : '';
  const [shown, setShown] = useState<{ key: string; url: string } | undefined>(() => {
    if (!key) return undefined;
    const hit = thumbs.peek(key);
    return hit ? { key, url: hit } : undefined;
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: key captures job
  useEffect(() => {
    if (!job || !key) return;
    let alive = true;
    void thumbs.get(job).then((url) => {
      if (alive && url) setShown({ key, url });
    });
    return () => {
      alive = false;
    };
  }, [key]);

  if (!slide) return <div className="center muted">No slide to preview.</div>;
  const c = props.look.clearColor;

  return (
    <div className="ed-stage-lens" data-stage-lens={props.look.kind}>
      {isKey && (
        <div className="ed-stage-lens-bar">
          <button
            type="button"
            className={`small${rawKey ? ' on' : ' ghost'}`}
            aria-pressed={rawKey}
            onClick={() => setRawKey((v) => !v)}
          >
            {KEY_TOGGLE}
          </button>
        </div>
      )}
      <div
        className={`ed-stage-lens-frame${isKey && !rawKey ? ' look-camera-sim' : ''}`}
        style={isKey && !rawKey ? undefined : { background: `rgba(${c.r},${c.g},${c.b},${c.a})` }}
      >
        {shown && <img src={shown.url} alt={`${props.look.name} preview`} />}
      </div>
    </div>
  );
}

/**
 * The selected slide under every look in settings (main, lobby lower third, livestream key with simulated
 * camera feed, stage with the next slide), drawn by the thumbnail worker. Re-renders ~150 ms after an edit.
 */
export function LookPreviews(props: {
  presentation: Presentation;
  slideId?: string;
  compact?: boolean;
  onSelectLook?: (lookId: string) => void;
}) {
  const looks = useLibrary((s) => s.data.settings.looks);
  const themes = useLibrary((s) => s.data.themes);
  const ccliLicense = useLibrary((s) => s.data.settings.general.ccliLicense);
  const logoMediaId = useLibrary((s) => s.data.settings.general.logoMediaId);
  const media = useMediaLookup();
  const p = useDebounced(props.presentation, 150);
  const { slide, next } = slideAndNext(p, props.slideId, { themes, ccliLicense });
  const width = props.compact ? 480 : 960;
  if (!slide) return <div className="muted small">No slide to preview.</div>;
  return (
    <div className={`look-previews${props.compact ? ' compact' : ''}`} data-look-previews>
      {previewLooks(looks).map((look) => (
        <LookPreview
          key={look.id}
          look={look}
          presentation={p}
          slide={slide}
          next={next}
          media={media}
          width={width}
          onSelectLook={props.onSelectLook}
          {...(logoMediaId ? { logoMediaId } : {})}
        />
      ))}
    </div>
  );
}
