import type { AuthMeRes } from '@ordo/protocol';
import { Icon, type IconName } from '../../components/Icons.tsx';
import { PageHost } from '../../components/PageHost.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import type { Profile } from '../../lib/capabilities.ts';
import { EDIT_PROFILE_SETTINGS } from '../../lib/route.ts';
import { useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { dirtySettingsPagesSnapshot, useSettingsDraftStore } from '../../state/settingsDrafts.ts';
import { AudioSettingsPage } from './AudioSettingsPage.tsx';
import { BackupsPage } from './BackupsPage.tsx';
import { DiagnosticsPage } from './DiagnosticsPage.tsx';
import { GeneralPage } from './GeneralPage.tsx';
import { KeymapPage } from './KeymapPage.tsx';
import { LooksPage } from './LooksPage.tsx';
import { MessagesPage } from './MessagesPage.tsx';
import { MidiPage } from './MidiPage.tsx';
import { OutputsPage } from './OutputsPage.tsx';
import { PEOPLE_PAGES } from './peopleChunk.ts';
import { PinsPage } from './PinsPage.tsx';
import { StreamDeckPage } from './StreamDeckPage.tsx';

const PAGES: [string, string, IconName][] = [
  ['outputs', 'Screens', 'monitor'],
  ['looks', 'Looks (Advanced)', 'layers'],
  ['audio', 'Audio', 'audio'],
  ['keys', 'Keyboard', 'keyboard'],
  ['streamdeck', 'Stream Deck', 'streamdeck'],
  ['midi', 'MIDI', 'midi'],
  ['messages', 'Stage messages', 'message'],
  ['general', 'General', 'sliders'],
  ['pins', 'PINs', 'shield'],
  ['people', 'People', 'user'],
  ['teams', 'Teams', 'users'],
  ['booths', 'Booth computers', 'lock'],
  ['access', 'History of access', 'history'],
  ['backups', 'Backups', 'backup'],
  ['diagnostics', 'Diagnostics', 'activity'],
];

/** Pages of a hub with accounts (design/32 §4, §5): they are not there without. */
const ACCOUNT_PAGES: readonly string[] = ['people', 'teams', 'booths', 'access'];
/** With accounts, for admins only; a PIN is never one. */
const ADMIN_PAGES: readonly string[] = ['people', 'teams', 'access', 'backups'];

/** The settings pages this device and this session have, in order. */
export function settingsPages(
  profile: Profile,
  me: Pick<AuthMeRes, 'accounts' | 'person'> | undefined,
): [string, string, IconName][] {
  return PAGES.filter(
    ([k]) =>
      (profile !== 'edit' || EDIT_PROFILE_SETTINGS.includes(k)) &&
      (me?.accounts ? me.person?.admin || !ADMIN_PAGES.includes(k) : !ACCOUNT_PAGES.includes(k)),
  );
}

/** A page of its own chunk: names and addresses are asked for only when an admin opens one. */
function AccountsPage({ page }: { page: keyof typeof PEOPLE_PAGES }) {
  return <PageHost chunk={PEOPLE_PAGES[page]} props={{}} name={page} />;
}

export function SettingsView({ page: asked, profile = 'full' }: { page: string; profile?: Profile }) {
  const entries = useSettingsDraftStore((s) => s.entries);
  const remoteSettings = useLibrary((s) => s.data.settings);
  const dirtyPages = dirtySettingsPagesSnapshot(entries, remoteSettings);
  const me = useSession((s) => s.me);
  const pages = settingsPages(profile, me);
  // Without accounts such an address is no page of the settings, and an unknown one opens the first.
  const page = !me?.accounts && ACCOUNT_PAGES.includes(asked) ? pages[0]![0] : asked;
  const theirs = pages.some(([k]) => k === page);
  if (!theirs && !(me?.accounts && ADMIN_PAGES.includes(page))) return null;
  let body: React.ReactNode = null;
  switch (theirs ? page : '') {
    case '':
      body = <AdminsOnly person={!!me?.person} />;
      break;
    case 'people':
    case 'teams':
    case 'booths':
    case 'access':
      body = <AccountsPage key={page} page={page as keyof typeof PEOPLE_PAGES} />;
      break;
    case 'outputs':
      body = <OutputsPage />;
      break;
    case 'looks':
      body = <LooksPage />;
      break;
    case 'audio':
      body = <AudioSettingsPage />;
      break;
    case 'keys':
      body = <KeymapPage />;
      break;
    case 'streamdeck':
      body = <StreamDeckPage />;
      break;
    case 'midi':
      body = <MidiPage />;
      break;
    case 'messages':
      body = <MessagesPage />;
      break;
    case 'general':
      body = <GeneralPage />;
      break;
    case 'pins':
      body = <PinsPage />;
      break;
    case 'backups':
      body = <BackupsPage />;
      break;
    case 'diagnostics':
      body = <DiagnosticsPage />;
      break;
  }
  return (
    <SplitPane
      storageKey="settings-prefs"
      panels={[
        {
          id: 'settings-nav',
          size: 196,
          min: 160,
          max: 280,
          content: (
            <div className="side col" style={{ gap: 2, borderRight: 0, height: '100%' }}>
              <div className="prop-section-title" style={{ padding: '4px 8px 6px' }}>
                Preferences
              </div>
              {pages.map(([k, label, icon]) => {
                const isDirty = dirtyPages.has(k);
                return (
                  <a key={k} href={`#/settings/${k}`} className={page === k ? 'active' : ''}>
                    <Icon name={icon} size={13} />
                    <span className="grow ellipsis">{label}</span>
                    {isDirty && (
                      <span className="unsaved-dot" title="Unsaved changes" aria-label="Unsaved changes">
                        ●
                      </span>
                    )}
                  </a>
                );
              })}
            </div>
          ),
        },
        {
          id: 'settings-body',
          content: (
            <div className="pl-pane-scroll">
              <div className="settings-body prefs-body">{body}</div>
            </div>
          ),
        },
      ]}
    />
  );
}

function AdminsOnly({ person }: { person: boolean }) {
  return (
    <div className="col" style={{ gap: 8 }} data-admins-only>
      <h2>Only an admin can open this page</h2>
      <span className="muted">
        {person
          ? 'Ask an admin of your church to do it, or to make you one.'
          : 'Booth was opened with a PIN. An admin signs in with their own account, here or in Decks.'}
      </span>
    </div>
  );
}
