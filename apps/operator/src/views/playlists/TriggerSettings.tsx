import {
  type HeaderItem,
  type Playlist,
  type PlaylistItem,
  servicePartsOf,
  TRIGGER_ACTIONS_MAX,
  type TriggerAction,
  type TriggerItem,
} from '@ordo/domain';
import { NumberField, PropertyRow, Select, TextField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { PartFields, useTriggerNames } from '../../components/PartFields.tsx';
import { itemCan, kindWords, partOf, type TriggerNames, withSection } from '../../lib/triggers.ts';
import { useLibrary } from '../../state/library.ts';
import { FIVE_MINUTES } from '../countdown/when.tsx';

/** The section of a heading, and what is different for it in this playlist (design/47 §3). */
export function SectionFields(props: {
  item: HeaderItem;
  playlist: Pick<Playlist, 'items' | 'serviceTime'>;
  disabled: boolean;
  onChange: (it: HeaderItem) => void;
}) {
  const { item: it, playlist, disabled } = props;
  const stored = useLibrary((s) => s.data.settings.serviceParts);
  const parts = servicePartsOf(stored);
  const of = partOf(
    playlist,
    playlist.items.findIndex((x) => x.id === it.id),
    stored,
  );
  const says = of && kindWords(of.part.kind);
  return (
    <>
      <PropertyRow label="Section">
        <Select
          ariaLabel="Section"
          value={it.part?.typeId ?? ''}
          disabled={disabled}
          missing="Deleted section"
          options={[
            { value: '', label: 'None, only a heading' },
            ...parts.map((p) => ({ value: p.id, label: p.name })),
          ]}
          onChange={(id) =>
            props.onChange(
              withSection(
                it,
                parts.find((p) => p.id === id),
                parts,
              ),
            )
          }
        />
      </PropertyRow>
      {it.part && of && (
        <>
          <PartFields
            kind={of.part.kind}
            value={it.part}
            church={of.part}
            disabled={disabled}
            onChange={(patch) => {
              const part: Record<string, unknown> = { ...it.part!, ...patch };
              for (const k of Object.keys(part)) if (part[k] === undefined) delete part[k];
              props.onChange({ ...it, part: part as HeaderItem['part'] });
            }}
          />
          <span className="muted small" data-section-says>
            It happens once, with the first slide under this heading. {says}
          </span>
          {of.part.kind === 'before' && !playlist.serviceTime && (
            <span className="muted small">
              There is no countdown without a service time for this playlist.
            </span>
          )}
        </>
      )}
    </>
  );
}

type Kind = { key: string; label: string; make: (of: TriggerNames) => TriggerAction | undefined };

/** Everything a trigger can do, in the order they are offered. */
const KINDS: readonly Kind[] = [
  {
    key: 'lights',
    label: 'Lights',
    make: (of) => (of.presets[0] ? { do: 'lights', presetId: of.presets[0].id } : undefined),
  },
  {
    key: 'stageLook',
    label: 'Stage layout',
    make: (of) => {
      const look = of.looks.find((l) => l.kind === 'stage');
      return look && { do: 'stageLook', lookId: look.id };
    },
  },
  {
    key: 'stageTimer',
    label: 'Stage timer',
    make: () => ({ do: 'stageTimer', lengthMs: 20 * 60_000, warn: true }),
  },
  {
    key: 'music',
    label: 'Play music',
    make: (of) => (of.music[0] ? { do: 'music', play: of.music[0].id } : undefined),
  },
  { key: 'fade', label: 'Fade out the music', make: () => ({ do: 'music' }) },
  {
    key: 'countdown',
    label: 'Countdown on the screens',
    make: () => ({ do: 'countdown', timer: { kind: 'countdownFor', lengthMs: FIVE_MINUTES.lengthMs! } }),
  },
  { key: 'background', label: 'Clear the background', make: () => ({ do: 'clear', what: 'background' }) },
  { key: 'words', label: 'Clear the words', make: () => ({ do: 'clear', what: 'words' }) },
  { key: 'messages', label: 'Dismiss the stage messages', make: () => ({ do: 'clear', what: 'messages' }) },
  { key: 'all', label: 'Clear everything', make: () => ({ do: 'clear', what: 'all' }) },
  { key: 'logo', label: 'Show the logo', make: () => ({ do: 'screen', what: 'logo' }) },
  { key: 'black', label: 'Go to black', make: () => ({ do: 'screen', what: 'black' }) },
];
const keyOf = (a: TriggerAction): string =>
  a.do === 'clear' || a.do === 'screen' ? a.what : a.do === 'music' && !a.play ? 'fade' : a.do;

/** The list of what a trigger does. `ofItem`: only what an item can do as it begins. */
function ActionList<A extends TriggerAction>(props: {
  value: readonly A[];
  ofItem?: boolean;
  disabled: boolean;
  onChange: (actions: A[]) => void;
}) {
  const { value, disabled } = props;
  const of = useTriggerNames();
  const set = (i: number, a: TriggerAction) => props.onChange(value.map((x, k) => (k === i ? (a as A) : x)));
  const had = new Set(value.map(keyOf));
  // Two lights can be wanted; of the rest a second one would only take the place of the first.
  const offered = KINDS.filter(({ key, make }) => {
    const a = make(of);
    return a && (!props.ofItem || itemCan(a)) && (key === 'lights' || !had.has(key));
  });
  const pick = (list: readonly { id: string; name: string }[]) =>
    list.map((x) => ({ value: x.id, label: x.name }));
  return (
    <>
      {value.map((a, i) => {
        const kind = KINDS.find((k) => k.key === keyOf(a))!;
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: they have no ids, and two can be the same
          <PropertyRow key={`${kind.key} ${i}`} label={kind.label}>
            {a.do === 'lights' && (
              <Select
                ariaLabel="Lights"
                value={a.presetId}
                disabled={disabled}
                missing="Deleted preset"
                options={pick(of.presets)}
                onChange={(presetId) => set(i, { ...a, presetId })}
              />
            )}
            {a.do === 'stageLook' && (
              <Select
                ariaLabel="Stage layout"
                value={a.lookId}
                disabled={disabled}
                missing="Deleted layout"
                options={pick(of.looks.filter((l) => l.kind === 'stage'))}
                onChange={(lookId) => set(i, { ...a, lookId })}
              />
            )}
            {a.do === 'music' && a.play && (
              <Select
                ariaLabel="Music"
                value={a.play}
                disabled={disabled}
                missing="Deleted music playlist"
                options={pick(of.music)}
                onChange={(play) => set(i, { ...a, play })}
              />
            )}
            {(a.do === 'stageTimer' || (a.do === 'countdown' && a.timer.kind === 'countdownFor')) && (
              <NumberField
                ariaLabel="Minutes"
                value={
                  (a.do === 'stageTimer' ? a.lengthMs : (a.timer as { lengthMs: number }).lengthMs) / 60_000
                }
                min={1}
                max={600}
                suffix="min"
                stepper
                width={72}
                disabled={disabled}
                onChange={(min) => {
                  const lengthMs = Math.round(min * 60_000);
                  set(
                    i,
                    a.do === 'stageTimer'
                      ? { ...a, lengthMs }
                      : { do: 'countdown', timer: { ...a.timer, kind: 'countdownFor', lengthMs } },
                  );
                }}
              />
            )}
            {!disabled && (
              <button
                type="button"
                className="small ghost icon-btn"
                aria-label={`Remove: ${kind.label}`}
                title="Remove"
                onClick={() => props.onChange(value.filter((_, k) => k !== i))}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </PropertyRow>
        );
      })}
      {!disabled && value.length < TRIGGER_ACTIONS_MAX && (
        <PropertyRow label={value.length ? 'And' : 'What it does'}>
          <Select
            ariaLabel="Add an action"
            value=""
            options={[
              { value: '', label: 'Choose…' },
              ...offered.map((k) => ({ value: k.key, label: k.label })),
            ]}
            onChange={(key) => {
              const a = KINDS.find((k) => k.key === key)?.make(of);
              if (a) props.onChange([...value, a as A]);
            }}
          />
        </PropertyRow>
      )}
    </>
  );
}

/** A custom trigger: the way out for what no section does (design/47 §3). */
export function TriggerSettings(props: {
  item: TriggerItem;
  disabled: boolean;
  onChange: (it: PlaylistItem) => void;
  /** Its actions to the item after it; absent: there is none, or it cannot do them. */
  onOntoItem?: () => void;
}) {
  const { item: it, disabled } = props;
  return (
    <div className="prop-section" data-trigger-settings>
      <div className="prop-section-title">Custom trigger</div>
      <PropertyRow label="Name">
        <TextField
          value={it.title}
          disabled={disabled}
          commitOnBlur
          placeholder="Custom trigger"
          onChange={(title) => props.onChange({ ...it, title: title.slice(0, 200) })}
        />
      </PropertyRow>
      <ActionList
        value={it.actions}
        disabled={disabled}
        onChange={(actions) => props.onChange({ ...it, actions })}
      />
      <span className="muted small">
        Next stops here and does this. What is on the screens stays, unless something here clears it.
      </span>
      {!disabled && props.onOntoItem && it.actions.length > 0 && (
        <div>
          <button type="button" className="small" onClick={props.onOntoItem}>
            Do it as the next item starts
          </button>
        </div>
      )}
    </div>
  );
}

/** What an item does as it begins. Only shown where there is something: a row's `onOntoItem` puts it there. */
export function ItemTriggerFields(props: {
  item: PlaylistItem;
  disabled: boolean;
  onChange: (it: PlaylistItem) => void;
  onOntoRow?: () => void;
}) {
  const { item: it } = props;
  if (it.kind === 'header' || it.kind === 'trigger' || !it.trigger?.length) return null;
  return (
    <div className="prop-section" data-item-trigger>
      <div className="prop-section-title">As it starts</div>
      <ActionList
        ofItem
        value={it.trigger}
        disabled={props.disabled}
        onChange={(trigger) => {
          const { trigger: _t, ...rest } = it;
          props.onChange((trigger.length ? { ...rest, trigger } : rest) as PlaylistItem);
        }}
      />
      {!props.disabled && props.onOntoRow && (
        <div>
          <button type="button" className="small" onClick={props.onOntoRow}>
            Make it a row of its own
          </button>
        </div>
      )}
    </div>
  );
}
