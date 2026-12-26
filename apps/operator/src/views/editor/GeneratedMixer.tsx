import type { GeneratedSpec, Media } from '@ordo/domain';
import { PALETTE, PALETTE_GROUPS, paletteName } from '@ordo/renderer/motion/palettes.ts';
import { canPanOn } from '@ordo/renderer/motion/sways.ts';
import { SWELL_DEFAULT, SWELL_SECTIONS } from '@ordo/renderer/motion/swell.ts';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Dialog } from '../../components/Dialog.tsx';
import { movesNote, sameRecipe } from '../../lib/generated.ts';
import {
  asOwn,
  families,
  LAYER_AMOUNT,
  LAYER_BLEND,
  layerValue,
  MIX_LAYERS,
  type MixLayer,
  type MixStart,
  type OptionLayer,
  suggestedName,
  surprise,
  type ToneMode,
  upToDate,
  WORD_PLACES,
  withAccent,
  withAmount,
  withBlend,
  withDensity,
  withPan,
  withOption,
  withScale,
  withSpeed,
  withSwell,
  withTone,
  withWords,
  withZoneAmt,
} from '../../lib/mixer.ts';
import { generatedBackground } from '../../services/generated.ts';
import { useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { optionThumb, paletteThumb } from './generatedThumbs.ts';
import { MotionPreview } from './MotionPreview.tsx';

/** Words of a hymn in the public domain, to see the picture as the room will. */
export const WORDS = ['When peace, like a river,', 'attendeth my way'];
const UNDO_STEPS = 60;

/** A recipe and the ones before it; `tag` names the slider a run of changes comes from, which is one step back. */
type History = { spec: GeneratedSpec; before: GeneratedSpec[]; tag?: string };

function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  ends: readonly [string, string];
  onChange: (v: number) => void;
}) {
  return (
    <label className="mixer-slider">
      <span>{props.label}</span>
      <input
        type="range"
        min={props.min}
        max={props.max}
        step={0.01}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <span className="ends" aria-hidden="true">
        <span>{props.ends[0]}</span>
        <span>{props.ends[1]}</span>
      </span>
    </label>
  );
}

function Tile(props: { name: string; note?: string; on: boolean; style?: object; onPick: () => void }) {
  return (
    <button
      type="button"
      className={`thumb${props.on ? ' selected' : ''}`}
      aria-pressed={props.on}
      title={props.note ? `${props.name}. ${props.note}` : props.name}
      onClick={props.onPick}
    >
      <div className="img" style={props.style} aria-hidden="true" />
      <div className="cap">
        <span className="ellipsis">{props.name}</span>
      </div>
    </button>
  );
}

type TileItem = { key: string | undefined; name: string; style?: object };

/** The options of a layer, by family, that have the words of the search in their name or family. */
function useTiles(layer: MixLayer, q: string): [family: string, items: TileItem[]][] {
  return useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const all: [string, TileItem[]][] = [];
    if (layer === 'colors')
      for (const [family, ids] of PALETTE_GROUPS)
        all.push([
          family,
          ids.map((id) => ({ key: id, name: paletteName(id), style: paletteThumb(PALETTE[id]) })),
        ]);
    else if (layer !== 'place') {
      const none = MIX_LAYERS.find((l) => l.id === layer)?.none;
      if (none) all.push(['', [{ key: undefined, name: none }]]);
      let at = 0;
      for (const [family, list] of families(layer))
        all.push([family, list.map(([key, name]) => ({ key, name, style: optionThumb(layer, at++) }))]);
      // Without families the choice to leave the layer out is the first of the one list.
      if (none && all.length === 2 && !all[1]![0]) all.splice(0, 2, ['', [...all[0]![1], ...all[1]![1]]]);
    }
    return all
      .map(([family, items]): [string, TileItem[]] => [
        family,
        items.filter((i) => words.every((w) => `${i.name} ${family}`.toLowerCase().includes(w))),
      ])
      .filter(([, items]) => items.length > 0);
  }, [layer, q]);
}

/**
 * The mixer (design/32 "The mixer"): makes a generated background out of its layers, starting from a scene of the
 * list, a mix of the library or nothing, with the picture moving beside the choices. Using it draws its still and
 * keeps both in the library; a background that is in use somewhere is never changed by it, the mix is a new one.
 */
