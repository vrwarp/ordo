import {
  canRefit,
  type SlideObject,
  TEXT_OVERFLOW_LABEL,
  TEXT_OVERFLOW_OPTIONS,
  type TextStyle,
  textOverflowOf,
} from '@ordo/domain';
import { Check, Select } from '../../components/fields.tsx';
import { Radios } from '../../components/Radios.tsx';
import {
  FallbackFontField,
  insetsOf,
  withFallback,
  withField,
  withInset,
} from '../../components/TextStyleEditor.tsx';
import { NumberField } from '../../components/fields.tsx';
import { refit, setTextOverflow } from './actions.ts';
import { useEditor } from './editorStore.ts';
import { useEditorOptions, useEditorTools } from './editorTools.ts';
import { LangField } from './LangField.tsx';
import { writeLang, writeLetterSpacing } from './selectionWrites.ts';
import type { ObjectSectionContext } from './objectSections.ts';
import { SliderField } from './SliderField.tsx';
import { TextLookSection } from './editorParts.tsx';
import { fitMessage } from './textFit.ts';
import { barState } from './FormatBar.tsx';
import { selectionStyle } from './ops/text.ts';

/*
 * ed1 EO-2b (`OPTIONS_PANEL_ON`): a text box's settings, one home each, in place of 0.15.0's "Readability & text
 * box" fine-tune (TextStyleEditor `fineTune`, which Settings still uses):
 * - Content: Line spacing and Letter spacing (visible by default), the fit banner and Text overflow (main #73: Show
 *   all text, Shrink to fit, Clip to box, set on every selected text box; 'Re-fit text' while shrinking);
 * - Look: the Text look (Style tiles, Fill, effect rows; its options under the rows, no Options disclosure);
 * - Advanced: exact font weight, wrap, insets, direction, line spacing model, fallback font.
 * Each control names the stored path it writes (`data-field`); a themed lyric box marks its override as before.
 */

type TextObject = Extract<SlideObject, { type: 'text' }>;

/** The text boxes 'Text overflow' shows and sets: `o`, and those selected with it that can be edited. */
export function overflowBoxes(
  objects: readonly SlideObject[],
  ids: readonly string[],
  o: TextObject,
): TextObject[] {
  const all = objects.filter((x): x is TextObject => x.type === 'text' && !x.locked && ids.includes(x.id));
  return all.some((x) => x.id === o.id) ? all : [o];
}

function useStyleWriter(ctx: ObjectSectionContext) {
  const o = ctx.o as TextObject;
  const write = (fn: (st: TextStyle) => TextStyle, k: keyof TextStyle, key?: string) =>
    ctx.set(
      (x) => (x.type === 'text' ? ({ ...x, style: fn(x.style) } as SlideObject) : x),
      key ?? `style:${o.id}:${String(k)}`,
      `style.${String(k)}`,
    );
  const mark = (k: keyof TextStyle) =>
    ctx.themed && ctx.marks.has(`style.${String(k)}`) ? (
      <span className="override-mark" title="Overrides the theme">
        {' '}
        ●
      </span>
    ) : null;
  return { o, write, mark };
}

export function TextSpacingSection(ctx: ObjectSectionContext) {
  const { o, write, mark } = useStyleWriter(ctx);
  const s = o.style;
  // ed1 EO-7 (EDITOR_FIXES_ON): with characters selected, letter spacing is the selection's.
  const fixes = useEditorOptions().fixes;
  const range = useEditor((st) => st.textRange);
  const sel = fixes && range.end > range.start && range.end <= o.text.length;
  // The readout is the selection's spacing (undefined: mixed, shown as the box's with "(mixed)").
  const selSpacing = sel ? barState(o, selectionStyle(o, range.start, range.end)).letterSpacing : undefined;
  const mixedSpacing = sel && selSpacing === undefined;
  const msg = fitMessage(o);
  // 'Text overflow' goes to every selected text box (main #73), as in the fine-tune.
  const ids = useEditor((st) => st.objectIds);
  const boxes = overflowBoxes(ctx.slide?.objects ?? [], ids, o);
  const boxIds = boxes.map((b) => b.id);
  const first = textOverflowOf(boxes[0]!.style);
  const overflow = boxes.every((b) => textOverflowOf(b.style) === first) ? first : undefined;
  return (
    <fieldset className="col" disabled={ctx.readOnly} style={BARE} data-text-spacing>
      <SliderField
        id={o.id}
        slideId={ctx.slideId}
        label={<>Line spacing{mark('lineHeight')}</>}
        name="Line spacing"
        value={s.lineHeight ?? 1.2}
        min={0}
        max={100}
        sliderMin={0.8}
        sliderMax={2.5}
        step={0.05}
        disabled={ctx.readOnly}
        undoKey={`style:${o.id}:lineHeight`}
        field="style.lineHeight"
        write={(v, k) => write((st) => ({ ...st, lineHeight: v }), 'lineHeight', k)}
      />
      <SliderField
        id={o.id}
        slideId={ctx.slideId}
        label={
          <>
            Letter spacing{mixedSpacing ? ' (mixed)' : ''}
            {mark('letterSpacing')}
          </>
        }
        name="Letter spacing"
        value={selSpacing ?? s.letterSpacing ?? 0}
        min={-1000}
        max={1000}
        sliderMin={-2}
        sliderMax={12}
        step={0.5}
        suffix="px"
        disabled={ctx.readOnly}
        undoKey={`style:${o.id}:letterSpacing`}
        field="style.letterSpacing"
        write={(v, k) =>
          sel
            ? writeLetterSpacing(o, range, v, k)
            : write((st) => ({ ...st, letterSpacing: v }), 'letterSpacing', k)
        }
      />
      <div role="status">{msg && <div className="banner small">{msg}</div>}</div>
      <div className="col" style={{ gap: 4 }}>
        <span className="small muted">
          {TEXT_OVERFLOW_LABEL}
          {mark('autofit') ?? mark('overflow')}
        </span>
        <Radios
          bar
          label={TEXT_OVERFLOW_LABEL}
          value={overflow}
          options={TEXT_OVERFLOW_OPTIONS}
          disabled={ctx.readOnly}
          field="style.overflow"
          onChange={(v) => {
            if (!ctx.readOnly && v !== overflow) setTextOverflow(boxIds, v);
          }}
        />
      </div>
      {overflow === 'shrink' && (
        <div className="row wrap" style={{ gap: 6 }}>
          <button
            type="button"
            className="small"
            disabled={ctx.readOnly || !boxes.some((b) => canRefit(b.style))}
            onClick={() => refit(...boxIds)}
          >
            Re-fit text
          </button>
        </div>
      )}
    </fieldset>
  );
}

