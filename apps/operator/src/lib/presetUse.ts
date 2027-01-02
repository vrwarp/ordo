import type { KeyMap, Plan, ServicePart, SurfaceSettings } from '@ordo/domain';
import { plansUsing, usersText } from './mediaUse.ts';

/** What uses a lighting preset, for the question before it is deleted: '' when nothing does. */
export function presetUsersText(
  preset: { id: string; name: string },
  lib: { plans: readonly Plan[]; settings: { serviceParts?: readonly ServicePart[] } },
  keymap: KeyMap,
  surfaces: SurfaceSettings,
): string {
  // Key maps name a preset by its id or, older ones, by its name.
  const names = [preset.id.toLowerCase(), preset.name.toLowerCase()];
  const actions = [
    ...Object.values(keymap),
    ...surfaces.midi.map((m) => m.action),
    ...surfaces.streamDeckPages.flatMap((p) => Object.values(p.keys).map((k) => k.action)),
  ].filter((a) => a?.id === 'midiPreset' && names.includes(String(a.arg ?? '').toLowerCase()));
  const parts: [string, string[]][] = [
    ['section', (lib.settings.serviceParts ?? []).filter((p) => p.presetId === preset.id).map((p) => p.name)],
    ['plan', plansUsing(preset.id, lib.plans).map((p) => p.name)],
  ];
  const texts = parts.filter(([, users]) => users.length).map(([kind, users]) => usersText(kind, users));
  if (actions.length)
    texts.push(actions.length === 1 ? 'a key or MIDI mapping' : `${actions.length} keys and MIDI mappings`);
  return texts.join(' and ');
}
