import { Icon } from '../../components/Icons.tsx';
import { PageHost } from '../../components/PageHost.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { useResetScroll } from '../../hooks.ts';
import type { Profile } from '../../lib/capabilities.ts';
import { ACCOUNT_PAGES, ADMIN_PAGES, settingsPages } from '../../lib/settingsPages.ts';
import { useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { dirtySettingsPagesSnapshot, useSettingsDraftStore } from '../../state/settingsDrafts.ts';
import { AudioSettingsPage } from './AudioSettingsPage.tsx';
import { BackupsPage } from './BackupsPage.tsx';
import { DecksPage } from './DecksPage.tsx';
import { DiagnosticsPage } from './DiagnosticsPage.tsx';
import { GeneralPage } from './GeneralPage.tsx';
import { KeymapPage } from './KeymapPage.tsx';
import { LooksPage } from './LooksPage.tsx';
import { MessagesPage } from './MessagesPage.tsx';
import { MidiPage } from './MidiPage.tsx';
import { OutputsPage } from './OutputsPage.tsx';
import { PEOPLE_PAGES } from './peopleChunk.ts';
import { PinsPage } from './PinsPage.tsx';
import { RoomsPage } from './RoomsPage.tsx';
import { SectionsPage } from './SectionsPage.tsx';
import { StreamDeckPage } from './StreamDeckPage.tsx';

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
  const none = !me?.accounts && ACCOUNT_PAGES.includes(asked);
  const page = none ? pages[0]![0] : asked;
  const bodyScrollRef = useResetScroll<HTMLDivElement>(page);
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
    case 'assistants':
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
    case 'sections':
      body = <SectionsPage />;
      break;
    case 'messages':
      body = <MessagesPage />;
      break;
    case 'general':
      body = <GeneralPage />;
      break;
    case 'decks':
      body = <DecksPage />;
      break;
    case 'rooms':
      body = <RoomsPage />;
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
              {pages.map(([k, label, icon]) => {
                const isDirty = dirtyPages.has(k);
                return (
                  <a key={k} href={`#/settings/${k}`} className={page === k ? 'active' : ''}>
                    <Icon name={icon} size={13} />
                    <span className="grow ellipsis">{label}</span>
                    {isDirty && (
                      <span
                        className="unsaved-dot"
                        role="img"
                        title="Unsaved changes"
                        aria-label="Unsaved changes"
                      />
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
            <div ref={bodyScrollRef} className="pl-pane-scroll">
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
