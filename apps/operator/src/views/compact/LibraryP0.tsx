import { fileUrl } from '@ordo/client';
import { firstText, type Presentation } from '@ordo/domain';
import { lazy, memo, Suspense, useMemo, useState } from 'react';
import { useLiveIds, useMediaLookup } from '../../hooks.ts';
import { type MessageKey, t } from '../../i18n/index.ts';
import { accessTo } from '../../lib/access.ts';
import { foundLine } from '../../lib/search.ts';
import { useSearch } from '../../services/search.ts';
import { tileHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { looksOnly, useSession } from '../../state/session.ts';
import { useWaiting } from './waiting.ts';

const NewSongSheet = lazy(() =>
  import('../plans/MobileCreateSheets.tsx').then((m) => ({ default: m.NewSongSheet })),
);

/** Rows drawn at once; a search narrows the rest. */
const MAX_ROWS = 300;
/** Rows that may show the line they were found by. */
const MAX_FOUND = 60;

type KindFilter = 'all' | 'song' | 'slides';

/** The words a search found in a presentation, with their section. */
function Found({ p, q }: { p: Presentation; q: string }) {
  const found = useMemo(() => (q ? foundLine(p, q) : undefined), [p, q]);
  if (!found) return null;
  return (
    <span className="compact-row-found" data-found-line>
      {found.section && <span>{found.section}: </span>}
      <bdi>{found.line}</bdi>
    </span>
  );
}

/** "Song · John Newton": the kind in words, the author, and whose deck it is. */
function rowMeta(p: Presentation, owner: string | undefined): string {
  const kind = t(`kind.${p.kind}` as MessageKey);
  return [kind, p.meta.author, owner && t('library.owner', { name: owner })].filter(Boolean).join(' · ');
}

/** Lightweight 16:9 preview thumbnail (never spawns thumb.worker on first load). */
const LibThumb = memo(function LibThumb({ p }: { p: Presentation }) {
  const media = useMediaLookup();
  const slide = p.sections.flatMap((s) => s.slides)[0];
  const bg = slide?.backgroundMediaId ?? p.backgroundMediaId;
  const still = bg ? tileHash(media(bg)) : undefined;
  const label = (slide ? firstText(slide) : undefined)?.split('\n')[0]?.trim() || p.title;
  return (
    <span
      className={`compact-tile compact-plan-tile band-${p.kind === 'song' ? 'song' : 'deck'}`}
      aria-hidden="true"
      style={still ? { backgroundImage: `url("${fileUrl(still)}")` } : undefined}
    >
      {!still && <span className="compact-plan-tile-fallback">{label}</span>}
    </span>
  );
});

/**
 * The Library tab on a phone: visual 16:9 slide thumbnails, kind filter chips (All / Songs / Decks),
 * lyric search, and "+ New song" quick-paste creation.
 */
export function LibraryP0() {
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [creating, setCreating] = useState(false);
  const presentations = useLibrary((s) => s.data.presentations);
  const access = useLibrary((s) => s.data.access);
  const loaded = useLibrary((s) => s.loaded);
  const reads = useSession(looksOnly);
  const connected = useLive((s) => s.hubConnected);
  const hits = useSearch(q, { kind: 'presentation' });
  const locked = useLiveIds();
  const waiting = useWaiting();
  const byId = useMemo(() => new Map(presentations.map((p) => [p.id, p])), [presentations]);
  const list = useMemo(
    () =>
      hits
        .map((h) => byId.get(h.id))
        .filter((p): p is Presentation => !!p && !p.archived)
        .filter((p) => (kind === 'all' ? true : kind === 'song' ? p.kind === 'song' : p.kind !== 'song')),
    [hits, byId, kind],
  );
  const empty = !presentations.some((p) => !p.archived);
  const query = q.trim();
  const canCreate = !reads && connected;

  return (
    <div className="compact-body" data-compact-library>
      {loaded && (
        <>
          <div className="compact-toolbar">
            {!empty && (
              <input
                type="search"
                enterKeyHint="search"
                autoComplete="off"
                placeholder={t('library.search')}
                aria-label={t('library.searchLabel')}
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
            )}
            {canCreate && (
              <button type="button" className="primary" data-new-song onClick={() => setCreating(true)}>
                + {t('library.newSong')}
              </button>
            )}
          </div>
          {!empty && (
            <div className="compact-chips" role="group" aria-label="Filter library" data-library-filters>
              {(
                [
                  ['all', 'library.all'],
                  ['song', 'library.songs'],
                  ['slides', 'library.decks'],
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
      ) : empty ? (
        <p className="compact-empty">{t('library.empty')}</p>
      ) : !list.length && query ? (
        <p className="compact-empty">{t('library.noMatch', { q: query.slice(0, 100) })}</p>
      ) : (
        <ul className="compact-list">
          {list.slice(0, MAX_ROWS).map((p, i) => (
            <li key={p.id}>
              <a className="compact-row" href={`#/view/${encodeURIComponent(p.id)}`}>
                <LibThumb p={p} />
                <span className="compact-row-text">
                  <span className="compact-row-title" dir="auto">
                    {p.title}
                  </span>
                  <span className="compact-row-meta" dir="auto">
                    {locked.has(p.id) && (
                      <span className="compact-live" style={{ marginInlineEnd: 8 }}>
                        <span className="dot red sm" aria-hidden="true" /> {t('library.live')}
                      </span>
                    )}
                    {rowMeta(p, accessTo({ access }, 'presentations', p.id).owner?.name)}
                  </span>
                  {waiting(p.id) && <span className="compact-row-meta">{t('library.waits')}</span>}
                  <Found p={p} q={i < MAX_FOUND ? query : ''} />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {list.length > MAX_ROWS && (
        <p className="compact-note">{t('library.more', { n: list.length - MAX_ROWS })}</p>
      )}
      <Suspense>{creating && <NewSongSheet onClose={() => setCreating(false)} />}</Suspense>
    </div>
  );
}
