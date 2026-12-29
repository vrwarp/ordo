import { ITEM_MEDIA_ON } from '@ordo/domain/serviceOrder.ts';
import { type Look, newId, type SlideRule } from '@ordo/domain';
import { effectiveCountdownCorner, effectiveCountdownPreset } from '@ordo/renderer';
import { useMemo, useState } from 'react';
import { ColorField } from '../../components/ColorField.tsx';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import {
  BoxEditor,
  Check,
  Field,
  SegmentedControl,
  Select,
  TextField,
  TransitionEditor,
} from '../../components/fields.tsx';
import { TextStyleEditor } from '../../components/TextStyleEditor.tsx';
import { useProfile } from '../../lib/capabilities.ts';
import { newerLooks } from '../../lib/looksLive.ts';
import { controller } from '../../services/controller.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { currentRole } from '../../state/session.ts';
import { COUNTDOWN_CORNERS, COUNTDOWN_PRESETS } from '../../lib/countdownStyle.ts';
import { BackgroundPicker } from '../editor/BackgroundPicker.tsx';
import { LookPreview } from './LookPreview.tsx';
import {
  EMPTY_COLORS,
  emptyColorOf,
  keyedOut,
  LOOK_KINDS,
  nameList,
  overSlidesLabel,
  overSlidesOf,
  showsPart,
  withNextSlide,
  withPart,
  withProps,
  withSlideMode,
} from './lookParts.ts';
import { StageNotesOptions } from './StageNotesOptions.tsx';
import { SaveBar, useScreensDraft } from './useSettingsDraft.tsx';

/** What each kind of look is for; the kind itself sets names, the countdown's place and the notes' default. */
const KIND_HINTS: Record<Look['kind'], string> = {
  main: 'For the screens the congregation sees.',
  stage: 'For the people on stage: the words, what comes next, messages and speaker notes.',
  lowerThird: 'For a lobby, an overflow room or a video feed. Set the words and their place under Slides.',
  stream: 'For a switcher (ATEM) or OBS that keys out one color. Set that color under Empty screen.',
  custom: 'For any other screen, such as a choir monitor.',
};

const SECTION = { gap: 12, padding: '18px 0 20px' } as const;

/** A running service keeps its looks until someone shows it the new ones (design/39 §6). */
function LiveLooks() {
  const service = useLive((s) => (s.state.mode === 'live' ? s.state.resolved : undefined));
  const lib = useLibrary((s) => s.data);
  const newer = useMemo(() => service && newerLooks(service, lib), [service, lib]);
  const role = currentRole();
  const operates = useProfile(role) === 'full' && role === 'operate';
  if (!service || !operates) return null;
  return (
    <div className="banner row wrap" role="status" data-live-looks>
      <span className="grow">
        {newer
          ? `“${service.playlist.name}” is live with the looks it began with.`
          : `“${service.playlist.name}” is live. It keeps its looks: what you save here is for next time.`}
      </span>
      {newer && (
        <button type="button" className="small primary" onClick={() => controller()?.showLooks(newer)}>
          Show the saved looks now
        </button>
      )}
    </div>
  );
}

