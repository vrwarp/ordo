import { type ActionId, DEFAULT_KEYMAP, type KeyMap } from '@ordo/domain';
import { isModifierOnly, normalizeCombo } from '@ordo/surfaces';
import { useEffect, useRef, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { SegmentedControl, Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { same } from '../../lib/jsonEqual.ts';
import { keyLabel } from '../../lib/keyLabel.ts';
import { toast } from '../../state/toasts.ts';
import { ActionArg } from './ActionArg.tsx';
import { ACTION_LABELS, ACTION_OPTIONS, actionText } from './actions.ts';
import { SaveBar, useSettingsDraft } from './useSettingsDraft.tsx';

type Category = 'all' | 'nav' | 'clear' | 'outputs' | 'other';
const CATEGORIES: readonly { value: Category; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'nav', label: 'Navigation' },
  { value: 'clear', label: 'Clear' },
  { value: 'outputs', label: 'Screens' },
  { value: 'other', label: 'Other' },
];

function actionCategory(id: string): Category {
  if (/^(next|prev|first|last|go|skip)/.test(id)) return 'nav';
  if (id.startsWith('clear') || id === 'toggleBlankText' || id === 'toggleBlack' || id === 'biblePassage')
    return 'clear';
  if (id === 'launchOutputs' || id === 'relaunchOutputs') return 'outputs';
  return 'other';
}

/** The keys by what they do. */
function sortedKeys(map: KeyMap): string[] {
  return Object.entries(map)
    .sort((a, b) => ACTION_LABELS[a[1].id].localeCompare(ACTION_LABELS[b[1].id]) || a[0].localeCompare(b[0]))
    .map(([combo]) => combo);
}

/** The new key's row while it is recorded. */
const NEW = '__new';

/** Key map editor with press-to-record (prd/07). */
export function KeymapPage() {
  const { draft, setDraft, save, revert, saving, dirty } = useSettingsDraft('keymap');
  const [recording, setRecording] = useState<string | null>(null);
  const [newAction, setNewAction] = useState<ActionId>('next');
  const [filter, setFilter] = useState('');
  const [category, setCategory] = useState<Category>('all');
  /** The rows keep their places while they are edited; a new key goes last. */
  const [order, setOrder] = useState(() => sortedKeys(draft));
  /** The row last recorded: marked, and shown whatever the filter says. */
  const [recorded, setRecorded] = useState<string | null>(null);

  const record = async (row: string, combo: string) => {
    setRecording(null);
    const action = row === NEW ? { id: newAction } : draft[row];
    if (!action || combo === row) return;
    const taken = draft[combo];
    if (
      taken &&
      !same(taken, action) &&
      !(await confirmDialog(
        'Key already in use',
        `${keyLabel(combo)} is “${actionText(taken)}”. Use it for “${actionText(action)}” instead?`,
        'Use it',
      ))
    )
      return;
    setDraft((prev) => {
      const next = { ...prev, [combo]: action };
      if (row !== NEW) delete next[row];
      return next;
    });
    setOrder((prev) => {
      const rest = prev.filter((c) => c !== combo);
      return row === NEW ? [...rest, combo] : rest.map((c) => (c === row ? combo : c));
    });
    setRecorded(combo);
  };
  const onKey = useRef(record);
  onKey.current = record;

  useEffect(() => {
    if (recording === null) return;
    const h = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isModifierOnly(e)) void onKey.current(recording, normalizeCombo(e));
    };
    window.addEventListener('keydown', h, true);
    return () => window.removeEventListener('keydown', h, true);
  }, [recording]);

  const remove = (combo: string) =>
    setDraft((prev) => {
      const next = { ...prev };
      delete next[combo];
      return next;
    });

  const reset = async () => {
    if (
      !(await confirmDialog(
        'Reset to defaults',
        'Replace every key with the ones ordo comes with? The keys set here are lost.',
        'Reset',
        true,
      ))
    )
      return;
    setDraft({ ...DEFAULT_KEYMAP });
    setOrder(sortedKeys(DEFAULT_KEYMAP));
    setRecorded(null);
  };

  const q = filter.trim().toLowerCase();
  const rows = [
    ...order.filter((c) => draft[c]),
    ...sortedKeys(draft).filter((c) => !order.includes(c)),
  ].filter((combo) => {
    if (combo === recorded) return true;
    const a = draft[combo]!;
    if (category !== 'all' && actionCategory(a.id) !== category) return false;
    return !q || `${combo} ${keyLabel(combo)} ${actionText(a)}`.toLowerCase().includes(q);
  });

  const recorder = (row: string) => (
    <span className="row" style={{ gap: 6 }}>
      <span className="btn small on">Press a key…</span>
      <button
        type="button"
        className="small ghost"
        aria-label={row === NEW ? 'Cancel the new key' : `Keep ${keyLabel(row)}`}
        onClick={() => setRecording(null)}
      >
        Cancel
      </button>
    </span>
  );

  return (
    <div className="col" style={{ gap: 12 }}>
      <h2>Keyboard</h2>
      <p className="muted" style={{ margin: 0 }}>
        Keys act while the operator window is focused (not while typing or in the editor). Click a key to
        change it.
      </p>
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <input
          style={{ width: 220 }}
          aria-label="Find a key or an action"
          placeholder="Find a key or an action…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <SegmentedControl ariaLabel="Show" value={category} options={CATEGORIES} onChange={setCategory} />
      </div>
      <table className="list">
        <thead>
          <tr>
            <th style={{ width: 190 }}>Key</th>
            <th>Action</th>
            <th>Which one</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((combo) => {
            const a = draft[combo]!;
            return (
              <tr
                key={combo}
                className={combo === recorded ? 'sel' : undefined}
                onContextMenu={(e) =>
                  openContextMenu(e, [
                    { label: 'Change key', onSelect: () => setRecording(combo) },
                    {
                      label: 'Copy key',
                      onSelect: () => {
                        void navigator.clipboard?.writeText(keyLabel(combo));
                        toast(`Copied “${keyLabel(combo)}”.`, 'info');
                      },
                    },
                    { kind: 'separator' },
                    { label: 'Remove key', danger: true, onSelect: () => remove(combo) },
                  ])
                }
              >
                <td>
                  {recording === combo ? (
                    recorder(combo)
                  ) : (
                    <button
                      type="button"
                      className="small"
                      title="Change key"
                      onClick={() => setRecording(combo)}
                    >
                      <span className="kbd">{keyLabel(combo)}</span>
                    </button>
                  )}
                </td>
                <td>
                  <Select
                    ariaLabel={`Action of ${keyLabel(combo)}`}
                    value={a.id}
                    options={ACTION_OPTIONS}
                    onChange={(id) => setDraft({ ...draft, [combo]: { id } })}
                  />
                </td>
                <td>
                  <ActionArg action={a} onChange={(next) => setDraft({ ...draft, [combo]: next })} />
                </td>
                <td>
                  <button
                    type="button"
                    className="small ghost"
                    title="Remove key"
                    aria-label={`Remove ${keyLabel(combo)}`}
                    onClick={() => remove(combo)}
                  >
                    <Icon name="close" size={12} />
                  </button>
                </td>
              </tr>
            );
          })}
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="muted" style={{ textAlign: 'center', padding: 16 }}>
                No keys found.
              </td>
            </tr>
          )}
        </tbody>
      </table>
      <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
        <span>New key for</span>
        <Select
          ariaLabel="Action of the new key"
          value={newAction}
          options={ACTION_OPTIONS}
          onChange={setNewAction}
        />
        {recording === NEW ? (
          recorder(NEW)
        ) : (
          <button type="button" onClick={() => setRecording(NEW)}>
            Record a key
          </button>
        )}
        <span className="spacer" />
        <button type="button" disabled={same(draft, DEFAULT_KEYMAP)} onClick={() => void reset()}>
          Reset to defaults
        </button>
      </div>
      <SaveBar of="keymap" dirty={dirty} saving={saving} onSave={() => void save()} onRevert={revert} />
    </div>
  );
}
