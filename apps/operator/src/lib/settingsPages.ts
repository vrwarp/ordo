import type { AuthMeRes } from '@ordo/protocol';
import type { IconName } from '../components/Icons.tsx';
import {
  type Capabilities,
  capabilities,
  isSingleScreenBooth,
  type Profile,
  useCapabilities,
} from './capabilities.ts';
import { EDIT_PROFILE_SETTINGS } from './route.ts';

/** The settings pages in the order of the side list: route key, name, icon (the side list and ⌘K read it). */
export const SETTINGS_PAGES: readonly [string, string, IconName][] = [
  ['outputs', 'Screens', 'monitor'],
  ['looks', 'Looks', 'layers'],
  ['audio', 'Audio', 'audio'],
  ['keys', 'Keyboard', 'keyboard'],
  ['streamdeck', 'Stream Deck', 'streamdeck'],
  ['midi', 'MIDI', 'midi'],
  ['sections', 'Sections', 'playlists'],
  ['messages', 'Stage messages', 'message'],
  ['general', 'General', 'sliders'],
  ['decks', 'Decks', 'slides'],
  ['rooms', 'Rooms', 'grid'],
  ['pins', 'PINs and phones', 'shield'],
  ['people', 'People', 'user'],
  ['teams', 'Teams', 'users'],
  ['booths', 'Booth computers', 'lock'],
  ['assistants', 'Assistants', 'link'],
  ['access', 'Access history', 'history'],
  ['backups', 'Backups', 'backup'],
  ['diagnostics', 'Diagnostics', 'activity'],
];

/** Pages of a hub with accounts (design/34 §4, §5): they are not there without. */
export const ACCOUNT_PAGES: readonly string[] = ['people', 'teams', 'booths', 'assistants', 'access'];
/** With accounts, for admins only; a PIN is never one. */
export const ADMIN_PAGES: readonly string[] = ['people', 'teams', 'assistants', 'access', 'backups'];

/** The settings pages this device and this session have, in order. */
export function settingsPages(
  profile: Profile,
  me: Pick<AuthMeRes, 'accounts' | 'person'> | undefined,
  caps: Pick<Capabilities, 'hid' | 'midi' | 'windowManagement'> = capabilities(),
  boothOptIn = useCapabilities.getState().boothOptIn,
): readonly [string, string, IconName][] {
  const trimHardware = isSingleScreenBooth(caps as Capabilities, boothOptIn);
  return SETTINGS_PAGES.filter(
    ([k]) =>
      (profile !== 'edit' || EDIT_PROFILE_SETTINGS.includes(k)) &&
      (!trimHardware || k !== 'streamdeck' || caps.hid) &&
      (!trimHardware || k !== 'midi' || caps.midi) &&
      (me?.accounts ? me.person?.admin || !ADMIN_PAGES.includes(k) : !ACCOUNT_PAGES.includes(k)),
  );
}