export default function GeneratedMixer(props: {
  start: MixStart;
  /** What stands over the picture, if not the hymn. */
  lines?: readonly string[];
  onPick: (m: Media) => void;
  onClose: () => void;
}) {
  const { lines = WORDS } = props;
  // The first one: what is changed is measured against it.
  const [start] = useState<MixStart>(() => ({ ...props.start, spec: upToDate(props.start.spec) }));
  const media = useLibrary((s) => s.data.media);
  const motion = useLibrary((s) => s.data.settings.motion);
  const [history, setHistory] = useState<History>({ spec: start.spec, before: [] });
  const { spec } = history;
  const [layer, setLayer] = useState<MixLayer>(start.from === 'new' ? 'light' : 'colors');
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState<string>();
  const [words, setWords] = useState(true);
  const [playing, setPlaying] = useState(
    () => typeof matchMedia !== 'function' || !matchMedia('(prefers-reduced-motion: reduce)').matches,
  );
  const [moment, setMoment] = useState(0);
  const [previewLevel, setPreviewLevel] = useState<number>(SWELL_DEFAULT);
  const [busy, setBusy] = useState<'drawing' | 'saving'>();
  const [leaving, setLeaving] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const tray = useRef<HTMLDivElement>(null);
  const tiles = useTiles(layer, q);

  // The option in use is in sight when its layer is opened.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only another layer scrolls the list.
  useEffect(() => {
    const box = tray.current;
    const on = box?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (box) box.scrollTop = on ? Math.max(0, on.offsetTop - box.offsetTop - box.clientHeight / 3) : 0;
  }, [layer]);

  const change = (next: GeneratedSpec, tag?: string) => {
    setHistory((h) => ({
      spec: asOwn(next, start),
      before: tag && tag === h.tag ? h.before : [...h.before, h.spec].slice(-UNDO_STEPS),
      ...(tag ? { tag } : {}),
    }));
  };
  const undo = () =>
    setHistory((h) => (h.before.length ? { spec: h.before.at(-1)!, before: h.before.slice(0, -1) } : h));
  const pick = (key: string | undefined) => {
    if (layer === 'colors') change({ ...spec, colors: [...PALETTE[key as keyof typeof PALETTE]] });
    else if (layer !== 'place') change(withOption(spec, layer, key));
    if (layer === 'grace' && key) setMoment((n) => n + 1);
  };

  const changed = !sameRecipe(spec, start.spec);
  const names = useMemo(() => media.map((m) => m.name), [media]);
  /** As it was opened: using it uses the library's item, and there is nothing new to name. */
  const asIs = start.from !== 'new' && !changed;
  const name = asIs ? start.name : (typed ?? suggestedName(spec, start, names));
  /** Closes, after a question when a mix would be lost (one that is being made is in the library soon: `use`). */
  const leave = () => {
    if (busy || !changed) props.onClose();
    else setLeaving(true);
  };
  const stay = () => setLeaving(false);
  // Not `autoFocus`: this dialog holds the focus until the question's own is up (`registerModal`).
  const stayButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (leaving) stayButton.current?.focus();
  }, [leaving]);

  const use = async () => {
    setBusy('drawing');
    try {
      const m = await generatedBackground(name.trim() || suggestedName(spec, start, names), spec, (step) => {
        if (open.current) setBusy(step);
      });
      // Closed while it was made: it is in the library, and nothing is changed behind the user's back.
      if (open.current) props.onPick(m);
    } catch (e) {
      toast(errorText(e), 'error', 10000);
    } finally {
      if (open.current) setBusy(undefined);
    }
  };

  const isOn = (key: string | undefined) =>
    layer === 'colors'
      ? layerValue({ ...spec, tone: undefined }, 'colors') === paletteName(key ?? '')
      : layer === 'symbol'
        ? (spec.symbolStyle ? spec.symbol : undefined) === key
        : layer !== 'place' && spec[layer as OptionLayer] === key;
  const blend = LAYER_BLEND[layer];
  const blendKey = blend ? (spec[blend.field] ?? blend.plain) : '';
  const blendNote = families('blend')
    .flatMap(([, list]) => list)
    .find(([key]) => key === blendKey)?.[2];
  const amtField = LAYER_AMOUNT[layer];
  const layerActive =
    layer === 'symbol'
      ? Boolean(spec.symbolStyle)
      : layer !== 'colors' && layer !== 'place' && Boolean(spec[layer]);
  const set = (patch: Partial<GeneratedSpec>, tag: string) => change({ ...spec, ...patch }, tag);
  const title = MIX_LAYERS.find((l) => l.id === layer)!.name;

  const controls: ReactNode[] = [];
  if (layer === 'colors') {
    controls.push(
      <div key="own" className="row wrap" role="group" aria-label="Your own colours">
        {(['Dark', 'Middle', 'Light'] as const).map((label, i) => (
          <label key={label} className="row small">
            <input
              type="color"
              value={spec.colors[i]}
              onChange={(e) => {
                const colors: GeneratedSpec['colors'] = [...spec.colors];
                colors[i] = e.target.value;
                set({ colors }, `color${i}`);
              }}
            />
            {label}
          </label>
        ))}
        <span className="row small" style={{ marginLeft: 6 }}>
          <label className="row small">
            <input
              type="color"
              value={spec.accent ?? spec.colors[2]}
              onChange={(e) => change(withAccent(spec, e.target.value), 'accent')}
            />
            Accent
          </label>
          {spec.accent && (
            <button type="button" className="small ghost" onClick={() => change(withAccent(spec, undefined))}>
              Clear
            </button>
          )}
        </span>
      </div>,
      <label key="tone" className="row wrap small">
        Surface tone
        <select
          value={spec.tone ?? 'dark'}
          onChange={(e) => change(withTone(spec, e.target.value as ToneMode))}
        >
          <option value="dark">Dark (white words)</option>
          <option value="light">Light parchment (dark words)</option>
        </select>
        <span className="muted">
          {spec.tone === 'light'
            ? 'Warm daylight paper with a brightness floor for dark lyrics.'
            : 'Deep sanctuary ceiling so white lyrics stay legible.'}
        </span>
      </label>,
    );
  }
  if (layer === 'light' && spec.light)
    controls.push(
      <Slider
        key="sun"
        label="Where the light stands"
        ends={['Left', 'Right']}
        min={0}
        max={1}
        value={spec.sun}
        onChange={(sun) => set({ sun }, 'sun')}
      />,
    );
  if (amtField && layerActive)
    controls.push(
      <Slider
        key="amt"
        label="Strength"
        ends={['Subtle', 'Full']}
        min={0}
        max={1}
        value={spec[amtField] ?? 1}
        onChange={(v) => change(withAmount(spec, layer, v), amtField)}
      />,
    );
  if ((layer === 'shade' || layer === 'shape') && layerActive)
    controls.push(
      <Slider
        key="scale"
        label="Scale"
        ends={['Wide', 'Close']}
        min={0.5}
        max={2}
        value={spec.scale ?? 1}
        onChange={(v) => change(withScale(spec, v), 'scale')}
      />,
    );
  if (layer === 'shade' && canPanOn(spec.shade))
    controls.push(
      <label key="pan" className="row wrap small">
        It moves
        <select
          value={spec.pan ?? ''}
          onChange={(e) => change(withPan(spec, (e.target.value || undefined) as GeneratedSpec['pan']))}
        >
          <option value="">Back and forth</option>
          <option value="left">On and on to the left</option>
          <option value="right">On and on to the right</option>
        </select>
      </label>,
    );
  if (layer === 'dust' && spec.dust)
    controls.push(
      <Slider
        key="density"
        label="Particle density"
        ends={['Sparse', 'Full']}
        min={0}
        max={1}
        value={spec.density ?? spec.energy}
        onChange={(v) => change(withDensity(spec, v), 'density')}
      />,
    );
  if (blend && spec[layer as OptionLayer])
    controls.push(
      <label key="blend" className="row wrap small">
        How it blends
        <select value={blendKey} onChange={(e) => change(withBlend(spec, layer, e.target.value))}>
          {families('blend').map(([family, list]) => (
            <optgroup key={family} label={family}>
              {list.map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <span className="muted">{blendNote}</span>
      </label>,
    );
  if (layer === 'symbol' && spec.symbolStyle) {
    controls.push(
      <label key="style" className="row small">
        How it appears
        <select value={spec.symbolStyle} onChange={(e) => change({ ...spec, symbolStyle: e.target.value })}>
          {families('symbolStyle').flatMap(([, list]) =>
            list.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            )),
          )}
        </select>
      </label>,
    );
    if (spec.light === 'hill')
      controls.push(
        <label key="shadow" className="row small">
          Its shadow
          <select
            value={spec.shadow ?? ''}
            onChange={(e) => {
              const { shadow: _, ...rest } = spec;
              change(e.target.value ? { ...rest, shadow: e.target.value } : rest);
            }}
          >
            <option value="">None</option>
            <option value="ground">Along the ground</option>
            <option value="air">Along the ground and in the air</option>
          </select>
        </label>,
      );
    else
      controls.push(
        <Slider
          key="height"
          label="Size"
          ends={['Small', 'Large']}
          min={0.15}
          max={1.2}
          value={spec.height ?? 0.46}
          onChange={(height) => set({ height }, 'height')}
        />,
        <Slider
          key="y"
          label="Up or down"
          ends={['Low', 'High']}
          min={-0.5}
          max={0.2}
          value={spec.y ?? -0.24}
          onChange={(y) => set({ y }, 'y')}
        />,
      );
    controls.push(
      <Slider
        key="x"
        label="Left or right"
        ends={['Left', 'Right']}
        min={-0.6}
        max={0.6}
        value={spec.x}
        onChange={(x) => set({ x }, 'x')}
      />,
    );
  }
  if (layer === 'grace')
    controls.push(
      <span key="note" className="row wrap small">
        <span className="muted">Something small that passes once every few minutes.</span>
        {spec.grace && (
          <button type="button" className="small" onClick={() => setMoment((n) => n + 1)}>
            Show it now
          </button>
        )}
      </span>,
    );

  const activeLevel = spec.swell ? previewLevel : SWELL_DEFAULT;
  const body = (
    <div className="mixer" aria-busy={!!busy}>
      <div className="mixer-side">
        <MotionPreview
          spec={spec}
          playing={playing}
          moment={moment}
          level={activeLevel}
          words={words ? lines : []}
        />
        <div className="row">
          <button
            type="button"
            className="small"
            onClick={() => change(withWords(surprise(), spec.words ?? 'middle'))}
          >
            Surprise me
          </button>
          <button type="button" className="small" disabled={!history.before.length} onClick={undo}>
            Undo
          </button>
          <span className="spacer" />
          <button type="button" className="small ghost" onClick={() => setPlaying(!playing)}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <button type="button" className="small ghost" aria-pressed={words} onClick={() => setWords(!words)}>
            {words ? 'Hide words' : 'Show words'}
          </button>
        </div>
        {spec.swell && (
          <div className="mixer-swell" role="group" aria-label="Preview song section swell">
            <span className="muted small">Swell:</span>
            {SWELL_SECTIONS.map((sec) => (
              <button
                key={sec.id}
                type="button"
                className={`small${Math.abs(previewLevel - sec.level) < 0.01 ? ' on' : ' ghost'}`}
                aria-pressed={Math.abs(previewLevel - sec.level) < 0.01}
                onClick={() => setPreviewLevel(sec.level)}
              >
                {sec.label}
              </button>
            ))}
          </div>
        )}
        <div className="mixer-layers" role="group" aria-label="What it is made of">
          {MIX_LAYERS.map((l) => (
            <button
              key={l.id}
              type="button"
              className={l.id === layer ? 'on' : ''}
              aria-pressed={l.id === layer}
              onClick={() => {
                setLayer(l.id);
                setQ('');
              }}
            >
              <span className="muted">{l.name}</span>
              <span className="ellipsis">{layerValue(spec, l.id)}</span>
            </button>
          ))}
        </div>
      </div>
      <section className="mixer-options" aria-label={title}>
        <div className="row">
          <h4>{title}</h4>
          <span className="spacer" />
          {tiles.length + (q ? 1 : 0) > 1 && (
            <input
              type="search"
              placeholder={`Search ${title.toLowerCase()}`}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          )}
        </div>
        {controls.length > 0 && <div className="mixer-controls">{controls}</div>}
        {layer === 'place' ? (
          <div className="mixer-controls">
            <Slider
              label="Movement speed"
              ends={['Still', 'Upbeat']}
              min={0}
              max={1}
              value={spec.speed ?? spec.energy}
              onChange={(v) => change(withSpeed(spec, v), 'speed')}
            />
            {spec.dust && (
              <Slider
                label="Particle density"
                ends={['Sparse', 'Full']}
                min={0}
                max={1}
                value={spec.density ?? spec.energy}
                onChange={(v) => change(withDensity(spec, v), 'density')}
              />
            )}
            <Slider
              label="The middle of the picture"
              ends={['Left', 'Right']}
              min={-0.6}
              max={0.6}
              value={spec.x}
              onChange={(x) => set({ x }, 'x')}
            />
            <label className="row wrap small">
              <input
                type="checkbox"
                checked={spec.swell === true}
                onChange={(e) => {
                  const on = e.target.checked;
                  change(withSwell(spec, on));
                  setPreviewLevel(on ? 0.78 : SWELL_DEFAULT);
                }}
              />
              Follow song sections (Swell)
              <span className="muted">Opens on choruses and bridges, settles on verses and prayer.</span>
            </label>
            <label className="row wrap small">
              Where the words stand
              <select
                value={spec.words ?? 'middle'}
                onChange={(e) => change(withWords(spec, e.target.value))}
              >
                {WORD_PLACES.map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              <span className="muted">No light dazzles behind them.</span>
            </label>
            {spec.words !== 'none' && (
              <Slider
                label="Pocket strength"
                ends={['Soft', 'Strong']}
                min={0}
                max={1}
                value={spec.zoneAmt ?? 1}
                onChange={(v) => change(withZoneAmt(spec, v), 'zoneAmt')}
              />
            )}
            <span className="row wrap small">
              <button
                type="button"
                className="small"
                onClick={() => change({ ...spec, seed: Math.floor(Math.random() * 10_000) })}
              >
                Another variation
              </button>
              <span className="muted">The same mix, with its clouds, stars and waves in other places.</span>
            </span>
          </div>
        ) : (
          <div className="mixer-tray" ref={tray}>
            {tiles.map(([family, items]) => (
              <section key={family} aria-label={family || title}>
                {family && <h5>{family}</h5>}
                <div className="generated-grid small">
                  {items.map((i) => (
                    <Tile
                      key={i.key ?? 'none'}
                      name={i.name}
                      style={i.style}
                      on={isOn(i.key)}
                      onPick={() => pick(i.key)}
                    />
                  ))}
                </div>
              </section>
            ))}
            {!tiles.length && <span className="muted">Nothing here matches “{q}”.</span>}
          </div>
        )}
      </section>
    </div>
  );

  const still = motion?.moving === false ? movesNote({ generated: spec }, motion) : undefined;
  const footer = (
    <>
      {changed && start.from !== 'new' && (
        <button type="button" className="ghost" disabled={!!busy} onClick={() => change(start.spec)}>
          Back to {start.name}
        </button>
      )}
      <span className="grow muted small" style={{ alignSelf: 'center' }}>
        {still}
      </span>
      {!asIs && (
        <label className="row small">
          Name
          <input value={name} maxLength={80} disabled={!!busy} onChange={(e) => setTyped(e.target.value)} />
        </label>
      )}
      <button type="button" onClick={leave}>
        Cancel
      </button>
      <button type="button" className="primary" disabled={!!busy} onClick={() => void use()}>
        {busy === 'drawing' ? 'Drawing…' : busy === 'saving' ? 'Saving…' : 'Use this background'}
      </button>
    </>
  );
  const dialog = (
    <>
      <Dialog
        title={asIs ? start.name : start.from === 'new' ? 'Make your own background' : `Adjust ${start.name}`}
        width={1180}
        onClose={leave}
        footer={footer}
      >
        {body}
      </Dialog>
      {leaving && (
        // Here and not with `confirmDialog`: that one is drawn in the page, behind this dialog.
        <Dialog
          title="Leave without keeping this mix?"
          width={440}
          onClose={stay}
          footer={
            <>
              <button type="button" ref={stayButton} onClick={stay}>
                Keep mixing
              </button>
              <button type="button" className="danger" onClick={props.onClose}>
                Leave without keeping
              </button>
            </>
          }
        >
          <p style={{ margin: 0 }}>
            What you changed is lost if you leave now. To keep it, go back and press “Use this background”.
          </p>
        </Dialog>
      )}
    </>
  );
  // Out of the page's fields: a click on a label round the picker would press the picker's first button.
  return typeof document === 'undefined' ? dialog : createPortal(dialog, document.body);
}
