import { demoWithoutHub } from '@ordo/client';
import { Icon, type IconName } from '../../components/Icons.tsx';
import { PageHost } from '../../components/PageHost.tsx';
import { useRestricted } from '../../hooks.ts';
import { compactRedirect } from '../../lib/route.ts';
import { PAGES } from '../../pages.ts';
import { useIsThemeDirty, useUnsaved } from '../../state/unsaved.ts';
import { PresentationsTab } from './PresentationsTab.tsx';

const TABS: readonly [
  'presentations' | 'media' | 'themes' | 'fonts' | 'import' | 'trash',
  string,
  IconName,
][] = [
  ['presentations', 'Presentations', 'slides'],
  ['media', 'Media', 'video'],
  ['themes', 'Themes', 'theme'],
  ['fonts', 'Fonts', 'font'],
  ['import', 'Import', 'import'],
  ['trash', 'Trash', 'trash'],
];

export function LibraryView({
  tab,
}: {
  tab: 'presentations' | 'media' | 'themes' | 'fonts' | 'import' | 'trash';
}) {
  const anyPresDirty = useUnsaved((s) => Object.values(s.items).some((it) => it.kind === 'presentation'));
  const anyThemeDirty = useIsThemeDirty();
  const restricted = useRestricted();
  return (
    <div style={{ display: 'grid', gridTemplateRows: 'auto 1fr', height: '100%' }}>
      <div className="lib-subbar">
        {TABS.filter(
          ([k]) =>
            (k !== 'trash' || !demoWithoutHub()) &&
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
        {tab === 'themes' && <PageHost name="themes" chunk={PAGES.themes} props={{}} />}
        {tab === 'fonts' && <PageHost name="fonts" chunk={PAGES.fonts} props={{}} />}
        {tab === 'trash' && <PageHost name="trash" chunk={PAGES.trash} props={{}} />}
        {tab === 'import' && <PageHost name="import" chunk={PAGES.import} props={{}} />}
      </div>
    </div>
  );
}
