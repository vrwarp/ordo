import type { ReactNode } from 'react';
import type { ContextMenuEntry } from '../../components/ContextMenu.tsx';
import type { IconName } from '../../components/Icons.tsx';
import type { InsertKind, InsertKindId } from './insertKinds.ts';

/*
 * The things to insert as a menu has them: Decks' Insert menu and Insert on the right-click menu. In groups (what is
 * drawn or laid out on the slide, then what plays or opens something), each with its picture; a gallery small enough
 * opens its picker beside the menu, the others act or open their window.
 */

const GROUPS: readonly (readonly InsertKindId[])[] = [
  ['image', 'text', 'shape', 'line', 'table', 'chart', 'wordart'],
  ['video', 'sound', 'countdown', 'qr'],
];
const ICON: Partial<Record<InsertKindId, IconName>> = { text: 'textBox', table: 'table' };
/** The pickers that open beside the menu, and their widths (`InsertIsland`'s, with the padding). */
const FLYOUT_W: Partial<Record<InsertKindId, number>> = { shape: 320, line: 260, table: 220, chart: 428 };

export interface InsertMenu {
  readonly entries: readonly InsertKind[];
  readonly disabled: boolean;
  /** Insert `id`, or open its window. */
  act(id: InsertKindId): void;
  /** A gallery's picker; `close` closes the menu. */
  picker(id: InsertKindId, close: () => void): ReactNode;
}

export function insertMenuLines(m: InsertMenu): ContextMenuEntry[] {
  const line = (k: InsertKind): ContextMenuEntry => {
    const icon = ICON[k.id] ?? k.icon;
    const width = FLYOUT_W[k.id];
    if (width)
      return {
        kind: 'flyout',
        label: k.tile,
        icon,
        disabled: m.disabled,
        width,
        render: (close) => m.picker(k.id, close),
      };
    return {
      label: k.id === 'text' ? 'Text box' : `${k.tile}…`,
      icon,
      disabled: m.disabled,
      onSelect: () => m.act(k.id),
    };
  };
  const grouped = GROUPS.map((ids) => ids.flatMap((id) => m.entries.filter((k) => k.id === id)));
  const rest = m.entries.filter((k) => !GROUPS.some((g) => g.includes(k.id)));
  return [...grouped, rest].flatMap((ks): ContextMenuEntry[] =>
    ks.length ? [...ks.map(line), { kind: 'separator' }] : [],
  );
}
