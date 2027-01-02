import { isTemplate } from '@ordo/domain';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { folderPath } from '../lib/playlistFolders.ts';
import { confirmDialog } from './Confirm.tsx';
import { commandRegistry } from '../commands/commandRegistry.ts';
import { createPortal } from 'react-dom';
import type { Profile } from '../lib/capabilities.ts';
import { keyOf } from '../lib/keyLabel.ts';
import { itemCountLabel, serviceDateLabel, sortPlaylistsUpcoming } from '../lib/playlists.ts';
import { settingsPages } from '../lib/settingsPages.ts';
import { dispatch } from '../services/controller.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { useSession } from '../state/session.ts';
import { setUi } from '../state/ui.ts';
import { useHistoryLayer } from '../lib/useHistoryLayer.ts';
import { navigate } from '../useRoute.ts';
import { Icon, type IconName } from './Icons.tsx';

type PaletteItem = {
  id: string;
  group: 'Insert' | 'Navigate' | 'Playlists' | 'Library' | 'Settings' | 'Live';
  title: string;
  subtitle?: string;
  icon: IconName;
  badge?: string;
  danger?: boolean;
  keywords?: string;
  /** `query`: what was typed when it was chosen (ed1 EO-8: Text found by "WordArt"). */
  run: (query?: string) => void;
  /** A registered command (the editor's Insert group): why it cannot run now, read at call time, or false. */
  disabled?: () => string | false;
};

/**
 * Global desktop Command Palette (⌘K / Ctrl+K).
 * Searches routes, playlists, songs/presentations, settings pages and the live commands.
 * Safe while ON AIR: choosing a song or playlist opens it without touching the screens; only the Live group
 * (offered during a service) acts on them.
 */
