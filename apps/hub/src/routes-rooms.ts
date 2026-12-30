/** Rooms (design/39 §4). Library process. */
import { MAIN_ROOM, newId, Room, ROOMS_MAX } from '@ordo/domain';
import { RoomBody } from '@ordo/protocol';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { badRequest, conflict, gone } from './errors.ts';
import { validate } from './validate.ts';
import { params, routeFn, type LibraryApiCtx } from './routeKit.ts';

export function registerRoomRoutes(app: FastifyInstance, hub: LibraryApiCtx): void {
  const { lib } = hub;
  const route = routeFn(app, { paced: true });

  const mayChangeRooms = () => {
    if (!hub.roomsChanged) throw conflict('This hub runs as one process (--single) and has one room.');
    if (hub.live.mode() === 'live' || !hub.live.known())
      throw conflict('A service is live. Add or remove rooms when no service runs.');
  };
  const roomAt = (req: FastifyRequest) => {
    const r = lib.rooms().find((x) => x.id === params(req).id);
    if (!r) throw gone('room');
    return r;
  };
  const checkRooms = (rooms: Room[]) => {
    const names = rooms.map((r) => r.name.toLowerCase());
    if (new Set(names).size < names.length) throw conflict('Two rooms cannot have the same name.');
    const ids = new Set(rooms.map((r) => r.id));
    return rooms.map((r) => ({ ...r, shares: r.shares.filter((id) => id !== r.id && ids.has(id)) }));
  };
  route('POST', '/rooms', 'operate', 'full', 'none', async (req): Promise<Room> => {
    const { first, ...b } = validate(RoomBody, req.body);
    mayChangeRooms();
    const now = lib.rooms();
    if (!now.length && !first) throw badRequest('Say what the room you have now is called.');
    if (now.length >= ROOMS_MAX) throw conflict(`There can be ${ROOMS_MAX} rooms.`);
    const rooms = now.length ? now : [Room.parse({ id: MAIN_ROOM, name: first })];
    const slug = b.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24);
    const id =
      !slug || rooms.some((r) => r.id === slug)
        ? `${slug || 'room'}-${newId().slice(-6).toLowerCase()}`
        : slug;
    const room = Room.parse({ ...b, id });
    lib.putRooms(checkRooms([...rooms, room]));
    hub.roomsChanged?.();
    hub.log.info({ room: id }, 'room added');
    return room;
  });
  route('PATCH', '/rooms/:id', 'operate', 'full', 'none', async (req): Promise<Room> => {
    const b = validate(RoomBody.omit({ first: true }).partial(), req.body);
    const next = Room.parse({ ...roomAt(req), ...b });
    lib.putRooms(checkRooms(lib.rooms().map((r) => (r.id === next.id ? next : r))));
    return next;
  });
  route('DELETE', '/rooms/:id', 'operate', 'full', 'none', async (req) => {
    const { id } = roomAt(req);
    mayChangeRooms();
    if (id === MAIN_ROOM) throw conflict('The first room cannot be removed.');
    lib.putRooms(checkRooms(lib.rooms().filter((r) => r.id !== id)));
    hub.roomsChanged?.();
    hub.log.info({ room: id }, 'room removed');
    return { ok: true };
  });
}
