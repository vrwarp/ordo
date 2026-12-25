import { NumberField, Select } from '../../components/fields.tsx';
import type { Action } from '@ordo/surfaces';
import { useLibrary } from '../../state/library.ts';
import {
  argKind,
  NUMBER_LABELS,
  presetOf,
  shownNumber,
  timerOptions,
  timerValue,
  withNumber,
} from './actions.ts';
import { useSettingsDraft } from './useSettingsDraft.tsx';

/**
 * What an action needs to know: the number of a section, slide or item, a saved message, a timer or a lighting
 * preset. Nothing for an action that needs nothing. `caption` puts the field's name over it.
 */
export function ActionArg(props: { action: Action; onChange: (a: Action) => void; caption?: boolean }) {
  const { action, onChange } = props;
  const { draft: surfaces } = useSettingsDraft('surfaces');
  const playlists = useLibrary((s) => s.data.playlists);
  const { id } = action;
  const kind = argKind(id);
  if (!kind) return null;
  const name = (text: string) => (props.caption ? { label: text } : { ariaLabel: text });
  if (kind === 'number') {
    return (
      <NumberField
        {...name(`${NUMBER_LABELS[id]} number`)}
        min={1}
        width={64}
        value={shownNumber(action)}
        onChange={(n) => onChange(withNumber(id, n))}
      />
    );
  }
  if (kind === 'message') {
    return (
      <Select
        {...name('Message')}
        value={String(shownNumber(action))}
        options={surfaces.messagePresets.map((text, i) => ({
          value: String(i + 1),
          label: `${i + 1}. ${text}`,
        }))}
        onChange={(n) => onChange(withNumber(id, Number(n)))}
      />
    );
  }
  if (kind === 'timer') {
    return (
      <Select
        {...name('Timer')}
        value={timerValue(action.arg)}
        options={timerOptions(playlists)}
        onChange={(arg) => onChange(arg ? { id, arg } : { id })}
      />
    );
  }
  return (
    <Select
      {...name('Lighting preset')}
      value={presetOf(surfaces.midiPresets, action.arg)?.id ?? String(action.arg ?? '')}
      options={(surfaces.midiPresets ?? []).map((p) => ({ value: p.id, label: p.name }))}
      onChange={(arg) => onChange({ id, arg })}
    />
  );
}