export function CommandPalette({
  role,
  profile,
  onClose,
}: {
  role: 'operate' | 'edit';
  profile: Profile;
  onClose: () => void;
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useHistoryLayer(true, onClose);

  const playlists = useLibrary((s) => s.data.playlists);
  const playlistFolders = useLibrary((s) => s.data.playlistFolders);
  const presentations = useLibrary((s) => s.data.presentations);
  const keymap = useLibrary((s) => s.data.settings.keymap);
  const me = useSession((s) => s.me);
  const isLive = useLive((s) => s.state.mode === 'live');
  const canOperate = role === 'operate' && profile === 'full';
  // Commands the open page registered (the editor's Insert group, track I): listed first while it is mounted.
  const registered = useSyncExternalStore(
    commandRegistry.subscribe,
    commandRegistry.list,
    commandRegistry.list,
  );

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const allItems = useMemo<PaletteItem[]>(() => {
    const items: PaletteItem[] = [
      ...registered.map(
        (c): PaletteItem => ({
          id: `cmd-${c.id}`,
          group: c.group,
          title: c.title,
          subtitle: c.subtitle,
          icon: 'plus',
          keywords: c.keywords,
          run: (q?: string) => commandRegistry.run(c.id, q),
          disabled: c.disabled,
        }),
      ),
      {
        id: 'nav-playlists',
        group: 'Navigate',
        title: 'Playlists',
        subtitle: 'Build and plan services',
        icon: 'playlists',
        run: () => navigate({ name: 'playlists' }),
      },
      {
        id: 'nav-library',
        group: 'Navigate',
        title: 'Library: Presentations',
        subtitle: 'Songs, slides, and loops',
        icon: 'library',
        run: () => navigate({ name: 'library', tab: 'presentations' }),
      },
      {
        id: 'nav-media',
        group: 'Navigate',
        title: 'Library: Media',
        subtitle: 'Images, videos, and audio',
        icon: 'video',
        run: () => navigate({ name: 'library', tab: 'media' }),
      },
      ...(role === 'operate'
        ? [
            {
              id: 'nav-music',
              group: 'Navigate',
              title: 'Library: Music',
              subtitle: 'Songs to play before and after the service',
              icon: 'music',
              run: () => navigate({ name: 'library', tab: 'music' }),
            } satisfies PaletteItem,
          ]
        : []),
      {
        id: 'nav-themes',
        group: 'Navigate',
        title: 'Library: Themes',
        subtitle: 'How lyrics look',
        icon: 'theme',
        run: () => navigate({ name: 'library', tab: 'themes' }),
      },
      {
        id: 'nav-fonts',
        group: 'Navigate',
        title: 'Library: Fonts',
        subtitle: 'Typefaces, including Google Fonts',
        icon: 'font',
        run: () => navigate({ name: 'library', tab: 'fonts' }),
      },
      {
        id: 'nav-import',
        group: 'Navigate',
        title: 'Library: Import',
        subtitle: 'ProPresenter, SongSelect, PowerPoint, and PDF',
        icon: 'import',
        run: () => navigate({ name: 'library', tab: 'import' }),
      },
    ];

    if (canOperate) {
      items.push(
        {
          id: 'nav-live',
          group: 'Navigate',
          title: 'Live',
          subtitle: isLive ? 'Back to the service' : 'Run a service',
          icon: 'live',
          badge: isLive ? 'ON AIR' : undefined,
          run: () => navigate({ name: 'live' }),
        },
        {
          id: 'nav-setup',
          group: 'Navigate',
          title: 'Setup',
          subtitle: 'Screens, MIDI, and Stream Deck on this computer',
          icon: 'setup',
          run: () => navigate({ name: 'setup' }),
        },
      );
    }

    for (const pl of sortPlaylistsUpcoming(playlists)) {
      const path = folderPath(playlistFolders, pl.folderId);
      items.push({
        id: `pl-${pl.id}`,
        group: 'Playlists',
        title: pl.name,
        subtitle: `${path ? `${path} · ` : ''}${itemCountLabel(pl.items.length)}${pl.serviceDate ? ` · ${serviceDateLabel(pl.serviceDate)}` : ''}`,
        icon: 'playlists',
        keywords: `${pl.serviceDate ?? ''} ${path}`,
        run: () => navigate({ name: 'playlists', id: pl.id }),
      });
    }

    for (const p of presentations) {
      if (p.archived || isTemplate(p)) continue;
      const slideCount = p.sections.reduce((sum, sec) => sum + sec.slides.length, 0);
      items.push({
        id: `pres-${p.id}`,
        group: 'Library',
        title: p.title,
        subtitle: `${slideCount} ${slideCount === 1 ? 'slide' : 'slides'}`,
        icon: p.kind === 'song' ? 'music' : 'slides',
        keywords: `${p.meta.tags.join(' ')} ${p.meta.ccli ?? ''}`,
        run: () => navigate({ name: 'edit', id: p.id }),
      });
    }

    if (role === 'operate') {
      for (const [page, label, icon] of settingsPages(profile, me)) {
        items.push({
          id: `set-${page}`,
          group: 'Settings',
          title: `Settings: ${label}`,
          icon,
          keywords: `preferences ${page}`,
          run: () => navigate({ name: 'settings', page }),
        });
      }
    }

    // The same actions as the keys and buttons of the live view, so a key's name here does what the key does.
    if (canOperate && isLive) {
      items.push(
        {
          id: 'live-find',
          group: 'Live',
          title: 'Find a song…',
          subtitle: 'On the screens now, and then back to the service',
          icon: 'search',
          keywords: 'show lyrics words',
          run: () => {
            navigate({ name: 'live' });
            setUi({ finding: true });
          },
        },
        {
          id: 'live-bible',
          group: 'Live',
          title: 'Bible passage…',
          subtitle: 'In the place of the slide, and then back to it',
          icon: 'notes',
          badge: keyOf(keymap, 'biblePassage'),
          keywords: 'verse scripture find show',
          run: () => dispatch({ id: 'biblePassage' }),
        },
        {
          id: 'live-clear-slide',
          group: 'Live',
          title: 'Blank slide',
          subtitle: 'Hides the text and keeps the background',
          icon: 'slideLayer',
          badge: keyOf(keymap, 'clearSlide'),
          keywords: 'clear hold show',
          run: () => dispatch({ id: 'clearSlide' }),
        },
        {
          id: 'live-clear-lower',
          group: 'Live',
          title: 'Clear banner',
          icon: 'bannerLayer',
          badge: keyOf(keymap, 'clearLowerThird'),
          keywords: 'lower third',
          run: () => dispatch({ id: 'clearLowerThird' }),
        },
        {
          id: 'live-clear-props',
          group: 'Live',
          title: 'Clear props',
          subtitle: 'Hides the logo and countdown',
          icon: 'propsLayer',
          badge: keyOf(keymap, 'clearProps'),
          run: () => dispatch({ id: 'clearProps' }),
        },
        {
          id: 'live-clear-all',
          group: 'Live',
          title: 'Clear all to black…',
          subtitle: 'Every screen goes black',
          icon: 'power',
          badge: keyOf(keymap, 'clearAll'),
          danger: true,
          run: () =>
            void confirmDialog('Clear all to black', 'Turn every screen black now?', 'Clear all', true).then(
              (ok) => {
                if (!ok) return;
                // The dialog was the confirmation the engine's double press asks for.
                if (useLive.getState().clearAllUntil === undefined) dispatch({ id: 'clearAll' });
                dispatch({ id: 'clearAll' });
              },
            ),
        },
      );
    }

    return items;
  }, [registered, playlists, playlistFolders, presentations, keymap, canOperate, role, profile, isLive, me]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Every group shows before anything is typed: a few of the long lists, all of the short ones.
      const shown = new Map<string, number>();
      return allItems.filter((it) => {
        const n = (shown.get(it.group) ?? 0) + 1;
        shown.set(it.group, n);
        return n <= (it.group === 'Playlists' || it.group === 'Library' ? 5 : Number.POSITIVE_INFINITY);
      });
    }
    const terms = q.split(/\s+/);
    return allItems
      .filter((it) => {
        const hay = `${it.title} ${it.subtitle ?? ''} ${it.group} ${it.keywords ?? ''}`.toLowerCase();
        return terms.every((term) => hay.includes(term));
      })
      .slice(0, 32);
  }, [allItems, query]);

  const safeIdx = Math.min(activeIdx, Math.max(0, filtered.length - 1));

  useEffect(() => {
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-palette-index="${safeIdx}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [safeIdx]);

  const execute = (item: PaletteItem | undefined) => {
    if (!item || item.disabled?.()) return;
    onClose();
    item.run(query);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      execute(filtered[safeIdx]);
    }
  };

  let lastGroup: string | undefined;

  const dialog = (
    <div
      className="cmd-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      data-keys="off"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      onKeyDown={onKeyDown}
    >
      <div className="cmd-palette">
        <div className="cmd-input-row">
          <Icon name="search" size={16} className="muted" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-input"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            placeholder="Find a song, playlist, setting, or command…"
          />
          <span className="kbd">Esc</span>
        </div>
        <div ref={listRef} className="cmd-list">
          {filtered.length === 0 ? (
            <div className="cmd-empty muted">Nothing found</div>
          ) : (
            filtered.map((item, idx) => {
              const showGroup = item.group !== lastGroup;
              lastGroup = item.group;
              const isActive = idx === safeIdx;
              const why = item.disabled?.() || undefined;
              return (
                <div key={item.id}>
                  {showGroup && <div className="cmd-group-label">{item.group}</div>}
                  <button
                    type="button"
                    className={`cmd-item${isActive ? ' active' : ''}${item.danger ? ' danger' : ''}`}
                    data-palette-index={idx}
                    data-palette-active={isActive ? 'true' : undefined}
                    aria-disabled={why ? true : undefined}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => execute(item)}
                  >
                    <Icon name={item.icon} size={15} />
                    <span className="col grow" style={{ minWidth: 0, gap: 1, textAlign: 'left' }}>
                      <span className="ellipsis cmd-item-title">{item.title}</span>
                      {(why ?? item.subtitle) && (
                        <span className="ellipsis cmd-item-sub">{why ?? item.subtitle}</span>
                      )}
                    </span>
                    {item.badge && (
                      <span className={`tag${item.danger || item.badge === 'ON AIR' ? ' red' : ''}`}>
                        {item.badge}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialog, document.body) : dialog;
}

export default CommandPalette;
