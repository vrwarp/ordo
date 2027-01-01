import { apiRoom, api, appEnv, roleUrl } from '@ordo/client';
import { type Look, newId, type Output } from '@ordo/domain';
import { useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { type ContextMenuEntry, openContextMenu } from '../../components/ContextMenu.tsx';
import { Check, Field, PropertyRow, SegmentedControl, Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { displayText, type ScreenInfo, toScreenRef } from '../../lib/screens.ts';
import { useSingleScreenBooth } from '../../lib/capabilities.ts';
import { outputWindows, primaryAudienceOutput, useLaunch } from '../../services/outputs.ts';
import { saveSettings, settings, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { useDisplays } from '../setup/useDisplays.ts';
import { LookPreview } from './LookPreview.tsx';
import {
  EMPTY_COLORS,
  emptyColorOf,
  ensureAudioMaster,
  isStreamLook,
  lastAudience,
  nameList,
  nextSlideOf,
  overSlidesLabel,
  type OverSlides,
  overSlidesOf,
  showsPart,
  withNextSlide,
  withPart,
} from './lookParts.ts';
import { StageLayoutRows } from './StageNotesOptions.tsx';
import { SaveBar, useScreensDraft } from './useSettingsDraft.tsx';

const ONE_MUST_STAY = 'One audience screen must stay on: it plays the sound';
const SIX_SCREENS = 'You can have 6 screens besides stage screens';

const displayKey = (s: Pick<ScreenInfo, 'label' | 'left' | 'top'>) => `${s.label}|${s.left}|${s.top}`;

function linkOf(o: Output, lectern = false): string {
  if (!o.token) return '';
  const url = roleUrl(o.kind === 'stage' ? 'stage' : 'output', {
    domain: appEnv().domain,
    hostIndex: o.hostIndex,
    outputId: o.id,
    token: o.token,
    room: apiRoom(),
  });
  return lectern ? `${url}${url.includes('?') ? '&' : '?'}view=lectern` : url;
}

const copyLink = (url: string, said: string) =>
  void navigator.clipboard?.writeText(url).then(() => toast(said, 'ok'));

export function OutputsPage() {
  const { outputs, looks: looksDraft, bar } = useScreensDraft('outputs');
  const saved = useLibrary((s) => s.data.settings.outputs);
  const open = useLaunch((s) => s.open);
  const displays = useDisplays();
  const [selectedId, setSelectedId] = useState<string>();

  const { draft, setDraft } = outputs;
  const looks = looksDraft.draft;
  const active = draft.find((x) => x.id === selectedId) ?? draft[0];

  const setOutputs = (next: (list: Output[]) => Output[]) => {
    const before = draft.find((o) => o.audioMaster);
    const list = ensureAudioMaster(next(draft));
    const after = list.find((o) => o.audioMaster);
    setDraft(list);
    if (before && after && before.id !== after.id) toast(`The sound now plays from ${after.name}.`, 'info');
  };
  const setOutput = (id: string, patch: Partial<Output>) =>
    setOutputs((list) => list.map((o) => (o.id === id ? { ...o, ...patch } : o)));
  const setLook = (next: Look) =>
    looksDraft.setDraft((list) => list.map((l) => (l.id === next.id ? next : l)));

  const usedChannels = new Set(draft.filter((o) => o.kind !== 'stage').map((o) => o.hostIndex));
  const nextChannel = [1, 2, 3, 4, 5, 6].find((k) => !usedChannels.has(k));

  const addScreen = (role: 'main' | 'stage' | 'stream') => {
    const stage = role === 'stage';
    if (!stage && nextChannel === undefined) return;
    const look =
      looks.find((l) => l.kind === role) ??
      (role === 'stream' ? looks.find(isStreamLook) : undefined) ??
      looks[0];
    if (!look) return;
    const stages = draft.filter((o) => o.kind === 'stage').length;
    const screen: Output = {
      id: newId(),
      name: stage
        ? `Stage${stages ? ` ${stages + 1}` : ''}`
        : `${role === 'stream' ? 'Stream' : 'Audience'} ${nextChannel}`,
      kind: stage ? 'stage' : 'output',
      hostIndex: stage ? 0 : nextChannel!,
      lookId: look.id,
      enabled: true,
      audioMaster: false,
    };
    setOutputs((list) => [...list, screen]);
    setSelectedId(screen.id);
  };

  const remove = async (o: Output) => {
    if (
      saved.some((x) => x.id === o.id) &&
      !(await confirmDialog(
        'Remove screen',
        `Remove ${o.name}? Its link stops working once you save.`,
        'Remove',
        true,
      ))
    )
      return;
    setOutputs((list) => list.filter((x) => x.id !== o.id));
  };

  const playSound = (o: Output) =>
    setOutputs((list) =>
      list.map((x) =>
        x.id === o.id ? { ...x, enabled: true, audioMaster: true } : { ...x, audioMaster: false },
      ),
    );

  const rotate = async (o: Output) => {
    if (
      !(await confirmDialog(
        'Reset link',
        `Make a new link for ${o.name}? The old link stops working and the window is reopened.`,
        'Reset link',
      ))
    )
      return;
    try {
      const next = await api<Output>(`/outputs/${o.id}/token/rotate`, { method: 'POST' });
      await saveSettings(
        'outputs',
        settings().outputs.map((x) => (x.id === o.id ? next : x)),
      ).catch(() => undefined);
      setOutput(o.id, { token: next.token });
      await outputWindows()?.reopen(next);
      toast(`New link for ${o.name}.`, 'ok');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const tileMenu = (o: Output): ContextMenuEntry[] => {
    const last = lastAudience(draft, o.id);
    return [
      {
        label: 'Enabled',
        checked: o.enabled,
        disabled: last,
        onSelect: () => setOutput(o.id, { enabled: !o.enabled }),
      },
      ...(o.kind === 'stage'
        ? []
        : [
            {
              label: 'Plays the sound',
              checked: o.audioMaster,
              disabled: o.audioMaster,
              onSelect: () => playSound(o),
            },
          ]),
      {
        label: 'Copy link',
        disabled: !o.token,
        onSelect: () => copyLink(linkOf(o), 'Screen link copied.'),
      },
      { kind: 'separator' },
      { label: 'Remove…', danger: true, disabled: last, onSelect: () => void remove(o) },
    ];
  };

  const singleScreen = useSingleScreenBooth();
  const primary = primaryAudienceOutput(draft);

  return (
    <div className="col" style={{ gap: 16 }}>
      <h2 style={{ margin: 0 }}>Screens</h2>
      {singleScreen && (
        <div className="banner" data-single-screen-note>
          {primary
            ? `Launch on this device opens only the primary audience screen (${primary.name}). To open a stage screen here as well, use Relaunch under Stage in the top bar, or Setup.`
            : 'This device opens only one audience screen. Turn on an audience screen below.'}
        </div>
      )}

      <div className="display-map">
        {draft.map((o) => {
          const look = looks.find((l) => l.id === o.lookId);
          const isOpen = Boolean(open[o.id] || outputWindows()?.isOpen(o.id));
          const isPrimary = singleScreen && primary?.id === o.id;
          return (
            <button
              key={o.id}
              type="button"
              className={`display-map-screen${active?.id === o.id ? ' sel' : ''}${!o.enabled ? ' disabled' : ''}`}
              aria-pressed={active?.id === o.id}
              onClick={() => setSelectedId(o.id)}
              onContextMenu={(e) => openContextMenu(e, tileMenu(o))}
            >
              <div
                className="row"
                style={{ justifyContent: 'space-between', alignItems: 'center', width: '100%' }}
              >
                <span className="ellipsis" style={{ fontWeight: 600, fontSize: 13.5 }}>
                  {o.name}
                </span>
                <span className="muted" style={{ fontSize: 11 }}>
                  {!o.enabled ? 'Disabled' : isOpen ? 'Open' : isPrimary ? 'Primary' : ''}
                </span>
              </div>
              <div className="col" style={{ gap: 2 }}>
                <span
                  className={`small ellipsis${look ? ' muted' : ''}`}
                  style={look ? undefined : { color: 'var(--amber)' }}
                >
                  {look?.name ?? 'No look'}
                </span>
                {!singleScreen && (
                  <span className="muted ellipsis" style={{ fontSize: 11 }}>
                    {o.screen?.label || 'Automatic display'}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <button
          type="button"
          disabled={nextChannel === undefined}
          title={nextChannel === undefined ? SIX_SCREENS : undefined}
          onClick={() => addScreen('main')}
        >
          <Icon name="plus" size={12} />
          Audience screen
        </button>
        <button type="button" onClick={() => addScreen('stage')}>
          <Icon name="plus" size={12} />
          Stage screen
        </button>
        <button
          type="button"
          disabled={nextChannel === undefined}
          title={nextChannel === undefined ? SIX_SCREENS : undefined}
          onClick={() => addScreen('stream')}
        >
          <Icon name="plus" size={12} />
          Lower-third stream
        </button>
      </div>

      {active && (
        <ScreenOptions
          key={active.id}
          o={active}
          look={looks.find((l) => l.id === active.lookId)}
          looks={looks}
          others={draft.filter((x) => x.id !== active.id && x.lookId === active.lookId)}
          savedScreen={saved.find((x) => x.id === active.id)?.screen}
          displays={displays}
          singleScreen={singleScreen}
          last={lastAudience(draft, active.id)}
          onChange={(patch) => setOutput(active.id, patch)}
          onLook={setLook}
          onSound={() => playSound(active)}
          onRemove={() => void remove(active)}
          onReset={() => void rotate(active)}
        />
      )}

      <SaveBar of="outputs" {...bar} />
    </div>
  );
}

/** The options of the selected screen: its display and look, what it shows, and its link. */
function ScreenOptions(props: {
  o: Output;
  look?: Look;
  looks: Look[];
  /** The other screens with this look: they change with it. */
  others: Output[];
  savedScreen: Output['screen'];
  displays: ReturnType<typeof useDisplays>;
  singleScreen?: boolean;
  /** The only audience screen that is on. */
  last: boolean;
  onChange: (patch: Partial<Output>) => void;
  onLook: (look: Look) => void;
  onSound: () => void;
  onRemove: () => void;
  onReset: () => void;
}) {
  const { o, look, displays, singleScreen, last, onChange, onLook } = props;
  const isStage = o.kind === 'stage';
  const kept = [o.screen, props.savedScreen].filter(
    (s, i, all) =>
      s !== undefined &&
      !displays.list.some((x) => displayKey(x) === displayKey(s)) &&
      all.findIndex((x) => x && displayKey(x) === displayKey(s)) === i,
  ) as ScreenInfo[];
  const choices: ScreenInfo[] = [...kept, ...displays.list];

  return (
    <div
      className="prop-section col"
      style={{ gap: 14, padding: '18px 0 20px', borderTop: '1px solid var(--line)' }}
    >
      <div className="row wrap" style={{ alignItems: 'center' }}>
        <input
          aria-label="Name"
          value={o.name}
          onChange={(e) => onChange({ name: e.target.value })}
          style={{ fontWeight: 600, fontSize: 16 }}
        />
        <span className="tag">
          {isStage ? 'Stage screen' : look && isStreamLook(look) ? 'Lower-third stream' : 'Audience screen'}
        </span>
        <span className="spacer" />
        <Check
          label="Enabled"
          value={o.enabled}
          disabled={last}
          title={last ? ONE_MUST_STAY : undefined}
          onChange={(enabled) => onChange({ enabled })}
        />
        {!isStage && (
          <Check
            label="Plays the sound"
            value={o.audioMaster}
            disabled={o.audioMaster}
            title={
              o.audioMaster
                ? 'One screen plays the sound of the service. To change it, choose this on another screen.'
                : 'Play the sound of the service from this screen'
            }
            onChange={props.onSound}
          />
        )}
        <button
          type="button"
          className="small ghost"
          disabled={last}
          title={last ? ONE_MUST_STAY : undefined}
          onClick={props.onRemove}
        >
          Remove
        </button>
      </div>

      <div className={singleScreen ? 'col' : 'grid2'} style={{ alignItems: 'flex-start' }}>
        {!singleScreen && (
          <Field group label="Display" hint={displays.text}>
            <div className="row" style={{ gap: 6 }}>
              <Select
                ariaLabel="Display"
                style={{ flex: 1, minWidth: 0 }}
                value={o.screen ? displayKey(o.screen) : ''}
                options={[
                  { value: '', label: 'Automatic' },
                  ...choices.map((s) => ({
                    value: displayKey(s),
                    label: displayText(s, choices),
                  })),
                ]}
                onChange={(v) => {
                  const s = choices.find((x) => displayKey(x) === v);
                  onChange({ screen: s && toScreenRef(s) });
                }}
              />
              <button type="button" className="small" onClick={displays.detect}>
                Detect displays
              </button>
            </div>
          </Field>
        )}
        <Field
          group
          label="Look"
          hint={
            props.others.length
              ? `Also used by ${nameList(props.others.map((x) => x.name))}: the options below change there too.`
              : 'Only this screen uses it.'
          }
        >
          <Select
            ariaLabel="Look"
            value={look ? o.lookId : ''}
            options={props.looks.map((l) => ({ value: l.id, label: l.name }))}
            onChange={(lookId) => onChange({ lookId })}
          />
          {(isStage || look?.kind === 'stage') && (
            <Check
              label="Keeps this look when a section has a stage layout"
              value={o.ownLayout === true}
              onChange={(on) => onChange({ ownLayout: on || undefined })}
            />
          )}
        </Field>
      </div>

      {look && <LookOptions stage={isStage || look.kind === 'stage'} look={look} onLook={onLook} />}

      <PropertyRow label="Link">
        <div className="row wrap small" style={{ alignItems: 'center', gap: 8 }}>
          {o.token ? (
            <>
              <button
                type="button"
                className="small"
                onClick={() => copyLink(linkOf(o), 'Screen link copied.')}
              >
                Copy link
              </button>
              {isStage && (
                <>
                  <button
                    type="button"
                    className="small"
                    title="A page for the speaker’s tablet: the notes, with a look at the next slide"
                    onClick={() => copyLink(linkOf(o, true), 'Lectern link copied.')}
                  >
                    Copy lectern link
                  </button>
                  <a
                    className="btn small ghost"
                    href={linkOf(o, true)}
                    target="_blank"
                    rel="noreferrer"
                    title="Open the lectern page in a new tab"
                  >
                    Open lectern
                  </a>
                </>
              )}
              <button type="button" className="small" onClick={props.onReset}>
                Reset link
              </button>
            </>
          ) : (
            <span className="muted">Save to get its link.</span>
          )}
        </div>
      </PropertyRow>
    </div>
  );
}

/** The switches of a screen's look that change from week to week; the rest is on the Looks page. */
function LookOptions(props: { stage: boolean; look: Look; onLook: (look: Look) => void }) {
  const { look, onLook } = props;
  const stream = !props.stage && isStreamLook(look);
  const parts: OverSlides[] = props.stage
    ? overSlidesOf({ ...look, kind: 'stage' })
    : stream
      ? []
      : ['countdown', 'logo'];
  const next = nextSlideOf(look);
  const checks = (
    <div className={props.stage ? 'grid2' : 'row wrap'} style={{ gap: props.stage ? undefined : 16 }}>
      {parts.map((part) => (
        <Check
          key={part}
          label={overSlidesLabel(props.stage ? { ...look, kind: 'stage' } : look, part)}
          value={showsPart(look, part)}
          onChange={(on) => onLook(withPart(look, part, on))}
        />
      ))}
      {props.stage && (
        <Check
          label="Next slide"
          value={next.on}
          disabled={!!next.why}
          title={next.why}
          onChange={(on) => onLook(withNextSlide(look, on))}
        />
      )}
      {stream && (
        <Check
          label="Name banners"
          value={look.layers.lowerThird.visible}
          onChange={(visible) => onLook({ ...look, layers: { ...look.layers, lowerThird: { visible } } })}
        />
      )}
    </div>
  );
  return (
    <>
      <PropertyRow label="Shows" align={props.stage ? 'start' : undefined}>
        {props.stage ? (
          <div className="row wrap" style={{ gap: 20, alignItems: 'flex-start' }}>
            <div className="grow" style={{ minWidth: 260 }}>
              {checks}
            </div>
            <LookPreview look={look} width={320} />
          </div>
        ) : (
          checks
        )}
      </PropertyRow>
      {props.stage && showsPart(look, 'notes') && <StageLayoutRows look={look} onChange={onLook} />}
      {stream && (
        <PropertyRow
          label="Empty screen"
          hint="What shows while there’s no text: black, or a color that the switcher or OBS keys out."
        >
          <SegmentedControl
            ariaLabel="Empty screen"
            value={emptyColorOf(look)}
            options={EMPTY_COLORS}
            onChange={(v) => onLook({ ...look, clearColor: EMPTY_COLORS.find((c) => c.value === v)!.color })}
          />
        </PropertyRow>
      )}
    </>
  );
}
