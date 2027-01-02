import { fmtAltShiftShortcut, fmtShortcut } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu, type MenuItem } from '../../components/Menu.tsx';
import { deleteSelection, duplicateSelection, lockSelection, reorderSelection } from './actions.ts';

/** The orders of 'Arrange', front first, as the floating bar, the Object panel and the right-click menu name them. */
export const ORDERS = [
  ['front', 'Bring to front'],
  ['forward', 'Bring forward'],
  ['backward', 'Send backward'],
  ['back', 'Send to back'],
] as const;

/** Their keys in Decks (`useEditorKeys.ts`). */
export const ORDER_KEY = {
  front: fmtShortcut('↑', { shift: true }),
  forward: fmtShortcut('↑'),
  backward: fmtShortcut('↓'),
  back: fmtShortcut('↓', { shift: true }),
} as const;

/** Their pictures in the menus. */
export const ORDER_ICON = {
  front: 'toFront',
  forward: 'arrowUp',
  backward: 'arrowDown',
  back: 'toBack',
} as const;

/**
 * The items of 'Arrange': its four orders and, given the objects to lock (`lockIds`, the Object panel's title row with
 * `OBJECT_LOCK_ON`, owner 2026-12-25), "Lock" and "Lock position only", or "Unlock" while they are locked (`held`).
 * Under a Lock the orders are disabled (Q4) and Unlock is not, so the menu stays open to it. Each lock item is one
 * `lockSelection` (one undo step).
 */
export function arrangeItems(
  held: 'all' | 'position' | undefined,
  lockIds?: readonly string[],
  tools: { objectLock: boolean } = { objectLock: true },
): MenuItem[] {
  const orders: MenuItem[] = ORDERS.map(([to, label]) => ({
    label,
    disabled: !!lockIds && held === 'all',
    onSelect: () => reorderSelection(to),
  }));
  if (!lockIds) return orders;
  const shortcut = fmtAltShiftShortcut('L');
  if (held)
    return [
      ...orders,
      { label: 'Unlock', name: 'Unlock', shortcut, onSelect: () => lockSelection('unlock', lockIds, tools) },
    ];
  return [
    ...orders,
    { label: 'Lock', name: 'Lock', shortcut, onSelect: () => lockSelection('all', lockIds, tools) },
    { label: 'Lock position only', onSelect: () => lockSelection('position', lockIds, tools) },
  ];
}

/**
 * What every selection can do, whatever it is: its order, Duplicate and Delete (the floating bar, the panel's title).
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): under a user lock (`held`) Delete is left out (it stays put), and a Lock
 * (`'all'`) refuses Arrange's orders too (Q4); Duplicate is a copy, which drops the lock (Q1). With `lockIds` (the
 * panel's title row) Arrange also holds Lock, Lock position only or Unlock (`arrangeItems`), so it stays enabled under
 * a Lock for its Unlock.
 */
export function ObjectActions({
  readOnly,
  inBar,
  held,
  lockIds,
}: {
  readOnly: boolean;
  /** In the floating bar, where Arrange is a picture in a small pane. */
  inBar?: boolean;
  /** Every selected object's user lock (`userLockOf`), or undefined (none, a mixed selection, the switch off). */
  held?: 'all' | 'position';
  /** The objects Arrange's Lock items act on; none: no Lock items (the floating bar). */
  lockIds?: readonly string[];
}) {
  return (
    <>
      <Menu
        label="Arrange"
        face={
          inBar && (
            <>
              <span className="ed-arrange-word">Arrange</span>
              <Icon name="layers" className="ed-arrange-sign" />
            </>
          )
        }
        title="Put it in front of or behind the other objects"
        disabled={readOnly || (held === 'all' && !lockIds)}
        items={arrangeItems(held, lockIds)}
      />
      <button
        type="button"
        className="small ghost ed-fbar-icon"
        disabled={readOnly}
        aria-label="Duplicate object"
        title={`Duplicate (${fmtShortcut('D')})`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => duplicateSelection()}
      >
        <Icon name="copy" size={14} />
      </button>
      {!held && (
        <button
          type="button"
          className="small ghost danger ed-fbar-icon"
          disabled={readOnly}
          aria-label="Delete object"
          title="Delete (Del)"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => deleteSelection()}
        >
          <Icon name="trash" size={14} />
        </button>
      )}
    </>
  );
}
