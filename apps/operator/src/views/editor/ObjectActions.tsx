import { fmtShortcut } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu } from '../../components/Menu.tsx';
import { deleteSelection, duplicateSelection, reorderSelection } from './actions.ts';

/** The orders of 'Arrange', front first, as the floating bar, the Object panel and the right-click menu name them. */
export const ORDERS = [
  ['front', 'Bring to front'],
  ['forward', 'Bring forward'],
  ['backward', 'Send backward'],
  ['back', 'Send to back'],
] as const;

/**
 * What every selection can do, whatever it is: its order, Duplicate and Delete (the floating bar, the panel's title).
 * Follow-up 0.17.0 item 2 (`OBJECT_LOCK_ON`): under a user lock (`held`) Delete is left out (it stays put), and a Lock
 * (`'all'`) refuses Arrange too (Q4); Duplicate is a copy, which drops the lock (Q1).
 */
export function ObjectActions({
  readOnly,
  inBar,
  held,
}: {
  readOnly: boolean;
  /** In the floating bar, where Arrange is a picture in a small pane. */
  inBar?: boolean;
  /** Every selected object's user lock (`userLockOf`), or undefined (none, a mixed selection, the switch off). */
  held?: 'all' | 'position';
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
        disabled={readOnly || held === 'all'}
        items={ORDERS.map(([to, label]) => ({ label, onSelect: () => reorderSelection(to) }))}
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
