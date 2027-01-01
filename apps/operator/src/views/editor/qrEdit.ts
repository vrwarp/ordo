import type { SlideObject } from '@ordo/domain';
import { create } from 'zustand';
import { useEditor } from './editorStore.ts';
import { userLockOf } from './ops/userLock.ts';

/** The QR code whose link is being changed in a dialog: asked for by a double-click, Enter, the bar or a menu. */
export const useQrEdit = create<{ id?: string }>(() => ({}));

export const qrEditable = (o: SlideObject | undefined): boolean =>
  o?.type === 'shape' && !!o.qr && !o.locked && userLockOf(o) !== 'all';

export function editQr(id: string | undefined): void {
  if (id !== undefined && useEditor.getState().liveLocked) return;
  useQrEdit.setState({ id });
}
