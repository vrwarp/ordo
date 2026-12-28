import type { Output } from '@ordo/domain';
import { type Ready, readyUntil } from '../core/ready.ts';

const named = (l: readonly { name: string }[]) =>
  `“${l[0]!.name}”${l.length > 1 ? ` and ${l.length - 1} more` : ''}`;

/** The screens in use whose page this computer has never opened with the hub there (`noteSavedScreens`). */
export const unsavedScreens = (outputs: readonly Output[], saved: Record<string, true>): Output[] =>
  outputs.filter((o) => o.enabled && !!o.token && !saved[o.id]);

/** How far this computer gets without the hub, in a line. */
export function readyLine(
  r: Ready,
  unsaved: readonly { name: string }[] = [],
): { ok: boolean; text: string } {
  const at = r.sessions.find((s) => s.id === r.at);
  if (at) return { ok: false, text: `Getting ready: “${at.name}”` };
  if (!r.keeps) return { ok: false, text: 'Not ready without the hub: you are not kept signed in' };
  if (unsaved.length)
    return { ok: false, text: `Not ready without the hub: open the screen ${named(unsaved)} once` };
  if (r.full) return { ok: false, text: 'Not ready without the hub: too little space' };
  const changed = r.sessions.filter((s) => s.state === 'changed');
  if (changed.length) return { ok: false, text: `Changed since it was ready: ${named(changed)}` };
  const not = r.sessions.filter((s) => s.state !== 'ready');
  if (not.length) return { ok: false, text: `Not ready without the hub: ${named(not)}` };
  const last = readyUntil(r);
  return last
    ? { ok: true, text: `Ready without the hub until “${last.name}”` }
    : { ok: true, text: 'Ready without the hub' };
}
