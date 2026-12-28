import { DEMO } from '@ordo/client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { confirmDialog } from '../components/Confirm.tsx';
import { fmtShortcut } from '../components/ContextMenu.tsx';
import { DemoHost } from '../components/DemoHost.tsx';
import { Icon, type IconName } from '../components/Icons.tsx';
import { useCoarsePointer } from '../components/pointer.ts';
import { usePopupOf } from '../components/popupOf.ts';
import { useRestricted } from '../hooks.ts';
import type { Profile } from '../lib/capabilities.ts';
import { jobsText } from '../lib/jobText.ts';
import type { Route } from '../lib/route.ts';
import { useVenueLive, venueChip } from '../lib/venueLive.ts';
import { isBooth, lockNow } from '../services/lock.ts';
import { useLibrary } from '../state/library.ts';
import { useRooms } from '../state/room.ts';
import { useLive } from '../state/live.ts';
import { useSession } from '../state/session.ts';
import { guardedLogout } from '../state/signOut.ts';
import { focusThemeDraft } from '../state/themeDrafts.ts';
import {
  type UnsavedItem,
  useAnyLibraryDraftDirty,
  useAnySettingsDirty,
  useUnsaved,
  visibleUnsavedItems,
} from '../state/unsaved.ts';
import { navigate } from '../useRoute.ts';
import { NavAccountButton } from './account/AccountButton.tsx';
import { RoomButton } from './rooms/RoomPicker.tsx';
import { OutputLamps } from './OutputLamps.tsx';

/**
 * "Live now: <playlist>, <cue>" on an edit-profile device, so the worship lead knows which playlist is
 * live at the venue: what is changed in it is for next time.
 */
function LiveChip() {
  // A string selector: a fresh object per read would re-render forever.
  const own = useLive((s) => {
    const st = s.state;
    if (st.mode !== 'live' || !st.resolved) return '';
    const cue = st.live !== undefined ? st.cues[st.live] : undefined;
    return `Live now: ${st.resolved.playlist.name}${cue?.label ? `, ${cue.label}` : ''}`;
  });
  // The edit core gets no live state from the hub: the polled summary (lib/venueLive.ts).
  const venue = useVenueLive((s) => venueChip(s).text);
  // d/svc 9b (`LIVE_STALE_MARK_ON`): while the hub is not answering, the last known plan is marked as not current.
  const stale = useVenueLive((s) => venueChip(s).stale ?? '');
  // A church with rooms: what runs in each of them.
  const rooms = useRooms();
  const lives = useLive((s) => s.rooms);
  const each = rooms
    .flatMap((r) => {
      const l = lives.find((x) => x.room === r.id);
      return l ? [`${r.name}${l.name ? ` (${l.name})` : ''}`] : [];
    })
    .join(', ');
  const text = each ? `Live now: ${each}` : own || venue;
  if (!text) return null;
  const marked = !own && stale;
  return (
    <span
      className={`tag red live-chip ellipsis${marked ? ' stale' : ''}`}
      data-live-chip
      aria-live="polite"
      title={marked ? `Not current: ${stale}` : undefined}
    >
      <span className="dot sm red" aria-hidden="true" /> {text}
      {marked ? ` (${stale})` : ''}
    </span>
  );
}

/**
 * Compact "N unsaved" pill in the top Nav with a popover listing every background draft
 * (Open, Save, Discard per item + Save all). Hidden when nothing is unsaved.
 */
