import { type Gradient, hexToRgba, type Rgba, rgbaCss, rgbaHex } from '@ordo/domain';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
  type ColorSwatch,
  getRecentColors,
  hsvToRgba,
  parseHexInput,
  recordRecentColor,
  rgbaCssString,
  rgbaToHsv,
  typedColor,
} from './colorMath.ts';
import { useAppMode } from './appMode.ts';
import { useDeckSwatches, useThemeSwatches, withoutTheme } from './deckSwatches.ts';
import { Icon } from './Icons.tsx';
import {
  activeColorOf,
  addStop,
  clampStop,
  DEFAULT_SOLID,
  MAX_GRAD_STOPS,
  MIN_GRAD_STOPS,
  moveStop,
  type PaintMode,
  type PaintValue,
  removeStop,
  setStopColor,
  sortedGradient,
  sortStopsKeeping,
  switchPaintMode,
  syncHsv,
  paintTabs,
} from './paintStops.ts';
import { usePopupOf } from './popupOf.ts';

export type { PaintValue } from './paintStops.ts';

const POPOVER_WIDTH = 296;
const POPOVER_EST_HEIGHT = 360;
const VIEWPORT_PAD = 10;
const ANGLE_CHIPS = [0, 90, 135] as const;

export function gradientCssPreview(g: Gradient): string {
  const stops = sortStopsKeeping(g.stops, 0)
    .stops.map((s) => `${rgbaCss(s.color)} ${Math.round(s.at * 1000) / 10}%`)
    .join(', ');
  if (g.kind === 'radial') return `radial-gradient(circle, ${stops})`;
  const deg = g.angle ?? 90;
  // OOXML 0° runs left->right (CSS 90deg), 90° runs top->bottom (CSS 180deg)
  return `linear-gradient(${(deg + 90) % 360}deg, ${stops})`;
}

export interface PaintPopoverProps {
  anchor: HTMLElement | null;
  value: PaintValue;
  modes?: readonly PaintMode[];
  alpha?: boolean;
  swatches?: readonly ColorSwatch[];
  preserveFocus?: boolean;
  /** The colour "Solid" starts from when there is none. */
  defaultSolid?: Rgba;
  inline?: boolean;
  onChange: (next: PaintValue) => void;
  onClose: () => void;
}

/**
 * Unified Paint + Gradient Popover (Proposal A full realization):
 * - Top segmented mode bar (`Solid | Linear | Radial`, plus optional `None`)
 * - 2D HSV Saturation/Brightness canvas + Hue + Checkerboard Alpha sliders (bound to solid color OR active gradient stop!)
 * - The deck's and theme's colors, then `Recent`
 * - The gradient's ramp, angle chips (`0°`, `90°`, `135°`) and angle field, and one row for the selected color (`Color N [#hex] [pos%] [add] [remove]`)
 * Every paint and stop edit is one of paintStops.ts's pure functions (stops kept sorted, the stop being
 * edited kept active, a mode switch keeping `center` and `scaled`); the sliders follow the colour shown by
 * its value (`syncHsv`), so an unchanged colour never renders the popover again.
 */
/** ed1 EO-9: the editor's `PAINT_TABS_ON` (EditorView provides it; absent: false, 0.15.0). */
export const PaintTabsContext = createContext(false);

