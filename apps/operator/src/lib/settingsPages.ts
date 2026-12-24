import type { IconName } from '../components/Icons.tsx';

/** The settings pages in the order of the side list: route key, name, icon (the side list and ⌘K read it). */
export const SETTINGS_PAGES: readonly [string, string, IconName][] = [
  ['outputs', 'Screens', 'monitor'],
  ['looks', 'Looks', 'layers'],
  ['audio', 'Audio', 'audio'],
  ['keys', 'Keyboard', 'keyboard'],
  ['streamdeck', 'Stream Deck', 'streamdeck'],
  ['midi', 'MIDI', 'midi'],
  ['messages', 'Stage messages', 'message'],
  ['general', 'General', 'sliders'],
  ['pins', 'PINs and phones', 'shield'],
  ['backups', 'Backups', 'backup'],
  ['diagnostics', 'Diagnostics', 'activity'],
];