function UnsavedNavControl() {
  const rawItems = useUnsaved((s) => s.items);
  const items = visibleUnsavedItems(rawItems);
  const [open, setOpen] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  usePopupOf(popRef, trigger, open, () => setOpen(false));

  useEffect(() => {
    if (items.length === 0 && open) setOpen(false);
  }, [items.length, open]);

  useLayoutEffect(() => {
    if (!open || !trigger.current || !popRef.current) return;
    const place = () => {
      if (!trigger.current || !popRef.current) return;
      const tr = trigger.current.getBoundingClientRect();
      const pr = popRef.current.getBoundingClientRect();
      const left = Math.max(8, Math.min(tr.right - pr.width, window.innerWidth - pr.width - 8));
      const top = Math.max(8, Math.min(tr.bottom + 6, window.innerHeight - pr.height - 8));
      setPos({ left: Math.round(left), top: Math.round(top) });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: Event) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (!trigger.current?.contains(target) && !popRef.current?.contains(target)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onOutside, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (items.length === 0) return null;

  const saveableItems = items.filter((it) => !it.saving);

  const openItem = (it: UnsavedItem) => {
    setOpen(false);
    if (it.kind === 'theme') {
      focusThemeDraft(it.id);
    } else {
      navigate(it.route);
    }
  };

  const discardItem = async (it: UnsavedItem) => {
    setOpen(false);
    if (
      !(await confirmDialog(
        'Discard unsaved changes',
        `Discard unsaved changes to “${it.label}”?`,
        'Discard',
        true,
      ))
    )
      return;
    await it.discard();
  };

  const saveAll = async () => {
    setSavingAll(true);
    try {
      for (const it of saveableItems) {
        if (!(await it.save())) break;
      }
    } finally {
      setSavingAll(false);
    }
  };

  const popover = open ? (
    <div
      ref={popRef}
      className="unsaved-popover"
      role="dialog"
      aria-label="Unsaved changes"
      data-unsaved-popover
      style={{ position: 'fixed', left: pos.left, top: pos.top }}
    >
      <div className="row unsaved-popover-head">
        <b>Unsaved changes ({items.length})</b>
        <button
          type="button"
          className="small primary"
          disabled={savingAll || saveableItems.length === 0}
          onClick={() => void saveAll()}
        >
          {savingAll ? 'Saving…' : 'Save all'}
        </button>
      </div>
      <div className="col unsaved-popover-list">
        {items.map((it) => {
          return (
            <div key={it.key} className="row unsaved-popover-item" data-unsaved-item={it.key}>
              <div className="col grow" style={{ minWidth: 0, gap: 2 }}>
                <span className="ellipsis" style={{ fontWeight: 500 }}>
                  {it.label}
                </span>
                {it.error && <span className="muted small">{it.error}</span>}
              </div>
              <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                <button type="button" className="small ghost" onClick={() => openItem(it)}>
                  Open
                </button>
                <button
                  type="button"
                  className="small primary"
                  disabled={Boolean(it.saving) || savingAll}
                  onClick={() => void it.save()}
                >
                  {it.saving ? 'Saving…' : 'Save'}
                </button>
                <button
                  type="button"
                  className="small danger ghost"
                  disabled={Boolean(it.saving) || savingAll}
                  onClick={() => void discardItem(it)}
                >
                  Discard
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  ) : null;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={`unsaved-nav-pill${open ? ' on' : ''}`}
        data-unsaved-pill
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="dot sm amber" aria-hidden="true" />
        <span>{items.length} unsaved</span>
        <Icon name="chevronDown" size={12} />
      </button>
      {popover && (typeof document !== 'undefined' ? createPortal(popover, document.body) : popover)}
    </>
  );
}

export function Nav({
  role,
  route,
  profile = 'full',
  onOpenPalette,
}: {
  role: 'operate' | 'edit';
  route: Route;
  profile?: Profile;
  onOpenPalette?: () => void;
}) {
  const [demoOpen, setDemoOpen] = useState(false);
  const venue = useLibrary((s) => s.data.settings.general.venueName);
  const offline = useSession((s) => s.status === 'offline');
  const coarse = useCoarsePointer();
  const jobLine = useLibrary((s) => jobsText(Object.values(s.data.jobs)));
  const live = useLive((s) => s.state.mode === 'live');
  const libDirty = useAnyLibraryDraftDirty();
  const settingsDirty = useAnySettingsDirty();
  const roleLabel = role === 'operate' ? 'Operator' : 'Editor';
  const restricted = useRestricted();

  const link = (
    href: string,
    label: string,
    icon: IconName,
    active: boolean,
    dirty = false,
    isOnAir = false,
  ) => (
    <a
      href={href}
      className={`nav-mode-btn${active ? ' active' : ''}${isOnAir ? ' on-air' : ''}`}
      aria-label={isOnAir ? `${label}, on air` : undefined}
    >
      <span className="nav-mode-ico">
        <Icon name={icon} size={17} />
        {isOnAir && <span className="dot sm red nav-live-pip" aria-hidden="true" />}
        {dirty && (
          <span
            className="dot sm amber nav-dirty-pip"
            role="img"
            title="Unsaved changes"
            aria-label="Unsaved changes"
          />
        )}
      </span>
      <span className="nav-mode-lbl">{label}</span>
    </a>
  );

  const isDemo = DEMO || (venue?.toLowerCase().includes('demo') ?? false);
  const brandName = venue ? venue.replace(/\s*demo$/i, '') : 'ordo';

  const brandElement = (
    <span className="brand">
      <span className="brand-name">{brandName}</span>
      {isDemo && (
        <button
          type="button"
          className="demo-badge-btn"
          data-demo-banner
          onClick={() => setDemoOpen(true)}
          title="About ordo demo and reset"
          aria-label="About ordo demo"
        >
          demo
        </button>
      )}
    </span>
  );

  const cmdTrigger = onOpenPalette ? (
    <button
      type="button"
      className="nav-mode-btn nav-cmd-btn"
      onClick={onOpenPalette}
      title={`Search and commands (${fmtShortcut('K')})`}
      aria-label="Search and commands"
    >
      <span className="nav-mode-ico">
        <Icon name="search" size={16} />
      </span>
      <span className="nav-mode-lbl">Search</span>
    </button>
  ) : null;

  // Where there is no status bar (touch), the nav says what it would.
  const statusTags = coarse && (
    <>
      {jobLine && (
        <span className="tag nav-job" role="status">
          {jobLine}
        </span>
      )}
      {offline && <span className="tag amber">Hub not reachable</span>}
    </>
  );

  // A person signs out in their account's window; a PIN session has this button, as before.
  const person = useSession((s) => s.me?.person ?? s.offlinePerson);
  // The booth computer is locked instead of signed out: the PIN, or the person's account, opens it again. Also when the
  // page started without the hub: signed out then, it could not be opened until the hub is back.
  const locks = useSession(isBooth);
  const signingOut = useSession((s) => s.signingOut);
  const lockBtn = (
    <button
      type="button"
      className="nav-mode-btn"
      onClick={() => void lockNow()}
      title="Lock this computer. The screens continue as they are."
      aria-label="Lock"
      data-lock
    >
      <span className="nav-mode-ico">
        <Icon name="lock" size={16} />
      </span>
      <span className="nav-mode-lbl">Lock</span>
    </button>
  );
  const signOutBtn = person ? (
    <>
      {locks && lockBtn}
      <NavAccountButton name={person.name} />
    </>
  ) : locks ? (
    lockBtn
  ) : (
    <button
      type="button"
      className="nav-mode-btn"
      disabled={signingOut}
      onClick={() => void guardedLogout()}
      title={`Sign out (${roleLabel})`}
      aria-label="Sign out"
    >
      <span className="nav-mode-ico">
        <Icon name="logout" size={16} />
      </span>
      <span className="nav-mode-lbl">{signingOut ? 'Signing out…' : 'Sign out'}</span>
    </button>
  );

  if (profile === 'edit')
    return (
      <>
        <nav className="nav no-print" data-profile="edit">
          {brandElement}
          {cmdTrigger}
          <span className="nav-divider" aria-hidden="true" />
          {link('#/playlists', 'Playlists', 'playlists', route.name === 'playlists')}
          {link(
            '#/library',
            'Library',
            'library',
            route.name === 'library' || route.name === 'edit',
            libDirty,
          )}
          {!restricted && link('#/previews', 'Previews', 'previews', route.name === 'previews')}
          {role === 'operate' &&
            !restricted &&
            link('#/settings/general', 'Settings', 'settings', route.name === 'settings', settingsDirty)}
          <span className="spacer" />
          {statusTags}
          <UnsavedNavControl />
          <LiveChip />
          {role === 'operate' && (
            <span className="muted small edit-device-note" data-edit-device-note>
              Edit device
            </span>
          )}
          <span className="nav-divider" aria-hidden="true" />
          {signOutBtn}
        </nav>
        {demoOpen && <DemoHost onClose={() => setDemoOpen(false)} />}
      </>
    );

  return (
    <>
      <nav className="nav no-print">
        {brandElement}
        {role === 'operate' && <RoomButton />}
        {cmdTrigger}
        <span className="nav-divider" aria-hidden="true" />
        {link('#/playlists', 'Playlists', 'playlists', route.name === 'playlists')}
        {link('#/library', 'Library', 'library', route.name === 'library' || route.name === 'edit', libDirty)}
        {role === 'operate' && link('#/live', 'Live', 'live', route.name === 'live', false, live)}
        {role === 'operate' &&
          link('#/setup', 'Setup', 'setup', route.name === 'setup' || route.name === 'checklist')}
        {role === 'operate' &&
          link('#/settings/outputs', 'Settings', 'settings', route.name === 'settings', settingsDirty)}
        {DEMO && link(`./decks.html${location.search}`, 'Decks', 'slides', false)}
        <span className="spacer" />
        {statusTags}
        <UnsavedNavControl />
        {role === 'operate' && route.name === 'live' && <div id="nav-live-slot" className="nav-live-slot" />}
        {role === 'operate' && <OutputLamps onLive={route.name === 'live'} />}
        <span className="nav-divider" aria-hidden="true" />
        {signOutBtn}
      </nav>
      {demoOpen && <DemoHost onClose={() => setDemoOpen(false)} />}
    </>
  );
}
