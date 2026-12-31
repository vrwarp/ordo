import {
  type HeaderPart,
  type PartField,
  SERVICE_PART_KINDS,
  type ServicePart,
  type ServicePartKind,
} from '@ordo/domain';
import type { TriggerNames } from '../lib/triggers.ts';
import { useLibrary } from '../state/library.ts';
import { NumberField, PropertyRow, Select } from './fields.tsx';

/** What sections and triggers can name, from the settings. */
export function useTriggerNames(): TriggerNames {
  const { surfaces, looks, music } = useLibrary((s) => s.data.settings);
  return { presets: surfaces.midiPresets ?? NONE, looks, music: music ?? NONE };
}
const NONE: readonly never[] = [];

const LABELS: Record<PartField, string> = {
  presetId: 'Lights',
  stageLookId: 'Stage layout',
  musicId: 'Music',
  minutes: 'Stage timer',
};
const LEAVE: Record<PartField, string> = {
  presetId: 'No change',
  stageLookId: 'No change',
  musicId: 'No music',
  minutes: 'No timer',
};
const GONE: Record<PartField, string> = {
  presetId: 'Deleted preset',
  stageLookId: 'Deleted layout',
  musicId: 'Deleted music playlist',
  minutes: '',
};

/** What a timer starts at when it is turned on. */
const FIRST_MINUTES = 20;
const OWN = '=';
const NOT_HERE = '-';

/**
 * What a section is set to: the church's (Settings > Sections, the import), or with `church` what is different for it in
 * one playlist. The kind says which fields there are.
 */
export function PartFields(props: {
  kind: ServicePartKind;
  value: Partial<HeaderPart>;
  /** The church's own, for a heading: what is not set here is as it says. */
  church?: ServicePart;
  disabled: boolean;
  onChange: (patch: Partial<Record<PartField, string | number | null | undefined>>) => void;
}) {
  const { kind, value, church, disabled } = props;
  const of = useTriggerNames();
  const lists: Record<Exclude<PartField, 'minutes'>, readonly { id: string; name: string }[]> = {
    presetId: of.presets,
    stageLookId: of.looks.filter((l) => l.kind === 'stage'),
    musicId: of.music,
  };
  const inherited = (f: PartField): string => {
    const v = church?.[f];
    if (v === undefined) return LEAVE[f];
    if (f === 'minutes') return `${v} min`;
    return lists[f].find((x) => x.id === v)?.name ?? GONE[f];
  };
  /** `''`: the church's, or for the church nothing. */
  const first = (f: PartField) => ({
    value: '',
    label: church ? `As in Settings (${inherited(f)})` : LEAVE[f],
  });
  const notHere = (f: PartField) =>
    church && church[f] !== undefined ? [{ value: NOT_HERE, label: LEAVE[f] }] : [];
  return SERVICE_PART_KINDS[kind].fields.map((f) => {
    const v = value[f];
    if (f === 'minutes')
      return (
        <PropertyRow key={f} label={LABELS[f]} hint="Only the stage screens show it.">
          <Select
            ariaLabel={LABELS[f]}
            value={v === null ? NOT_HERE : v === undefined ? '' : OWN}
            disabled={disabled}
            options={[
              first(f),
              ...notHere(f),
              { value: OWN, label: church ? 'Its own time' : 'Counts down' },
            ]}
            onChange={(to) =>
              props.onChange({
                minutes: to === OWN ? (church?.minutes ?? FIRST_MINUTES) : to === NOT_HERE ? null : undefined,
              })
            }
          />
          {typeof v === 'number' && (
            <NumberField
              ariaLabel="Minutes"
              value={v}
              min={1}
              max={600}
              suffix="min"
              stepper
              width={72}
              disabled={disabled}
              onChange={(n) => props.onChange({ minutes: Math.round(n) })}
            />
          )}
        </PropertyRow>
      );
    const list = lists[f];
    return (
      <PropertyRow key={f} label={LABELS[f]}>
        <Select
          ariaLabel={LABELS[f]}
          value={v === null ? NOT_HERE : ((v as string | undefined) ?? '')}
          disabled={disabled}
          missing={GONE[f]}
          options={[first(f), ...notHere(f), ...list.map((x) => ({ value: x.id, label: x.name }))]}
          onChange={(to) => props.onChange({ [f]: to === NOT_HERE ? null : to || undefined })}
        />
        {!list.length && v === undefined && <NothingYet of={f} />}
      </PropertyRow>
    );
  });
}

function NothingYet({ of }: { of: PartField }) {
  const where =
    of === 'musicId' ? 'Library → Music' : of === 'presetId' ? 'Settings → MIDI' : 'Settings → Looks';
  return <span className="muted small">There are none yet. Make them in {where}.</span>;
}