export function PaintPopover({
  anchor,
  value,
  modes = ['solid'],
  alpha = true,
  swatches: explicitSwatches,
  preserveFocus = false,
  defaultSolid = DEFAULT_SOLID,
  inline = false,
  onChange,
  onClose,
}: PaintPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);
  // Portalled to the body: it is where its anchor is for a dialog's focus trap and the live keys, and closes when
  // a dialog opens over it (popupOf.ts).
  usePopupOf(popoverRef, anchor, !inline, onClose);
  const svRef = useRef<HTMLDivElement>(null);
  const themed = useThemeSwatches();
  const offered = useDeckSwatches(explicitSwatches);
  const swatches = explicitSwatches ? offered : withoutTheme(offered, themed);
  const recent = getRecentColors();

  // ed1 EO-9 (PAINT_TABS_ON, through PaintTabsContext): Solid first, None last, a none value opens on Solid.
  const tabs = paintTabs(modes, value, useContext(PaintTabsContext));
  const currentMode: PaintMode = tabs.shown;

  const [activeStopIdx, setActiveStopIdx] = useState(0);
  const clampedStopIdx = value.kind === 'gradient' ? clampStop(value.gradient.stops, activeStopIdx) : 0;

  const activeColor: Rgba = activeColorOf(value, clampedStopIdx, defaultSolid);

  const [hsv, setHsv] = useState(() => rgbaToHsv(activeColor));
  const [pos, setPos] = useState<{ top: number; left: number }>({ top: 0, left: 0 });

  // Sync the sliders from the colour shown, keyed on its value: a caller's (or the
  // default's) new object of the same colour changes nothing, and syncHsv returns the same state when the
  // colour is unchanged, so this never renders again by itself.
  const { r: cr, g: cg, b: cb, a: ca } = activeColor;
  useEffect(() => {
    const c = { r: cr, g: cg, b: cb, a: ca };
    setHsv((prev) => syncHsv(prev, c));
  }, [cr, cg, cb, ca]);

  // Reposition whenever mode changes (since gradient ramp adds height).
  // biome-ignore lint/correctness/useExhaustiveDependencies: currentMode changes popover height
  useLayoutEffect(() => {
    if (!anchor || typeof window === 'undefined') return;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const popH = popoverRef.current?.offsetHeight || POPOVER_EST_HEIGHT;
      const spaceBelow = window.innerHeight - r.bottom - VIEWPORT_PAD;
      const top =
        spaceBelow >= popH || spaceBelow >= r.top
          ? Math.min(r.bottom + 6, window.innerHeight - popH - VIEWPORT_PAD)
          : Math.max(VIEWPORT_PAD, r.top - popH - 6);
      const left = Math.max(VIEWPORT_PAD, Math.min(r.left, window.innerWidth - POPOVER_WIDTH - VIEWPORT_PAD));
      // Whole pixels: a bar's buttons can end at a fraction of one (track S's Change shape), and a ramp
      // placed between pixels turns a click in its middle into 49.9 %.
      setPos({ top: Math.round(top), left: Math.round(left) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, currentMode]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || anchor?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [anchor, onClose]);

  const emitColor = useCallback(
    (rgba: Rgba) => {
      if (value.kind === 'gradient') {
        onChange({ kind: 'gradient', gradient: setStopColor(value.gradient, clampedStopIdx, rgba) });
      } else {
        onChange({ kind: 'solid', color: rgba });
      }
    },
    [value, clampedStopIdx, onChange],
  );

  const emitHsv = useCallback(
    (next: { h: number; s: number; v: number; a: number }, record = false) => {
      setHsv(next);
      const was = activeColorOf(value, clampedStopIdx);
      // Only more or less see-through: still the theme's colour.
      const kept = was.theme && next.h === hsv.h && next.s === hsv.s && next.v === hsv.v;
      const rgba = kept
        ? { ...was, a: alpha ? next.a : 1 }
        : hsvToRgba(next.h, next.s, next.v, alpha ? next.a : 1);
      if (record) recordRecentColor(rgba);
      emitColor(rgba);
    },
    [alpha, emitColor, value, clampedStopIdx, hsv],
  );

  const switchMode = (target: PaintMode) => {
    if (target === currentMode) return;
    const next = switchPaintMode(value, target, clampedStopIdx, defaultSolid);
    setActiveStopIdx(next.active);
    onChange(next.value);
  };

  const updateSvFromPointer = (clientX: number, clientY: number, record = false) => {
    const el = svRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const s = Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100));
    const v = Math.max(0, Math.min(100, 100 - ((clientY - r.top) / r.height) * 100));
    emitHsv({ ...hsv, s, v }, record);
  };

  const draggingSv = useRef(false);
  const opaqueHex = rgbaHex(hsvToRgba(hsv.h, hsv.s, hsv.v, 1));
  const hasEyeDropper = typeof window !== 'undefined' && 'EyeDropper' in window;

  const pickFromScreen = async () => {
    try {
      const Ctor = (
        window as unknown as { EyeDropper: new () => { open: () => Promise<{ sRGBHex: string }> } }
      ).EyeDropper;
      const res = await new Ctor().open();
      const c = hexToRgba(res.sRGBHex, alpha ? hsv.a : 1);
      recordRecentColor(c);
      emitColor(c);
    } catch {
      // User cancelled EyeDropper.
    }
  };

  /** Store a gradient edit (stops sorted) and keep its stop active. */
  const applyStopEdit = (edit: { gradient: Gradient; active: number }) => {
    setActiveStopIdx(edit.active);
    onChange({ kind: 'gradient', gradient: edit.gradient });
  };

  const setGradient = (g: Gradient) => applyStopEdit(sortedGradient(g, clampedStopIdx));

  const updateStopAt = (idx: number, rawAt: number) => {
    if (value.kind !== 'gradient') return;
    applyStopEdit(moveStop(value.gradient, idx, rawAt));
  };

  const addStopAt = (rawAt?: number) => {
    if (value.kind !== 'gradient' || value.gradient.stops.length >= MAX_GRAD_STOPS) return;
    applyStopEdit(addStop(value.gradient, clampedStopIdx, rawAt));
  };

  const removeActiveStop = () => {
    if (value.kind !== 'gradient' || value.gradient.stops.length <= MIN_GRAD_STOPS) return;
    applyStopEdit(removeStop(value.gradient, clampedStopIdx));
  };

  const modeLabel = (m: PaintMode) =>
    m === 'none' ? 'None' : m === 'solid' ? 'Solid' : m === 'linear' ? 'Linear' : 'Radial';

  const swatch = (s: ColorSwatch) => (
    <button
      key={`${s.name}-${rgbaHex(s.color)}`}
      type="button"
      className="color-swatch-btn color-checkerboard"
      title={s.name}
      aria-label={s.name}
      onClick={() => {
        const next = alpha ? s.color : { ...s.color, a: 1 };
        recordRecentColor(next);
        emitColor(next);
      }}
    >
      <span className="color-swatch-fill" style={{ background: rgbaCssString(s.color) }} />
    </button>
  );
  const swatchRow = (label: string, list: readonly ColorSwatch[]) =>
    list.length > 0 && (
      <div className="col" style={{ gap: 6, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
        <span className="muted small">{label}</span>
        <div className="color-swatch-grid" role="group" aria-label={label}>
          {list.map(swatch)}
        </div>
      </div>
    );

  /**
   * The open slide's theme (Decks), then the deck's and theme's colors, one tap each; also with no paint yet, where a tap
   * gives it one.
   */
  const isDecks = useAppMode().decks;
  const deckColors = (
    <>
      {swatchRow('Theme', themed)}
      {swatchRow(
        themed.length ? 'Other colors' : isDecks ? 'Deck and theme colors' : 'Presentation and theme colors',
        swatches,
      )}
    </>
  );

  const content = (
    <div
      ref={popoverRef}
      className="color-popover"
      role="dialog"
      aria-label={modes.length > 1 ? 'Paint picker' : 'Color picker'}
      style={{ top: pos.top, left: pos.left, width: POPOVER_WIDTH }}
      onMouseDown={preserveFocus ? (e) => e.preventDefault() : undefined}
    >
      {/* Segmented Paint Mode Tabs (Solid | Linear | Radial) */}
      {modes.length > 1 && (
        <div className="paint-mode-tabs" role="tablist" aria-label="Paint mode">
          {tabs.order.map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={currentMode === m}
              className={`paint-mode-tab${currentMode === m ? ' active' : ''}`}
              onClick={() => switchMode(m)}
            >
              {modeLabel(m)}
            </button>
          ))}
        </div>
      )}

      {currentMode === 'none' ? (
        <>
          <div className="muted small" style={{ padding: '12px 4px', textAlign: 'center' }}>
            No color
          </div>
          {deckColors}
        </>
      ) : (
        <>
          {/* 2D Saturation / Brightness Box */}
          <div
            ref={svRef}
            className="color-sv"
            role="slider"
            tabIndex={0}
            aria-label="Saturation and brightness"
            aria-valuetext={`${Math.round(hsv.s)}% saturation, ${Math.round(hsv.v)}% brightness`}
            style={{ backgroundColor: `hsl(${Math.round(hsv.h)}, 100%, 50%)` }}
            onPointerDown={(e) => {
              draggingSv.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateSvFromPointer(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (draggingSv.current) updateSvFromPointer(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (!draggingSv.current) return;
              draggingSv.current = false;
              updateSvFromPointer(e.clientX, e.clientY, true);
            }}
            onKeyDown={(e) => {
              const step = e.shiftKey ? 10 : 2;
              if (e.key === 'ArrowRight') emitHsv({ ...hsv, s: Math.min(100, hsv.s + step) }, true);
              else if (e.key === 'ArrowLeft') emitHsv({ ...hsv, s: Math.max(0, hsv.s - step) }, true);
              else if (e.key === 'ArrowUp') emitHsv({ ...hsv, v: Math.min(100, hsv.v + step) }, true);
              else if (e.key === 'ArrowDown') emitHsv({ ...hsv, v: Math.max(0, hsv.v - step) }, true);
              else return;
              e.preventDefault();
            }}
          >
            <div className="color-sv-thumb" style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%` }} />
          </div>

          {/* Hue + Alpha Sliders */}
          <div className="col" style={{ gap: 8 }}>
            <div className="color-slider-track color-hue-track">
              <input
                type="range"
                min={0}
                max={359}
                value={Math.round(hsv.h)}
                aria-label="Hue"
                className="color-range"
                onChange={(e) => emitHsv({ ...hsv, h: Number(e.target.value) })}
              />
            </div>
            {alpha && (
              <div className="color-slider-track color-checkerboard">
                <div
                  className="color-alpha-grad"
                  style={{ background: `linear-gradient(to right, transparent, ${opaqueHex})` }}
                />
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(hsv.a * 100)}
                  aria-label="Opacity"
                  className="color-range"
                  onChange={(e) => emitHsv({ ...hsv, a: Number(e.target.value) / 100 })}
                />
              </div>
            )}
          </div>

          {/* Solid Hex + Alpha + Eyedropper (in gradient mode the active-stop bar below holds hex + pos%) */}
          {value.kind !== 'gradient' && (
            <div className="row" style={{ gap: 6 }}>
              <HexInput
                color={activeColor}
                alpha={alpha}
                ariaLabel="Hex color"
                className="color-hex-box mono"
                onColor={emitColor}
              />
              {alpha && (
                <label className="color-pct-box" title="Opacity percentage">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={Math.round(hsv.a * 100)}
                    aria-label="Opacity percentage"
                    className="mono"
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      emitHsv({ ...hsv, a: pct / 100 });
                    }}
                  />
                  <span className="muted">%</span>
                </label>
              )}
              {hasEyeDropper && (
                <button
                  type="button"
                  className="small"
                  onClick={pickFromScreen}
                  title="Pick color from screen"
                >
                  Pick
                </button>
              )}
            </div>
          )}

          {deckColors}

          {/* The gradient's ramp and the selected color's row */}
          {value.kind === 'gradient' && (
            <div
              className="col paint-grad-section"
              style={{ gap: 8, borderTop: '1px solid var(--line)', paddingTop: 10 }}
              data-gradient={value.gradient.kind}
            >
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                <span className="small" style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                  Gradient
                </span>
                {value.gradient.kind === 'linear' && (
                  <div className="row" style={{ gap: 3, alignItems: 'center' }}>
                    {ANGLE_CHIPS.map((deg) => (
                      <button
                        key={deg}
                        type="button"
                        className={`paint-angle-chip${(value.gradient.angle ?? 90) === deg ? ' on' : ''}`}
                        onClick={() => setGradient({ ...value.gradient, angle: deg })}
                      >
                        {deg}°
                      </button>
                    ))}
                    <label className="paint-angle-input" title="Gradient angle in degrees">
                      <input
                        type="number"
                        aria-label="Angle"
                        min={-360}
                        max={360}
                        step={15}
                        value={Math.round(value.gradient.angle ?? 90)}
                        className="mono"
                        onMouseDown={(e) => e.stopPropagation()}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) {
                            setGradient({
                              ...value.gradient,
                              angle: Math.max(-36000, Math.min(36000, v)),
                            });
                          }
                        }}
                      />
                      <span className="muted">°</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="grad-ramp-wrap">
                <div
                  className="grad-ramp-bar color-checkerboard"
                  title="Click to add a color"
                  onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    if (r.width <= 0) return;
                    addStopAt((e.clientX - r.left) / r.width);
                  }}
                >
                  <div
                    className="grad-ramp-fill"
                    style={{
                      background: `linear-gradient(90deg, ${value.gradient.stops
                        .map((s) => `${rgbaCss(s.color)} ${Math.round(s.at * 1000) / 10}%`)
                        .join(', ')})`,
                    }}
                  />
                </div>
                <div className="grad-ramp-pins">
                  {value.gradient.stops.map((s, i) => (
                    <button
                      // biome-ignore lint/suspicious/noArrayIndexKey: stops are ordered by position
                      key={i}
                      type="button"
                      className={`grad-ramp-pin${i === clampedStopIdx ? ' active' : ''}`}
                      aria-label={`Select gradient color ${i + 1}`}
                      aria-pressed={i === clampedStopIdx}
                      style={{ left: `${s.at * 100}%`, background: rgbaCss(s.color) }}
                      onClick={(e) => {
                        e.stopPropagation();
                        // The click that ends a drag lands on the pin the drag started on, which by now may
                        // show another stop (pins are keyed by index): the dragged stop is already active.
                        if (e.currentTarget.dataset.moved === '1') {
                          delete e.currentTarget.dataset.moved;
                          return;
                        }
                        setActiveStopIdx(i);
                      }}
                      onPointerDown={(e) => {
                        setActiveStopIdx(i);
                        e.currentTarget.dataset.dragging = '1';
                        delete e.currentTarget.dataset.moved;
                        e.currentTarget.setPointerCapture(e.pointerId);
                      }}
                      onPointerMove={(e) => {
                        if (e.currentTarget.dataset.dragging !== '1') return;
                        const r = e.currentTarget.parentElement?.getBoundingClientRect();
                        if (!r || r.width <= 0) return;
                        e.currentTarget.dataset.moved = '1';
                        // The dragged stop is the active one (moveStop keeps it active when the stops
                        // re-sort past each other), whichever pin index it has now.
                        updateStopAt(clampedStopIdx, (e.clientX - r.left) / r.width);
                      }}
                      onPointerUp={(e) => {
                        delete e.currentTarget.dataset.dragging;
                      }}
                      onPointerCancel={(e) => {
                        delete e.currentTarget.dataset.dragging;
                      }}
                    />
                  ))}
                </div>
              </div>

              {/* The selected color: Color N [■ #hex] [pos%] [add] [remove] */}
              <div className="row paint-stop-bar" style={{ gap: 4, alignItems: 'center' }}>
                <span className="muted small" style={{ whiteSpace: 'nowrap', minWidth: 38 }}>
                  Color {clampedStopIdx + 1}
                </span>
                {/* A label, so a tap anywhere on the box (its swatch too) focuses the hex field. */}
                <label className="paint-stop-hex-wrap">
                  <span className="paint-stop-swatch" style={{ background: rgbaCssString(activeColor) }} />
                  <HexInput
                    color={activeColor}
                    alpha={alpha}
                    ariaLabel="Gradient color"
                    className="paint-stop-hex mono"
                    onColor={emitColor}
                  />
                </label>
                <label className="color-pct-box paint-stop-pct" title="Stop position in the gradient">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    aria-label="Position in the gradient"
                    value={Math.round((value.gradient.stops[clampedStopIdx]?.at ?? 0) * 100)}
                    className="mono"
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) => {
                      const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                      updateStopAt(clampedStopIdx, pct / 100);
                    }}
                  />
                  <span className="muted">%</span>
                </label>
                <button
                  type="button"
                  className="small paint-icon-btn"
                  aria-label="Add a color"
                  title="Add a color"
                  disabled={value.gradient.stops.length >= MAX_GRAD_STOPS}
                  onClick={() => addStopAt()}
                >
                  <Icon name="plus" size={11} />
                </button>
                <button
                  type="button"
                  className="small paint-icon-btn"
                  aria-label="Remove this color"
                  title="Remove this color"
                  disabled={value.gradient.stops.length <= MIN_GRAD_STOPS}
                  onClick={removeActiveStop}
                >
                  <Icon name="close" size={11} />
                </button>
              </div>
            </div>
          )}

          {/* Recent Colors (compact footer when solid) */}
          {value.kind !== 'gradient' && recent.length > 0 && (
            <div className="col" style={{ gap: 6, borderTop: '1px solid var(--line)', paddingTop: 8 }}>
              <span className="muted small">Recent</span>
              <div className="color-swatch-grid">
                {recent.map((c, idx) => (
                  <button
                    // biome-ignore lint/suspicious/noArrayIndexKey: recent colors list is small and ordered by recency
                    key={idx}
                    type="button"
                    className="color-swatch-btn color-checkerboard"
                    title={`${rgbaHex(c)} (${Math.round(c.a * 100)}%)`}
                    aria-label={`Recent color ${rgbaHex(c)}`}
                    onClick={() => emitColor(alpha ? c : { ...c, a: 1 })}
                  >
                    <span className="color-swatch-fill" style={{ background: rgbaCssString(c) }} />
                  </button>
                ))}
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );

  if (inline) return content;
  if (typeof document === 'undefined') return null;
  return createPortal(content, document.body);
}

/** The hex field of a colour: a full colour typed applies at once, a short one on Enter or when the field is left. */
function HexInput(props: {
  color: Rgba;
  alpha: boolean;
  ariaLabel: string;
  className: string;
  disabled?: boolean;
  onColor: (c: Rgba) => void;
}) {
  const { color, alpha } = props;
  const hex = rgbaHex(color);
  const [text, setText] = useState(hex);
  const typed = useRef(false);
  useEffect(() => setText(hex), [hex]);
  const commit = () => {
    if (!typed.current) return;
    typed.current = false;
    const next = typedColor(text, color, alpha);
    if (next) props.onColor(next);
    else setText(hex);
    if (parseHexInput(text)) recordRecentColor(next ?? color);
  };
  return (
    <input
      type="text"
      value={text}
      maxLength={7}
      disabled={props.disabled}
      aria-label={props.ariaLabel}
      className={props.className}
      onMouseDown={(e) => e.stopPropagation()}
      onChange={(e) => {
        const v = e.target.value;
        typed.current = true;
        setText(v);
        const next = v.replace(/^#/, '').length === 6 ? typedColor(v, color, alpha) : undefined;
        if (next) props.onColor(next);
      }}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

export interface PaintPillProps {
  value: PaintValue;
  onChange: (next: PaintValue) => void;
  modes?: readonly PaintMode[];
  alpha?: boolean;
  disabled?: boolean;
  swatches?: readonly ColorSwatch[];
  /** The colour "Solid" starts from when there is none. */
  defaultSolid?: Rgba;
  ariaLabel?: string;
  compact?: boolean;
  swatchOnly?: boolean;
  face?: PaintFace;
}

/**
 * The floating bar's paint button: flat, as the buttons beside it, with what it paints in a word before its colour
 * ("Fill") or a sign over it (the "A" of the text's colour). `why`: what it is off for, in its tooltip.
 */
export type PaintFace = ({ word: string } | { sign: ReactNode }) & { why?: string };

/**
 * Unified inline Paint Pill supporting Solid (`[Swatch] [#hex] [opacity%]`), Gradient (`[GradSwatch] [Linear · 90°]`), and `None`.
 */
export function PaintPill({
  value,
  onChange,
  modes = ['solid', 'linear', 'radial'],
  alpha = true,
  disabled,
  swatches,
  defaultSolid,
  ariaLabel,
  compact = false,
  swatchOnly = false,
  face,
}: PaintPillProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  const swatchBg =
    value.kind === 'solid'
      ? rgbaCssString(value.color)
      : value.kind === 'gradient'
        ? gradientCssPreview(value.gradient)
        : 'linear-gradient(135deg, transparent 45%, #ef4444 45%, #ef4444 55%, transparent 55%)';

  const summaryText =
    value.kind === 'none'
      ? 'None'
      : value.kind === 'gradient'
        ? value.gradient.kind === 'linear'
          ? `Linear · ${Math.round(value.gradient.angle ?? 90)}°`
          : 'Radial'
        : rgbaHex(value.color);

  const popover = open && !disabled && (
    <PaintPopover
      anchor={triggerRef.current}
      value={value}
      modes={modes}
      alpha={alpha}
      swatches={swatches}
      defaultSolid={defaultSolid}
      onChange={onChange}
      onClose={() => setOpen(false)}
    />
  );

  if (face)
    return (
      <>
        <button
          ref={triggerRef}
          type="button"
          className={`small ghost paint-face${'sign' in face ? ' sign' : ''}`}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          title={`${ariaLabel} (${summaryText})${face.why ? `: ${face.why}` : ''}`}
          onClick={() => setOpen((o) => !o)}
        >
          {'sign' in face ? face.sign : face.word}
          <span className={`paint-face-chip${value.kind === 'none' ? ' none' : ' color-checkerboard'}`}>
            {value.kind !== 'none' && <span className="color-pill-fill" style={{ background: swatchBg }} />}
          </span>
        </button>
        {popover}
      </>
    );

  return (
    <span
      className={`color-pill${compact ? ' compact' : ''}${swatchOnly ? ' swatch-only' : ''}${disabled ? ' disabled' : ''}`}
    >
      <button
        ref={triggerRef}
        type="button"
        className="color-pill-chip color-checkerboard"
        disabled={disabled}
        aria-label={ariaLabel ?? 'Open paint picker'}
        aria-expanded={open}
        title={`${ariaLabel ?? 'Open paint picker'} (${summaryText})`}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="color-pill-fill" style={{ background: swatchBg }} />
      </button>
      {swatchOnly ? null : value.kind === 'solid' && !compact ? (
        <>
          <HexInput
            color={value.color}
            alpha={alpha}
            disabled={disabled}
            ariaLabel="Hex color"
            className="color-pill-hex mono"
            onColor={(color) => onChange({ kind: 'solid', color })}
          />
          {alpha && (
            <span className="color-pill-alpha" title="Opacity percentage">
              <input
                type="number"
                min={0}
                max={100}
                value={Math.round(value.color.a * 100)}
                disabled={disabled}
                aria-label="Opacity percentage"
                className="mono"
                onChange={(e) => {
                  const pct = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                  onChange({ kind: 'solid', color: { ...value.color, a: pct / 100 } });
                }}
              />
              <span className="muted small">%</span>
            </span>
          )}
        </>
      ) : (
        <button
          type="button"
          className="paint-pill-summary"
          disabled={disabled}
          onClick={() => setOpen((o) => !o)}
        >
          {summaryText}
        </button>
      )}
      {popover}
    </span>
  );
}

export interface ColorPillProps {
  value: Rgba;
  onChange: (c: Rgba) => void;
  alpha?: boolean;
  disabled?: boolean;
  swatches?: readonly ColorSwatch[];
  ariaLabel?: string;
  compact?: boolean;
  swatchOnly?: boolean;
  face?: PaintFace;
}

/**
 * Unified inline solid ColorPill: `[Swatch] [#hex] [opacity%]` (or compact `[Swatch] [#hex]` in floating bars).
 */
export function ColorPill({
  value,
  onChange,
  alpha = true,
  disabled,
  swatches,
  ariaLabel,
  compact,
  swatchOnly,
  face,
}: ColorPillProps) {
  return (
    <PaintPill
      value={{ kind: 'solid', color: value }}
      modes={['solid']}
      alpha={alpha}
      disabled={disabled}
      swatches={swatches}
      ariaLabel={ariaLabel ?? 'Open color picker'}
      compact={compact}
      swatchOnly={swatchOnly}
      face={face}
      onChange={(next) => {
        if (next.kind === 'solid') onChange(next.color);
      }}
    />
  );
}