/** Data-driven look editor (prd/04): what a look shows, its slide mode, overlays, empty-screen color and transition. */
export function LooksPage() {
  const { outputs, looks, bar } = useScreensDraft('looks');
  const { draft, setDraft } = looks;
  const [selId, setSelId] = useState(draft[0]?.id);
  const look = draft.find((l) => l.id === selId) ?? draft[0];
  if (!look) return null;
  const change = (next: Look) => setDraft(draft.map((l) => (l.id === next.id ? next : l)));
  const set = (patch: Partial<Look>) => change({ ...look, ...patch });
  const setLayers = (patch: Partial<Look['layers']>) => set({ layers: { ...look.layers, ...patch } });
  const rule = look.layers.slide;
  const setRule = (r: SlideRule) => setLayers({ slide: r });
  const stage = look.kind === 'stage';

  const usedBy = (l: Look) => nameList(outputs.draft.filter((o) => o.lookId === l.id).map((o) => o.name));
  const whyKept = (l: Look) => {
    const usedScreens = outputs.draft.filter((o) => o.lookId === l.id);
    if (usedScreens.length)
      return `Used by ${nameList(usedScreens.map((o) => o.name))}. Give ${usedScreens.length === 1 ? 'it' : 'them'} another look on Screens first.`;
    return draft.length <= 1 ? 'The last look stays.' : undefined;
  };
  const duplicate = (l: Look) => {
    const copy = { ...structuredClone(l), id: newId(), name: `${l.name} copy` };
    setDraft([...draft, copy]);
    setSelId(copy.id);
  };
  const remove = async (l: Look) => {
    if (!(await confirmDialog('Delete look', `Delete “${l.name}”?`, 'Delete', true))) return;
    const next = draft.filter((x) => x.id !== l.id);
    setDraft(next);
    if (look.id === l.id) setSelId(next[0]?.id);
  };

  return (
    <div className="col" style={{ gap: 12 }}>
      <h2>Looks</h2>
      <LiveLooks />
      <div className="row wrap">
        {draft.map((l) => (
          <button
            key={l.id}
            type="button"
            className={l.id === look.id ? 'on' : ''}
            aria-pressed={l.id === look.id}
            onClick={() => setSelId(l.id)}
            onContextMenu={(e) =>
              openContextMenu(e, [
                { label: 'Duplicate', onSelect: () => duplicate(l) },
                { kind: 'separator' },
                { label: 'Delete…', danger: true, disabled: !!whyKept(l), onSelect: () => void remove(l) },
              ])
            }
          >
            {l.name}
          </button>
        ))}
        <span className="spacer" />
        <button type="button" className="ghost" onClick={() => duplicate(look)}>
          Duplicate
        </button>
        <button
          type="button"
          className="ghost danger"
          disabled={!!whyKept(look)}
          title={whyKept(look)}
          onClick={() => void remove(look)}
        >
          Delete
        </button>
      </div>
      <div className="row" style={{ alignItems: 'flex-start', gap: 20 }}>
        <div className="col grow" style={{ gap: 12, maxWidth: 560 }}>
          <div className="grid2">
            <TextField label="Name" value={look.name} onChange={(name) => set({ name })} />
            <Select
              label="For"
              value={look.kind}
              options={(['main', 'stage', 'lowerThird', 'stream', 'custom'] as const).map((k) => ({
                value: k,
                label: LOOK_KINDS[k],
              }))}
              onChange={(kind) => {
                const unset = kind === 'stage' && look.layers.props.notes === undefined;
                change({ ...(unset ? withProps(look, { notes: true }) : look), kind });
              }}
            />
          </div>
          <span className="muted small" style={{ marginTop: -4 }}>
            {KIND_HINTS[look.kind]} {usedBy(look) ? `Used by ${usedBy(look)}.` : 'No screen uses it.'}
          </span>
          {!stage && (
            <div className="prop-section col" style={SECTION}>
              <h4>Shown on this look</h4>
              <Check
                label="Background"
                value={look.layers.background.visible}
                onChange={(visible) => setLayers({ background: { visible } })}
              />
              {!look.layers.background.visible && (
                <Field group label="Image shown in its place (optional)">
                  <BackgroundPicker
                    title="Choose an image"
                    value={look.holdingMediaId}
                    onChange={(holdingMediaId) => set({ holdingMediaId })}
                  />
                </Field>
              )}
              <Check
                label="Name banners"
                value={look.layers.lowerThird.visible}
                onChange={(visible) => setLayers({ lowerThird: { visible } })}
              />
              <Check
                label="Media"
                value={look.layers.media.visible}
                onChange={(visible) => setLayers({ media: { ...look.layers.media, visible } })}
              />
              {ITEM_MEDIA_ON && !look.layers.media.visible && look.kind !== 'stream' && (
                // 0.16.0 SO-2 (prd/04 "Lower third: per-item option").
                <Check
                  label="Show an item’s video when enabled on the item"
                  value={look.layers.media.itemMedia === true}
                  onChange={(on) => {
                    const { itemMedia: _i, ...rest } = look.layers.media;
                    setLayers({ media: on ? { ...rest, itemMedia: true } : rest });
                  }}
                />
              )}
            </div>
          )}
          <div className="prop-section col" style={SECTION}>
            <h4>Slides</h4>
            <Select
              ariaLabel="Slides"
              value={rule.mode}
              options={[
                { value: 'authored', label: 'The slide as it is' },
                { value: 'lyricOnly', label: 'Words only, in the style below' },
                { value: 'hidden', label: 'Nothing' },
              ]}
              onChange={(mode) => change(withSlideMode(look, mode))}
            />
            {rule.mode === 'lyricOnly' && (
              <>
                <Select
                  label="Slides that are not songs"
                  value={rule.nonSong}
                  options={[
                    { value: 'text', label: 'Show the first text box' },
                    { value: 'none', label: 'Show nothing' },
                  ]}
                  onChange={(nonSong) => setRule({ ...rule, nonSong })}
                />
                <Field group label="Text area">
                  <BoxEditor
                    value={rule.band}
                    rotation={false}
                    onChange={(band) => setRule({ ...rule, band })}
                  />
                </Field>
                <h4>Text style</h4>
                <TextStyleEditor value={rule.style} onChange={(style) => setRule({ ...rule, style })} />
                <Check
                  label="Next slide"
                  value={!!rule.nextSlide}
                  onChange={(on) => change(withNextSlide(look, on))}
                />
                {rule.nextSlide && (
                  <div
                    className="col"
                    style={{ gap: 8, paddingLeft: 12, borderLeft: '1px solid var(--line)', marginTop: 4 }}
                  >
                    <BoxEditor
                      value={rule.nextSlide.band}
                      rotation={false}
                      onChange={(band) => setRule({ ...rule, nextSlide: { ...rule.nextSlide!, band } })}
                    />
                    <TextStyleEditor
                      value={rule.nextSlide.style}
                      onChange={(style) => setRule({ ...rule, nextSlide: { ...rule.nextSlide!, style } })}
                    />
                  </div>
                )}
              </>
            )}
          </div>
          <div className="prop-section col" style={SECTION}>
            <h4>Over the slides</h4>
            <div className="grid2">
              {overSlidesOf(look).map((part) => (
                <Check
                  key={part}
                  label={overSlidesLabel(look, part)}
                  value={showsPart(look, part)}
                  onChange={(on) => change(withPart(look, part, on))}
                />
              ))}
            </div>
            {stage && !!look.layers.props.timerColors?.length && showsPart(look, 'elapsed') && (
              <div className="row" style={{ gap: 8 }} data-timer-colors>
                <span className="muted small grow">
                  The stage timer changes color as this layout did in ProPresenter.
                </span>
                <button
                  type="button"
                  className="sm"
                  onClick={() => change(withProps(look, { timerColors: undefined }))}
                >
                  Use ordo’s colors
                </button>
              </div>
            )}
            {look.layers.props.countdown && !stage && (
              <>
                <Field group label="Countdown style">
                  <SegmentedControl
                    ariaLabel="Countdown style"
                    value={effectiveCountdownPreset(look)}
                    options={COUNTDOWN_PRESETS}
                    onChange={(countdownPreset) => change(withProps(look, { countdownPreset }))}
                  />
                </Field>
                {effectiveCountdownPreset(look) !== 'centerHero' && (
                  <Field group label="Countdown corner">
                    <SegmentedControl
                      ariaLabel="Countdown corner"
                      value={effectiveCountdownCorner(look)}
                      options={COUNTDOWN_CORNERS}
                      onChange={(countdownCorner) => change(withProps(look, { countdownCorner }))}
                    />
                  </Field>
                )}
              </>
            )}
          </div>
          {showsPart(look, 'notes') && <StageNotesOptions look={look} onChange={change} />}
          <div className="prop-section col" style={SECTION}>
            <h4>{stage ? 'Empty screen' : 'Empty screen and transition'}</h4>
            <div className="row wrap" style={{ gap: 10, alignItems: 'center' }}>
              <ColorField value={look.clearColor} onChange={(clearColor) => set({ clearColor })} />
              <SegmentedControl
                ariaLabel="Empty screen"
                value={emptyColorOf(look)}
                options={EMPTY_COLORS}
                onChange={(v) => set({ clearColor: EMPTY_COLORS.find((c) => c.value === v)!.color })}
              />
            </div>
            <span className="muted small">
              What shows while there is nothing on the screen: black, or a color that the switcher or OBS keys
              out.
            </span>
            {keyedOut(look) && (
              <div className="banner">
                The color of the words or their outline is close to the key color, so it is keyed out with it.
                Choose another text color.
              </div>
            )}
            {!stage && (
              <Field group label="Transition">
                <TransitionEditor value={look.transition} onChange={(t) => t && set({ transition: t })} />
              </Field>
            )}
          </div>
        </div>
        <div className="col" style={{ position: 'sticky', top: 0 }}>
          <h4>Preview</h4>
          <LookPreview look={look} />
        </div>
      </div>
      <SaveBar of="looks" {...bar} />
    </div>
  );
}
