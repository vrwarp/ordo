import type { KeyMap, Media, Playlist, Presentation, SurfaceSettings } from '@ordo/domain';
import { playlistsUsing, presentationsUsing, usersText } from './mediaUse.ts';

/** What uses a lighting preset, for the question before it is deleted: '' when nothing does. */
export function presetUsersText(
  preset: { id: string; name: string },
  lib: { presentations: readonly Presentation[]; playlists: readonly Playlist[]; media: readonly Media[] },
  keymap: KeyMap,
  surfaces: SurfaceSettings,
): string {
  const quoted = JSON.stringify(preset.id);
  // Key maps name a preset by its id or, older ones, by its name.
  const names = [preset.id.toLowerCase(), preset.name.toLowerCase()];
  const actions = [
    ...Object.values(keymap),
    ...surfaces.midi.map((m) => m.action),
    ...surfaces.streamDeckPages.flatMap((p) => Object.values(p.keys).map((k) => k.action)),
  ].filter((a) => a?.id === 'midiPreset' && names.includes(String(a.arg ?? '').toLowerCase()));
  const parts: [string, string[]][] = [
    ['presentation', presentationsUsing(preset.id, lib.presentations).map((p) => p.title)],
    ['playlist', playlistsUsing(preset.id, lib.playlists).map((p) => p.name)],
    [
      'background',
      lib.media.filter((m) => JSON.stringify(m.midi ?? null).includes(quoted)).map((m) => m.name),
    ],
  ];
  const texts = parts.filter(([, users]) => users.length).map(([kind, users]) => usersText(kind, users));
  if (actions.length)
    texts.push(actions.length === 1 ? 'a key or MIDI mapping' : `${actions.length} keys and MIDI mappings`);
  return texts.join(' and ');
}
