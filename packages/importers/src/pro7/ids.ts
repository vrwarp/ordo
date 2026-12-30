import type { Msg } from '../proto.ts';
import { newId } from '@ordo/domain';

/*
 * The ids of what is imported, the same each time.
 */

export function uuidOf(u: Msg | undefined): string | undefined {
  const s = u?.string;
  return typeof s === 'string' && s ? s.toUpperCase() : undefined;
}

/** The ordo id an imported document keeps across imports (ProPresenter UUIDs are stable). */
export function pro7PresentationId(uuid: string): string {
  return `pro7-${uuid.toLowerCase()}`;
}

/** As `pro7PresentationId`, for a playlist. */
export function pro7PlaylistId(uuid: string): string {
  return `pro7-playlist-${uuid.toLowerCase()}`;
}

/** Longer than any UUID ProPresenter writes: such a string is no id to keep. */
export const UUID_MAX = 100;

/**
 * An id from a ProPresenter UUID: the same in every import, numbered when this import has it already. `used`: the ids it
 * has, with the last number each was given.
 */
export function stableId(
  uuid: string | undefined,
  idOf: (uuid: string) => string,
  used: Map<string, number>,
): string {
  if (!uuid || uuid.length > UUID_MAX) return newId();
  const base = idOf(uuid);
  let n = used.get(base) ?? 0;
  let id = base;
  while (used.has(id)) id = `${base}-${++n}`;
  used.set(base, n || 1);
  if (id !== base) used.set(id, 1);
  return id;
}
