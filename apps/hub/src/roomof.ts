/** Which room a request is for (design/39 §8). A file of its own: every process of the hub asks it, about its own requests. */
import type { IncomingMessage } from 'node:http';
import { MAIN_ROOM } from '@ordo/domain';
import { COOKIE_ROOM, HEADER_ROOM, NO_ROOM, PARAM_ROOM } from '@ordo/protocol';
import { HttpError } from './errors.ts';

/** The room a request names: a header, or a parameter where a browser sets no header. */
export function roomNamed(req: Pick<IncomingMessage, 'headers' | 'url'>): string | undefined {
  const said = req.headers[HEADER_ROOM];
  if (typeof said === 'string') return said;
  const q = (req.url ?? '').indexOf('?');
  return q < 0 ? undefined : (new URLSearchParams(req.url!.slice(q)).get(PARAM_ROOM) ?? undefined);
}

/**
 * The room among `ids` a request is for: the one it names, else the first room, whatever comes first. Undefined: it names one
 * that is not there, and gets no other's service instead. A picture's or a video's address names none, and the browser sends
 * the cookie its app set: only a hint where the file is nearest, so a room that is gone since is none.
 */
export function roomOf(
  req: Pick<IncomingMessage, 'headers' | 'url'>,
  ids: readonly string[],
): string | undefined {
  const named = roomNamed(req);
  if (named !== undefined) return ids.find((id) => id === named);
  const first = ids.includes(MAIN_ROOM) ? MAIN_ROOM : ids[0];
  if (!(req.url ?? '').startsWith('/api/v1/files/')) return first;
  const c = new RegExp(`(?:^|;)\\s*${COOKIE_ROOM}=([a-z0-9-]+)`).exec(req.headers.cookie ?? '')?.[1];
  return ids.find((id) => id === c) ?? first;
}

export const noRoom = (): HttpError =>
  new HttpError(404, NO_ROOM, 'The room this computer was set to is no longer there. Reload ordo.');