export function TextLookPanelSection(ctx: ObjectSectionContext) {
  const tools = useEditorTools();
  if (!tools.wordart) return null;
  return (
    <fieldset className="col" disabled={ctx.readOnly} style={BARE} data-field="style.look">
      <TextLookSection {...ctx} />
    </fieldset>
  );
}

export function TextAdvancedSection(ctx: ObjectSectionContext) {
  const { o, write, mark } = useStyleWriter(ctx);
  const s = o.style;
  const fixes = useEditorOptions().fixes;
  const range = useEditor((st) => st.textRange);
  const ins = insetsOf(s);
  return (
    <fieldset className="col" disabled={ctx.readOnly} style={{ ...BARE, gap: 10 }} data-text-advanced>
      <div data-field="style.fontWeight">
        <Select
          label={<>Exact font weight{mark('fontWeight')}</>}
          value={String(s.fontWeight)}
          options={['100', '200', '300', '400', '500', '600', '700', '800', '900']}
          onChange={(v) => write((st) => ({ ...st, fontWeight: Number(v) }), 'fontWeight')}
        />
      </div>
      <div data-field="style.wrap">
        <Check
          label={<>Wrap lines{mark('wrap')}</>}
          value={s.wrap !== false}
          onChange={(on) => write((st) => withField(st, 'wrap', on ? undefined : false), 'wrap')}
        />
      </div>
      <div className="grid2" style={{ gap: 6 }} data-field="style.insets">
        {(
          [
            ['l', 'Inset left'],
            ['t', 'Inset top'],
            ['r', 'Inset right'],
            ['b', 'Inset bottom'],
          ] as const
        ).map(([side, label]) => (
          <NumberField
            key={side}
            label={
              <>
                {label}
                {mark('insets')}
              </>
            }
            value={ins[side]}
            min={0}
            onChange={(v) => write((st) => withInset(st, side, v), 'insets')}
          />
        ))}
      </div>
      <div className="grid2" style={{ gap: 8 }}>
        <div data-field="style.direction">
          <Select
            label={<>Direction{mark('direction')}</>}
            value={s.direction ?? 'auto'}
            options={[
              { value: 'auto', label: 'Auto' },
              { value: 'ltr', label: 'Left to right' },
              { value: 'rtl', label: 'Right to left' },
            ]}
            onChange={(v) =>
              write((st) => withField(st, 'direction', v === 'auto' ? undefined : v), 'direction')
            }
          />
        </div>
        <div data-field="style.lineModel">
          <Select
            label={<>Line spacing model{mark('lineModel')}</>}
            value={s.lineModel ?? 'ordo'}
            options={[
              { value: 'ordo', label: 'ordo' },
              { value: 'office', label: 'PowerPoint' },
            ]}
            onChange={(v) =>
              write((st) => withField(st, 'lineModel', v === 'ordo' ? undefined : v), 'lineModel')
            }
          />
        </div>
      </div>
      {fixes && (
        <div data-field="style.lang">
          <LangField
            label={range.end > range.start ? 'Language of the selection' : 'Language'}
            value={s.lang ?? ''}
            disabled={ctx.readOnly}
            onChange={(tag) => writeLang(o, range, tag)}
          />
        </div>
      )}
      <div data-field="style.fallbackFonts">
        <FallbackFontField
          label={<>Fallback font{mark('fallbackFonts')}</>}
          value={s.fallbackFonts?.[0] ?? ''}
          onChange={(f) => write((st) => withFallback(st, f), 'fallbackFonts')}
        />
      </div>
    </fieldset>
  );
}

const BARE = { border: 0, margin: 0, padding: 0, minWidth: 0, gap: 8 } as const;
