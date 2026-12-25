import type { SlideObject } from '@ordo/domain';
import { fmtAltShiftShortcut } from '../../components/ContextMenu.tsx';
import { Menu } from '../../components/Menu.tsx';
import { lockSelection } from './actions.ts';
import { userLockOf } from './ops/userLock.ts';

/*
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`, docs/design/followup-0.17.0.md "UI"): the multi-selection panel's Lock
 * control and the note with its Unlock (the Object panel's Lock is in its title row's Arrange menu, `arrangeItems`). Each write is `lockSelection` (one undo step). The callers show them only
 * with the switch on, so they read the lock as on.
 */

const ON = { objectLock: true };

/**
 * The Lock toggle with its menu (Lock, Lock position only) for `objects`; "Unlock" when every one of them is locked
 * (a mixed selection locks its unlocked members).
 */
export function LockControl({ objects, disabled }: { objects: readonly SlideObject[]; disabled: boolean }) {
  const ids = objects.map((o) => o.id);
  const hint = fmtAltShiftShortcut('L');
  if (objects.every((o) => userLockOf(o, ON)))
    return (
      <div className="row" style={{ gap: 6 }} data-lock-control="locked">
        <button
          type="button"
          className="small"
          aria-pressed="true"
          data-action="unlock"
          disabled={disabled}
          title={`Unlock (${hint})`}
          onClick={() => lockSelection('unlock', ids, ON)}
        >
          Unlock
        </button>
      </div>
    );
  return (
    <div className="row" style={{ gap: 6 }} data-lock-control="unlocked">
      <button
        type="button"
        className="small"
        aria-pressed="false"
        data-action="lock"
        disabled={disabled}
        title={`Lock (${hint})`}
        onClick={() => lockSelection('all', ids, ON)}
      >
        Lock
      </button>
      <span data-action="lock-options">
        <Menu
          label="Lock options"
          disabled={disabled}
          items={[
            { label: 'Lock', onSelect: () => lockSelection('all', ids, ON) },
            { label: 'Lock position only', onSelect: () => lockSelection('position', ids, ON) },
          ]}
        />
      </span>
    </div>
  );
}

/** The note at the top of a locked object's notes, with its Unlock button; nothing for an unlocked object. */
export function UserLockNote({ o, disabled }: { o: SlideObject; disabled: boolean }) {
  const lock = userLockOf(o, ON);
  if (!lock) return null;
  return (
    <div className="row small" style={{ gap: 6 }} data-user-lock-note={lock}>
      <span className="grow">
        {lock === 'all' ? 'Locked. Unlock to change it.' : 'Position locked. Content can still be changed.'}
      </span>
      <button
        type="button"
        className="small"
        data-action="unlock"
        disabled={disabled}
        onClick={() => lockSelection('unlock', [o.id], ON)}
      >
        Unlock
      </button>
    </div>
  );
}
