import { fileUrl } from '@ordo/client';
import type { Media } from '@ordo/domain';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { type MessageKey, t } from '../../i18n/index.ts';
import { isShared } from '../../lib/access.ts';
import { isPresentationPicture } from '../../lib/mediaUse.ts';
import { useVenueLive } from '../../lib/venueLive.ts';
import { tileHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { looksOnly, useSession } from '../../state/session.ts';
import { MediaPreview } from '../library/mediaShared.tsx';
import { mediaStateKey } from './mediaState.ts';

const MobileMediaUploadButton = lazy(() =>
  import('../plans/MobileCreateSheets.tsx').then((m) => ({ default: m.MobileMediaUploadButton })),
);

type MediaFilter = 'all' | 'image' | 'video' | 'audio';

/**
 * The Media tab on a phone: visual 3-column thumbnail grid, search, type filter chips
 * (All / Photos / Video / Audio), and chunked Camera Roll / Files upload.
 */
export function MediaP0() {
  const media = useLibrary((s) => s.data.media);
  const access = useLibrary((s) => s.data.access);
  const loaded = useLibrary((s) => s.loaded);
  const phonesOn = useLibrary((s) => s.data.settings.phones?.enabled === true);
  const live = useVenueLive((s) => s.live !== undefined);
  const reads = useSession(looksOnly);
  const connected = useLive((s) => s.hubConnected);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<MediaFilter>('all');
  const [previewing, setPreviewing] = useState<Media>();

  const all = useMemo(
    () =>
      media
        .filter((m) => !isPresentationPicture(m) && isShared({ access }, m.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [media, access],
  );
  const query = q.trim().toLowerCase();
  const list = useMemo(
    () =>
      all.filter((m) => {
        if (kind !== 'all' && m.kind !== kind) return false;
        if (query && !m.name.toLowerCase().includes(query)) return false;
        return true;
      }),
    [all, kind, query],
  );
  const canUpload = !reads && connected;

  return (
    <div className="compact-body" data-compact-media>
      {loaded && (
        <>
          <div className="compact-toolbar">
            <input
              type="search"
              enterKeyHint="search"
              autoComplete="off"
              placeholder={t('media.search')}
              aria-label={t('media.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            {canUpload && (
              <Suspense>
                <MobileMediaUploadButton label={t('media.upload')} />
              </Suspense>
            )}
          </div>
          {all.length > 0 && (
            <div className="compact-chips" role="group" aria-label="Filter media" data-media-filters>
              {(
                [
                  ['all', 'media.all'],
                  ['image', 'media.photos'],
                  ['video', 'media.videos'],
                  ['audio', 'media.audio'],
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}>
                  {t(label)}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {!loaded ? (
        <p className="compact-empty" data-not-loaded>
          {t('library.notLoaded')}
        </p>
      ) : !list.length ? (
        <p className="compact-empty">{t('media.empty')}</p>
      ) : (
        <ul className="compact-media-grid" data-media-grid>
          {list.map((m) => {
            const still = tileHash(m);
            const stateLabel = t(mediaStateKey(m, { live, phonesOn }));
            const kindLabel = t(`media.kind.${m.kind}` as MessageKey);
            return (
              <li key={m.id}>
                <button
                  type="button"
                  className="compact-media-tile"
                  data-media-row
                  aria-label={`${m.name}, ${kindLabel}, ${stateLabel}`}
                  style={still ? { backgroundImage: `url(${fileUrl(still)})` } : undefined}
                  onClick={() => setPreviewing(m)}
                >
                  <span className="compact-media-tile-badge">
                    {kindLabel} · {stateLabel}
                  </span>
                  {!still && (
                    <span className="compact-media-tile-icon" aria-hidden="true">
                      <Icon
                        name={m.kind === 'audio' ? 'music' : m.kind === 'image' ? 'image' : 'play'}
                        size={22}
                      />
                    </span>
                  )}
                  <span className="compact-media-tile-name" dir="auto">
                    {m.name}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {previewing && <MediaPreview m={previewing} onClose={() => setPreviewing(undefined)} />}
    </div>
  );
}
