import type {
  Presentation,
  Rgba,
  Shadow,
  Slide,
  SlideObject,
  TextObject,
  TextStyle,
  Theme,
} from '@ordo/domain';
import { WORDART_ON } from '@ordo/domain/wordart.ts';
import { fileUrl } from '@ordo/client';
import { drawTextObject } from '@ordo/renderer/text2d.ts';
import { glyphPainterRegistered, loadGlyphPainters } from '@ordo/renderer/text/painterLoaders.ts';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { ColorPill, PaintPill } from '../../components/ColorPicker.tsx';
import { Icon } from '../../components/Icons.tsx';
import { rgbaCssString } from '../../components/colorMath.ts';
import { deckColorCounts, useDeckSwatches } from '../../components/deckSwatches.ts';
import { isCoarsePointer } from '../../components/pointer.ts';
import { stillHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import {
  BEND_LYRIC_REASON,
  bendName,
  COMMON_BENDS,
  FOLLOW_PATH,
  isHeavyBend,
  previewWord,
  WARP_GROUP,
} from './bends.ts';
import {
  RANGES,
  shadowDistance,
  withShadowDirection,
  withShadowDistance,
  withShadowSoftness,
} from './effects.ts';
import { getSlide } from './ops.ts';
import { stopInlineEditing, useEditor } from './editorStore.ts';
import { useEditorOptions, useEditorTools } from './editorTools.ts';
import type { GalleryProps } from './InsertGalleries.tsx';
import { GRID_KEYS, gridMove, InsertPopover } from './InsertPopover.tsx';
import { lockedWrite, setPreviewOverride } from './lockedWrite.ts';
import { LookSlider, ShadowDirections } from './LookSlider.tsx';
import type { ObjectSectionContext } from './objectSections.ts';
import { type InsertBackground, newWordArt, withWarp } from './ops/insert.ts';
import { openPanelSection } from './panelFolds.ts';
import { PanelHint } from './PanelHint.tsx';
import { insertBackground } from './shapeInsert.ts';
import { ShadowAngleControls } from './ShadowAngle.tsx';
import { HOVER_PREVIEW_MS, PresetTiles } from './PresetTiles.tsx';
import { contrastBackground, type MediaUnder, readableOutline, textContrast } from './textContrast.ts';
import {
  applyLook,
  CARD_BOX,
  CARD_OUTLINE,
  CARD_SHADOW,
  GLOW_SIZES,
  glowFor,
  INSERT_LOOK_ORDER,
  LOOK_FIELDS,
  lookActive,
  type LookControl,
  lookUndoKey,
  OUTLINE_WIDTH,
  type TextLookId,
  textLook,
} from './textLooks.ts';
import {
  adjOf,
  displayValue,
  fromDisplay,
  warpAdjLabel,
  warpAdjSpecs,
  withAdjValue,
} from './warpAdjLabels.ts';

/*
 * Track W (design-editor-tools §3.1): the WordArt insert gallery, the Object panel's Text look section (Style,
 * Fill, Glow, Bend, Options, the contrast hint) and All bends. Every write reads the live lock when it runs
 * (`lockedWrite`, the panel's `set`); slider drags go through a frame writer with a stable key (one undo step, one
 * journal write); hover previews (desktop only) use the editor's previewOverride seam and never touch the draft.
 * Bend previews draw through the renderer's text draw with the warp painter its loader registers (the editor
 * canvas registers it); no operator file imports the painter.
 */

// ---- shared state: the All bends view requested by the bar's "All bends…" ------------------------------------

export const useBendUi = create<{ allFor?: string }>(() => ({}));
export function requestAllBends(objectId: string | undefined): void {
  // ed1 EO-2: the options panel's Look group holds the Bend row (unused with OPTIONS_PANEL_ON off).
  if (objectId) openPanelSection(objectId, 'look');
  useBendUi.setState({ allFor: objectId });
}

// ---- look tiles: real text in the theme font (CSS), never a bend ----------------------------------------------

const css = (c: Rgba) => rgbaCssString(c);

/** The CSS that draws a look's sample: fill or gradient, outline (paint-order stroke), shadow and glow. */
export function lookSampleStyle(s: TextStyle, px = 0.25): CSSProperties {
  const shadows: string[] = [];
  if (s.shadow)
    shadows.push(
      `${s.shadow.dx * px}px ${s.shadow.dy * px}px ${s.shadow.blur * px}px ${css(s.shadow.color)}`,
    );
  if (s.glow) {
    const r = Math.max(2, s.glow.radius * px * 1.5);
    shadows.push(`0 0 ${r}px ${css(s.glow.color)}`, `0 0 ${r / 2}px ${css(s.glow.color)}`);
  }
  const out: CSSProperties = {
    fontFamily: s.fontFamily,
    fontWeight: 700,
    color: css(s.color),
  };
  if (s.paint) {
    const stops = s.paint.stops.map((x) => `${css(x.color)} ${Math.round(x.at * 100)}%`).join(', ');
    out.backgroundImage = `linear-gradient(${(s.paint.angle ?? 90) + 90}deg, ${stops})`;
    out.WebkitBackgroundClip = 'text';
    out.backgroundClip = 'text';
    out.color = 'transparent';
  }
  if (s.outline) {
    out.WebkitTextStroke = `${Math.max(1, s.outline.width * px * 2)}px ${css(s.outline.color)}`;
    out.paintOrder = 'stroke fill';
  }
  if (s.fill) {
    out.backgroundColor = css(s.fill.color);
    out.borderRadius = Math.min(8, s.fill.radius * px);
    out.padding = '0 6px';
  }
  if (s.paint) {
    // A text shadow and an outline would be drawn over the clipped gradient, not behind it.
    out.WebkitTextStroke = undefined;
    const edge = s.outline && css(s.outline.color);
    const edges = edge ? [`1px 0 0 ${edge}`, `-1px 0 0 ${edge}`, `0 1px 0 ${edge}`, `0 -1px 0 ${edge}`] : [];
    const all = [...edges, ...shadows];
    if (all.length) out.filter = all.map((x) => `drop-shadow(${x})`).join(' ');
  } else if (shadows.length) out.textShadow = shadows.join(', ');
  return out;
}

const SAMPLE_BASE: TextStyle = {
  fontFamily: 'inherit',
  fontWeight: 700,
  fontStyle: 'normal',
  fontSizePx: 120,
  color: { r: 255, g: 255, b: 255, a: 1 },
  align: 'center',
  valign: 'middle',
  lineHeight: 1.2,
  letterSpacing: 0,
  padding: 0,
  transform: 'none',
};

export interface TextLookTilesProps {
  readonly label: string;
  /** The style the tiles are judged against (the pressed tile); none in the insert gallery. */
  readonly current?: TextStyle;
  readonly fontFamily: string;
  readonly disabled?: boolean;
  /** 'gallery': 120 x 64 tiles (the insert); 'row': the panel's Style row. */
  readonly size: 'gallery' | 'row';
  onPick(id: TextLookId): void;
  onPreview?(id: TextLookId | undefined): void;
}

/** The eight looks as tiles (the insert gallery and the Style row are this component over the same table). */
export function TextLookTiles({
  label,
  current,
  fontFamily,
  disabled,
  size,
  onPick,
  onPreview,
}: TextLookTilesProps) {
  const [at, setAt] = useState(0);
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
    onPreview?.(undefined);
  };
  // A hover timer never outlives the row (an unmount mid-hover would preview after the row is gone).
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const cols = 4;
  return (
    <div
      className={`look-tiles look-tiles-${size}`}
      role="grid"
      aria-label={label}
      onMouseLeave={onPreview ? stop : undefined}
      onKeyDown={(e) => {
        if (!GRID_KEYS.has(e.key)) return;
        e.preventDefault();
        const next = gridMove(at, e.key, cols, INSERT_LOOK_ORDER.length);
        setAt(next);
        tiles.current[next]?.focus();
      }}
    >
      {INSERT_LOOK_ORDER.map((id, i) => {
        const look = textLook(id)!;
        const on = current ? lookActive(current, id) : false;
        const sample = applyLook({ ...SAMPLE_BASE, fontFamily }, id);
        return (
          <button
            key={id}
            ref={(el) => {
              tiles.current[i] = el;
            }}
            type="button"
            role="gridcell"
            className={`look-tile${on ? ' on' : ''}`}
            data-look={id}
            aria-pressed={on}
            tabIndex={i === at ? 0 : -1}
            disabled={disabled}
            onFocus={() => setAt(i)}
            onMouseEnter={
              onPreview
                ? () => {
                    if (disabled || isCoarsePointer()) return;
                    if (timer.current) clearTimeout(timer.current);
                    timer.current = setTimeout(() => onPreview(id), HOVER_PREVIEW_MS);
                  }
                : undefined
            }
            onClick={() => {
              if (onPreview) stop();
              onPick(id);
            }}
          >
            <span className="look-sample" style={lookSampleStyle(sample)}>
              Abc
            </span>
            <span className="look-label">{look.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---- the WordArt insert gallery ----------------------------------------------------------------------------

/**
 * The WordArt a tap on look `lookId` inserts on `slide` of `p`: the slide's background as the shape inserts read it
 * (`insertBackground`: background media, an imported picture, a covering picture or background shape) and the
 * colours the deck paints with, counted (`deckColorCounts`).
 */
export function wordArtFor(
  theme: Theme,
  lookId: TextLookId,
  p: Presentation | undefined,
  slide: Slide | undefined,
): TextObject {
  const bg: InsertBackground =
    p && slide ? insertBackground(p, slide) : { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } };
  return newWordArt(theme, lookId, { cx: 960, cy: 540 }, bg, deckColorCounts(p));
}

/** The look gallery behind the registry's WordArt entry: one tap inserts (the host closes the gallery). */
export function WordArtGallery({ theme, onInsert }: GalleryProps) {
  const draft = useEditor((s) => s.draft);
  const slideId = useEditor((s) => s.slideId);
  const slide = draft && slideId ? getSlide(draft, slideId) : undefined;
  return (
    <div className="ins-gallery" data-gallery="wordart">
      <TextLookTiles
        label="WordArt styles"
        size="gallery"
        fontFamily={theme?.textBoxDefaults.fontFamily ?? 'inherit'}
        onPick={(id) => onInsert([wordArtFor(theme, id, draft, slide)])}
      />
    </div>
  );
}

// ---- bend previews: the renderer's text draw with the registered warp painter, drawn lazily ------------------

const TILE = { w: 88, h: 48 };
type Job = () => void;
const queue: Job[] = [];
const waitingForPainter = new Set<Job>();
let draining = false;
/**
 * Draws the queued tiles at once, 4 a task so that input and paint get in between (§3.1 All bends). Not
 * `requestIdleCallback`: asked for as a menu opens, Chrome often starts no idle period until something else makes a
 * frame, and the tiles stayed blank for seconds on a page with nothing to do.
 */
function drain() {
  if (draining) return;
  draining = true;
  setTimeout(() => {
    draining = false;
    for (const job of queue.splice(0, 4)) job();
    if (queue.length) drain();
  }, 0);
}
function enqueue(job: Job) {
  if (!queue.includes(job)) queue.push(job);
  drain();
}

/**
 * The object a bend tile draws: the first word in the object's face, bent by `preset`. Large in a box of the tile's own
 * shape and in the panel's text colour: the object's own box and colours can make it too small or too dark to see.
 */
function previewObject(o: TextObject, preset: string, w: number, h: number, color: Rgba): TextObject {
  const { fontFamily, fontWeight, fontStyle } = o.style;
  // Letters that stand on a curve reach outside the box.
  const along = /^text(Arch|Circle|Button)/.test(preset);
  const pad = along ? h * 0.5 : 8;
  const word = previewWord(o.text);
  const size = Math.min(h * (along ? 2.6 : 4), ((w - pad) * 13) / [...word].length);
  return {
    ...o,
    id: `bend-preview-${preset}`,
    text: word,
    box: { x: 0, y: 0, w: (w - pad) * 10, h: (h - pad) * 10, rotation: 0 },
    style: { ...SAMPLE_BASE, fontFamily, fontWeight, fontStyle, fontSizePx: size, color },
    opacity: 1,
    runs: undefined,
    paras: undefined,
    warp: { preset: preset as NonNullable<TextObject['warp']>['preset'] },
  } as TextObject;
}

export function BendTile({
  o,
  preset,
  w = TILE.w,
  h = TILE.h,
}: {
  o: TextObject;
  preset: string;
  w?: number;
  h?: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const word = previewWord(o.text);
  const key = `${word}|${o.style.fontFamily}|${o.style.fontWeight}|${o.style.fontStyle}`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: redraw when the object's look or words change (key)
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || typeof IntersectionObserver !== 'function') return;
    const [r = 255, g = 255, b = 255] = (getComputedStyle(canvas).color.match(/[\d.]+/g) ?? []).map(Number);
    const obj = previewObject(o, preset, w, h, { r, g, b, a: 1 });
    let dead = false;
    const draw: Job = () => {
      if (dead) return;
      if (!glyphPainterRegistered('warp')) {
        waitingForPainter.add(draw);
        void loadGlyphPainters([obj]).then(() => {
          for (const j of [...waitingForPainter]) {
            waitingForPainter.delete(j);
            if (glyphPainterRegistered('warp')) enqueue(j);
          }
        });
        return;
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      const scale = 0.1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.translate((w - obj.box.w * scale) / 2, (h - obj.box.h * scale) / 2);
      try {
        drawTextObject(ctx as never, obj, scale);
        canvas.dataset.drawn = '1';
      } catch {
        // The tile keeps its name; the slide draws the bend as always.
      }
    };
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        enqueue(draw);
      }
    });
    io.observe(canvas);
    return () => {
      dead = true;
      io.disconnect();
      waitingForPainter.delete(draw);
      const i = queue.indexOf(draw);
      if (i >= 0) queue.splice(i, 1);
    };
  }, [preset, key, w, h]);
  return <canvas ref={ref} className="bend-art" width={w} height={h} aria-hidden="true" />;
}

// ---- All bends: the Bend row's own view (Back), 3 columns of 88 x 48 tiles ------------------------------------

export function AllBends({
  o,
  disabled,
  none = false,
  onPick,
  onBack,
  onPreview,
}: {
  o: TextObject;
  disabled: boolean;
  /** ed1 EO-2b: a "None" tile first (the options panel, whose Bend row is only the button opening this view). */
  none?: boolean;
  onPick(p: string | undefined): void;
  onBack(): void;
  onPreview?(p: string | undefined): void;
}) {
  // Hover previews start after the same 80 ms rest as every other tile row (§4.3); leaving, unmounting (Back) or
  // picking ends them.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const previewing = useRef(false);
  const latest = useRef(onPreview);
  latest.current = onPreview;
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = undefined;
    if (previewing.current) {
      previewing.current = false;
      latest.current?.(undefined);
    }
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: end a preview on unmount only
  useEffect(() => stop, []);
  const hover = (p: string) => {
    if (!onPreview || disabled || isCoarsePointer()) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      previewing.current = true;
      latest.current?.(p);
    }, HOVER_PREVIEW_MS);
  };
  const group = (title: string, list: readonly string[]) => (
    <div className="all-bends-group">
      <div className="all-bends-title">{title}</div>
      <div className="all-bends-grid">
        {list.map((p) => (
          <button
            key={p}
            type="button"
            className={`bend-tile${o.warp?.preset === p ? ' on' : ''}`}
            data-bend={p}
            aria-pressed={o.warp?.preset === p}
            disabled={disabled}
            title={bendName(p)}
            onMouseEnter={onPreview ? () => hover(p) : undefined}
            onMouseLeave={onPreview ? stop : undefined}
            onClick={() => {
              stop();
              onPick(p);
            }}
          >
            <BendTile o={o} preset={p} />
            <span>{bendName(p)}</span>
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="all-bends" data-look-view="all-bends">
      <button type="button" className="small ghost all-bends-back" onClick={onBack}>
        <Icon name="chevronLeft" size={12} /> Back
      </button>
      {none && (
        <button
          type="button"
          className={`small bend-none${o.warp?.preset ? '' : ' on'}`}
          data-bend="none"
          aria-pressed={!o.warp?.preset}
          disabled={disabled}
          onClick={() => {
            stop();
            onPick(undefined);
          }}
        >
          None (straight text)
        </button>
      )}
      {group('Follow a path', FOLLOW_PATH)}
      {group('Bend the letters', WARP_GROUP)}
    </div>
  );
}

// ---- background samples for the contrast hint (picture or video under the box) -------------------------------

function useBackgroundSamples(m: MediaUnder | undefined, o: TextObject): Rgba[] | undefined {
  const media = useLibrary((s) => s.data.media);
  const hash = m ? stillHash(media.find((x) => x.id === m.id)) : undefined;
  const [samples, setSamples] = useState<Rgba[] | undefined>(undefined);
  const { x, y, w, h } = o.box;
  const fit = m?.fit;
  const mb = m ? `${m.box.x},${m.box.y},${m.box.w},${m.box.h}` : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: `mb` and `fit` stand for the media's placement
  useEffect(() => {
    setSamples(undefined);
    if (!hash || !m || typeof Image !== 'function' || typeof document === 'undefined') return;
    let dead = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (dead) return;
      try {
        const c = document.createElement('canvas');
        c.width = 16;
        c.height = 8;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        // The picture as the slide draws it (in its box, by its fit), cut to the text box; where the picture does
        // not reach (a contained picture's bars) the canvas stays clear and those samples are skipped.
        const iw = img.naturalWidth;
        const ih = img.naturalHeight;
        const kx = m.fit === 'stretch' ? m.box.w / iw : 0;
        const ky = m.fit === 'stretch' ? m.box.h / ih : 0;
        const k =
          m.fit === 'cover' ? Math.max(m.box.w / iw, m.box.h / ih) : Math.min(m.box.w / iw, m.box.h / ih);
        const sx = m.fit === 'stretch' ? kx : k;
        const sy = m.fit === 'stretch' ? ky : k;
        const ox = m.box.x + (m.box.w - iw * sx) / 2;
        const oy = m.box.y + (m.box.h - ih * sy) / 2;
        // Slide px -> sample px: the text box onto 16 x 8.
        ctx.setTransform(16 / w, 0, 0, 8 / h, (-x * 16) / w, (-y * 8) / h);
        ctx.beginPath();
        ctx.rect(m.box.x, m.box.y, m.box.w, m.box.h);
        ctx.clip();
        ctx.drawImage(img, ox, oy, iw * sx, ih * sy);
        const d = ctx.getImageData(0, 0, 16, 8).data;
        const out: Rgba[] = [];
        for (let i = 0; i < d.length; i += 4)
          if (d[i + 3]! > 0) out.push({ r: d[i]!, g: d[i + 1]!, b: d[i + 2]!, a: 1 });
        setSamples(out);
      } catch {
        // A tainted or unreadable picture: no hint.
      }
    };
    img.src = fileUrl(hash);
    return () => {
      dead = true;
    };
  }, [hash, fit, mb, x, y, w, h]);
  return samples;
}

/**
 * ed1 EO-2b cut 4 (`OPTIONS_PANEL_ON`): the Look group's Style row as one "Style" button opening the same eight
 * tiles in a popover (keyboard: the tiles' grid keys; Escape closes and returns to the button). A pick closes it
 * and gives the focus back to the button.
 */
function StyleGalleryButton(props: {
  current: TextStyle;
  disabled: boolean;
  onPick(id: TextLookId): void;
  onPreview(id: TextLookId | undefined): void;
}) {
  const anchor = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const close = () => {
    props.onPreview(undefined);
    setOpen(false);
  };
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className="small look-style-open"
        data-look-style-open=""
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={props.disabled}
        onClick={() => (open ? close() : setOpen(true))}
      >
        Style <Icon name="chevronDown" size={12} />
      </button>
      <InsertPopover anchor={anchor} open={open && !props.disabled} onClose={close} label="Style" width={380}>
        <div className="look-style-pop" data-look-style-pop>
          <TextLookTiles
            label="Style"
            size="row"
            current={props.current}
            fontFamily={props.current.fontFamily}
            disabled={props.disabled}
            onPick={(id) => {
              props.onPick(id);
              close();
              // The tiles go with the popover: the focus goes back to the button, not to the page.
              anchor.current?.focus();
            }}
            onPreview={props.onPreview}
          />
        </div>
      </InsertPopover>
    </>
  );
}

// ---- the Text look section ----------------------------------------------------------------------------------

/** The corner radius slider of the box behind the text (px). */
const BOX_RADIUS = [0, 60] as const;

const LYRIC_REASON = BEND_LYRIC_REASON;

/**
 * The Object panel's Text look (switch on: in place of the contrast cards). `drawn`: WORDART_ON (the canvas draws
 * bends); without it the Bend row is not offered.
 */
export function TextLookSection(props: ObjectSectionContext & { drawn?: boolean }) {
  const { readOnly, isLyric, slideId, draft, set } = props;
  const o = props.o as TextObject;
  const drawn = props.drawn ?? WORDART_ON;
  const tools = useEditorTools();
  const options = useEditorOptions();
  const s = o.style;
  const swatches = useDeckSwatches();
  const allFor = useBendUi((u) => u.allFor);
  const editing = useEditor((st) => st.inlineEditingId === o.id);
  const slide = props.slide ?? getSlide(draft, slideId);
  const under = draft && slide ? contrastBackground(draft, slide) : undefined;
  const bg: InsertBackground = under?.bg ?? { kind: 'solid', color: { r: 0, g: 0, b: 0, a: 1 } };
  const samples = useBackgroundSamples(under?.media, o);
  const runColors = Array.isArray(o.runs) ? o.runs.map((r) => r.color) : undefined;
  const verdict = textContrast(s, bg, samples, runColors);

  const key = (c: LookControl) => lookUndoKey(o.id, c);
  const style = (fn: (st: TextStyle) => TextStyle, fields: readonly (keyof TextStyle)[], key?: string) =>
    lockedWrite(() =>
      set(
        (x) => (x.type === 'text' ? ({ ...x, style: fn(x.style) } as SlideObject) : x),
        key,
        fields.map((f) => `style.${String(f)}`),
      ),
    );
  const preview = (obj: TextObject | undefined) =>
    setPreviewOverride(obj ? { slideId, id: o.id, object: obj } : undefined, tools.insert);
  const bend = (p: string | undefined) => {
    if (editing) stopInlineEditing();
    preview(undefined);
    lockedWrite(() => set((x) => (x.type === 'text' ? withWarp(x, p) : x)));
  };
  const bendOff = readOnly || isLyric;
  const preset = o.warp?.preset;

  const sh = s.shadow;
  const noShadow = sh ? undefined : 'Drag Softness or Distance to give the text a shadow';
  const noBox = s.fill ? undefined : 'Pick a box color to put a box behind the text';
  const setShadow = (fn: (cur: Shadow) => Shadow, k?: string) =>
    style((st) => ({ ...st, shadow: fn(st.shadow ?? CARD_SHADOW) }), ['shadow'], k);
  const drop = (f: 'shadow' | 'fill') =>
    style(
      (st) => {
        const { [f]: _, ...rest } = st;
        return rest as TextStyle;
      },
      [f],
    );

  /** The glow's size from `min` px: 0 is no glow. */
  const glowSize = (min: number) => (
    <LookSlider
      id={o.id}
      slideId={slideId}
      label="Size"
      value={s.glow?.radius ?? 0}
      range={[min, RANGES.glowSize[1]]}
      disabled={readOnly}
      undoKey={key('glowSize')}
      onValue={(v, k) =>
        style(
          (st) => {
            if (v <= 0) {
              const { glow: _, ...rest } = st;
              return rest as TextStyle;
            }
            return { ...st, glow: st.glow ? { ...st.glow, radius: v } : glowFor(st, v) };
          },
          ['glow'],
          k,
        )
      }
    />
  );

  const groups = (
    <>
      <div className="look-option-group">
        <span className="small bold">Outline</span>
        <LookSlider
          id={o.id}
          slideId={slideId}
          label="Width"
          value={s.outline?.width ?? 0}
          range={[OUTLINE_WIDTH.min, OUTLINE_WIDTH.max]}
          step={OUTLINE_WIDTH.step}
          disabled={readOnly}
          undoKey={key('outline')}
          onValue={(v, k) =>
            style(
              (st) => {
                if (v <= 0) {
                  const { outline: _, ...rest } = st;
                  return rest as TextStyle;
                }
                return {
                  ...st,
                  outline: { color: CARD_OUTLINE.color, ...st.outline, width: v },
                };
              },
              ['outline'],
              k,
            )
          }
        />
        <ColorPill
          value={(s.outline ?? CARD_OUTLINE).color}
          swatches={swatches}
          disabled={readOnly}
          ariaLabel="Outline color"
          swatchOnly={options.panel}
          onChange={(color) =>
            style(
              (st) => ({ ...st, outline: { ...(st.outline ?? CARD_OUTLINE), color } }),
              ['outline'],
              key('outlineColour'),
            )
          }
        />
      </div>
      <div className="look-option-group">
        <span className="small bold">Shadow</span>
        {options.shadowAngle ? (
          <ShadowAngleControls
            id={o.id}
            slideId={slideId}
            shadow={sh}
            base={() => CARD_SHADOW}
            disabled={readOnly}
            undoKey={(c) =>
              c === 'softness'
                ? key('shadowBlur')
                : c === 'distance'
                  ? key('shadowDistance')
                  : c === 'colour'
                    ? key('shadowColour')
                    : `style:${o.id}:shadowAngle`
            }
            write={(v, k) => style((st) => ({ ...st, shadow: v }), ['shadow'], k)}
            swatches={swatches}
            chips={!options.panel}
            swatchOnly={options.panel}
          />
        ) : (
          <>
            <LookSlider
              id={o.id}
              slideId={slideId}
              label="Softness"
              value={sh?.blur ?? 0}
              range={RANGES.shadowSoftness}
              disabled={readOnly}
              undoKey={key('shadowBlur')}
              onValue={(v, k) => setShadow((cur) => withShadowSoftness(cur, v), k)}
            />
            <LookSlider
              id={o.id}
              slideId={slideId}
              label="Distance"
              value={sh ? shadowDistance(sh) : 0}
              range={RANGES.shadowDistance}
              disabled={readOnly}
              undoKey={key('shadowDistance')}
              onValue={(v, k) => setShadow((cur) => withShadowDistance(cur, v), k)}
            />
            <ShadowDirections
              shadow={sh}
              disabled={readOnly}
              onPick={(d) =>
                // A shadow right behind the text has no direction until it falls some way.
                setShadow((cur) => withShadowDirection(withShadowDistance(cur, shadowDistance(cur) || 6), d))
              }
            >
              <ColorPill
                value={(sh ?? CARD_SHADOW).color}
                swatches={swatches}
                disabled={readOnly}
                ariaLabel="Shadow color"
                onChange={(color) => setShadow((cur) => ({ ...cur, color }), key('shadowColour'))}
              />
            </ShadowDirections>
          </>
        )}
        <button
          type="button"
          className="small ghost"
          disabled={readOnly || !sh}
          title={noShadow}
          onClick={() => drop('shadow')}
        >
          Remove shadow
        </button>
      </div>
      <div className="look-option-group">
        <span className="small bold">Box</span>
        <ColorPill
          value={(s.fill ?? CARD_BOX).color}
          swatches={swatches}
          disabled={readOnly}
          ariaLabel="Box color"
          swatchOnly={options.panel}
          onChange={(color) =>
            style((st) => ({ ...st, fill: { ...(st.fill ?? CARD_BOX), color } }), ['fill'], key('boxColour'))
          }
        />
        <LookSlider
          id={o.id}
          slideId={slideId}
          label="Corner radius"
          value={s.fill?.radius ?? 0}
          range={BOX_RADIUS}
          disabled={readOnly || !s.fill}
          title={noBox}
          undoKey={key('boxCorners')}
          onValue={(v, k) =>
            style((st) => (st.fill ? { ...st, fill: { ...st.fill, radius: v } } : st), ['fill'], k)
          }
        />
        <button
          type="button"
          className="small ghost"
          disabled={readOnly || !s.fill}
          title={noBox}
          onClick={() => drop('fill')}
        >
          Remove box
        </button>
      </div>
    </>
  );

  return (
    <div className="text-look col" data-text-look>
      {/* In the options panel the group this is in says it already. */}
      {!options.panel && <h4>Text look</h4>}

      <div className="look-row" data-look-row="style">
        {/* ed1 EO-2b cut 4: in the options panel one "Style" button opens the same eight tiles. */}
        {options.panel ? (
          <StyleGalleryButton
            current={s}
            disabled={readOnly}
            onPick={(id) => style((st) => applyLook(st, id), LOOK_FIELDS)}
            onPreview={(id) => preview(id ? { ...o, style: applyLook(s, id) } : undefined)}
          />
        ) : (
          <>
            <span className="preset-label">Style</span>
            <TextLookTiles
              label="Style"
              size="row"
              current={s}
              fontFamily={s.fontFamily}
              disabled={readOnly}
              onPick={(id) => style((st) => applyLook(st, id), LOOK_FIELDS)}
              onPreview={(id) => preview(id ? { ...o, style: applyLook(s, id) } : undefined)}
            />
          </>
        )}
      </div>

      <div className="look-row" data-look-row="fill">
        <span className="preset-label">Fill</span>
        <PaintPill
          value={s.paint ? { kind: 'gradient', gradient: s.paint } : { kind: 'solid', color: s.color }}
          modes={['solid', 'linear', 'radial']}
          swatches={swatches}
          disabled={readOnly}
          ariaLabel="Text fill"
          swatchOnly={options.panel}
          onChange={(next) => {
            if (next.kind === 'solid')
              style(
                (st) => {
                  const { paint: _, ...rest } = st;
                  return { ...rest, color: next.color } as TextStyle;
                },
                ['color', 'paint'],
                key('fill'),
              );
            else if (next.kind === 'gradient') {
              const stops = next.gradient.stops;
              const mid = stops[Math.floor(stops.length / 2)]?.color ?? s.color;
              style((st) => ({ ...st, paint: next.gradient, color: mid }), ['paint', 'color'], key('fill'));
            }
          }}
        />
        <PanelHint
          short="Hard to read"
          text={verdict.ok ? undefined : 'Hard to read here: add an outline or a box.'}
        >
          <button
            type="button"
            className="small"
            data-contrast-fix
            title="Add an outline and a soft shadow"
            disabled={readOnly}
            onClick={() =>
              style(
                (st) => ({ ...st, outline: readableOutline(st, runColors), shadow: CARD_SHADOW }),
                ['outline', 'shadow'],
              )
            }
          >
            Fix
          </button>
        </PanelHint>
      </div>

      <div className="look-row" data-look-row="glow">
        <PresetTiles<number>
          label="Glow"
          tiles={[
            { id: 'small', label: 'Small', value: GLOW_SIZES.small },
            { id: 'medium', label: 'Medium', value: GLOW_SIZES.medium },
            { id: 'large', label: 'Large', value: GLOW_SIZES.large },
          ]}
          current={s.glow?.radius}
          disabled={readOnly}
          onPick={(r) =>
            style(
              (st) => {
                if (r === undefined) {
                  const { glow: _, ...rest } = st;
                  return rest as TextStyle;
                }
                return { ...st, glow: st.glow ? { ...st.glow, radius: r } : glowFor(st, r) };
              },
              ['glow'],
            )
          }
          onPreview={(r) =>
            preview(
              r === undefined
                ? undefined
                : { ...o, style: { ...s, glow: s.glow ? { ...s.glow, radius: r } : glowFor(s, r) } },
            )
          }
        />
        <span title={s.glow ? undefined : 'Choose a glow first, then its color'}>
          <ColorPill
            value={(s.glow ?? glowFor(s, GLOW_SIZES.medium)).color}
            swatches={swatches}
            disabled={readOnly || !s.glow}
            ariaLabel="Glow color"
            swatchOnly={options.panel}
            onChange={(color) =>
              style(
                (st) => (st.glow ? { ...st, glow: { ...st.glow, color } } : st),
                ['glow'],
                key('glowColour'),
              )
            }
          />
        </span>
        {/* ed1 EO-2b cut 1: in the options panel under its row, only while a glow is on. From 1 px: None turns it off;
            at 0 the slider would go from under the pointer. */}
        {options.panel && s.glow && glowSize(1)}
      </div>

      {drawn && (
        <div className="look-row" data-look-row="bend">
          {allFor === o.id && !bendOff ? (
            <AllBends
              o={o}
              disabled={bendOff}
              none={options.panel}
              onPick={(p) => bend(p)}
              onBack={() => requestAllBends(undefined)}
              onPreview={(p) => preview(p ? withWarp(o, p) : undefined)}
            />
          ) : options.panel ? (
            // ed1 EO-2b cut 3: one button naming the bend, opening All bends (which offers None).
            <button
              type="button"
              className="small look-bend-open"
              data-look-bend-open=""
              disabled={bendOff}
              onClick={() => requestAllBends(o.id)}
            >
              {`Bend: ${preset ? bendName(preset) : 'None'} `}
              <Icon name="chevronDown" size={12} />
            </button>
          ) : (
            <>
              <PresetTiles<string>
                label="Bend"
                tiles={COMMON_BENDS.map((p) => ({ id: p, label: bendName(p), value: p }))}
                current={preset}
                disabled={bendOff}
                onPick={(p) => bend(p)}
                onPreview={(p) => preview(p ? withWarp(o, p) : undefined)}
              />
              <button
                type="button"
                className="small ghost all-bends-open"
                disabled={bendOff}
                onClick={() => requestAllBends(o.id)}
              >
                All bends…
              </button>
            </>
          )}
          {isLyric && <div className="look-note small">{LYRIC_REASON}</div>}
          {preset && !isLyric && (
            <div className="look-adjust col">
              {!options.panel && (
                <span
                  className="small muted"
                  title={editing ? 'The bend shows when you finish typing' : undefined}
                >
                  {bendName(preset)}
                </span>
              )}
              {warpAdjSpecs(preset).map((spec) => (
                <LookSlider
                  key={`${preset}:${spec.name}`}
                  id={o.id}
                  slideId={slideId}
                  label={warpAdjLabel(preset, spec.name)}
                  value={displayValue(spec, adjOf(o.warp!, spec.name))}
                  range={[displayValue(spec, spec.min), displayValue(spec, spec.max)]}
                  shown={(v) => `${Math.round(v * 10) / 10}${spec.unit === 'angle' ? '°' : '%'}`}
                  disabled={readOnly}
                  undoKey={key('bendAdjust')}
                  onValue={(d, k) =>
                    lockedWrite(() =>
                      set(
                        (x) =>
                          x.type === 'text' && x.warp
                            ? ({
                                ...x,
                                warp: withAdjValue(x.warp, spec.name, fromDisplay(spec, d)) ?? x.warp,
                              } as SlideObject)
                            : x,
                        k,
                      ),
                    )
                  }
                />
              ))}
              <button
                type="button"
                className="small ghost"
                disabled={readOnly || !o.warp?.adj?.length}
                onClick={() =>
                  lockedWrite(() =>
                    set((x) => (x.type === 'text' && x.warp ? { ...x, warp: { preset: x.warp.preset } } : x)),
                  )
                }
              >
                Reset
              </button>
              {isHeavyBend(preset) && (
                <div className="look-note small">Bent text is harder to read: use it for titles.</div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ed1 EO-2b: in the options panel the options are under the rows; elsewhere behind Options. */}
      {options.panel ? (
        <div className="look-options look-options-inline" data-look-options>
          {groups}
        </div>
      ) : (
        <details className="preset-options look-options">
          <summary>Options</summary>
          {groups}
          <div className="look-option-group">
            <span className="small bold">Glow</span>
            {glowSize(0)}
          </div>
        </details>
      )}
    </div>
  );
}
