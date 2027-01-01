import { demoWithoutHub } from '@ordo/client';
import { Icon, type IconName } from '../../components/Icons.tsx';
import { PageHost } from '../../components/PageHost.tsx';
import { useRestricted } from '../../hooks.ts';
import { compactRedirect, type Route } from '../../lib/route.ts';
import { PAGES } from '../../pages.ts';
import { roleOf, useSession } from '../../state/session.ts';
import { useIsThemeDirty, useUnsaved } from '../../state/unsaved.ts';
import { PresentationsTab } from './PresentationsTab.tsx';

type Tab = Extract<Route, { name: 'library' }>['tab'];

const TABS: readonly [Tab, string, IconName][] = [
  ['presentations', 'Presentations', 'slides'],
  ['media', 'Media', 'video'],
  ['music', 'Music', 'music'],
  ['themes', 'Themes', 'theme'],
  ['fonts', 'Fonts', 'font'],
  ['import', 'Import', 'import'],
  ['trash', 'Trash', 'trash'],
];

export function LibraryView({ tab }: { tab: Tab }) {
  const anyPresDirty = useUnsaved((s) => Object.values(s.items).some((it) => it.kind === 'presentation'));
  const anyThemeDirty = useIsThemeDirty();
  const restricted = useRestricted();
  const operates = useSession((s) => roleOf(s.me) === 'operate');
  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr)',
        gridTemplateRows: 'auto 1fr',
        height: '100%',
      }}
    >
      <div className="lib-subbar">
        {TABS.filter(
          ([k]) =>
            (k !== 'trash' || !demoWithoutHub()) &&
            (k !== 'music' || operates) &&
            (!restricted || !compactRedirect({ name: 'library', tab: k })),
        ).map(([k, label, icon]) => {
          const isDirty = (k === 'presentations' && anyPresDirty) || (k === 'themes' && anyThemeDirty);
          return (
            <a
              key={k}
              className={`btn small ${tab === k ? 'on' : 'ghost'}`}
              href={k === 'presentations' ? '#/library' : `#/library/${k}`}
            >
              <Icon name={icon} size={13} />
              <span>{label}</span>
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
      <div style={{ minHeight: 0 }}>
        {tab === 'presentations' && <PresentationsTab />}
        {/* Media, Themes, Fonts and Import come from the page registry: never on the compact path (design/28 §2.1);
            Media left the first load in B2 (Q99.a), its shared parts are in mediaShared.tsx. */}
        {tab === 'media' && <PageHost name="media" chunk={PAGES.media} props={{}} />}
        {tab === 'music' && operates && <PageHost name="music" chunk={PAGES.music} props={{}} />}
        {tab === 'themes' && <PageHost name="themes" chunk={PAGES.themes} props={{}} />}
        {tab === 'fonts' && <PageHost name="fonts" chunk={PAGES.fonts} props={{}} />}
        {tab === 'trash' && <PageHost name="trash" chunk={PAGES.trash} props={{}} />}
        {tab === 'import' && <PageHost name="import" chunk={PAGES.import} props={{}} />}
      </div>
    </div>
  );
}
