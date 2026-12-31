import type { Room } from '@ordo/domain';
import type { RoomLive } from '@ordo/protocol';
import { useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { reloadKnowingly } from '../../lib/leaveGuard.ts';
import { useLive } from '../../state/live.ts';
import { thisRoomId, useRooms, useThisRoom } from '../../state/room.ts';
import { chosenRoom, rememberRoom } from '../../state/roomKey.ts';
import { navigate } from '../../useRoute.ts';

/**
 * This computer is in that room from now on. The page starts again in it, as everything it holds is one room's.
 * `asked`: somebody has answered already that the service here goes on without this computer, so the browser does not ask.
 */
export function goToRoom(id: string, asked = false): void {
  const same = id === thisRoomId();
  rememberRoom(id);
  if (same) return;
  if (asked) reloadKnowingly();
  else location.reload();
}

/** What runs in a room, for the list of them. */
export const liveWords = (l: RoomLive | undefined): string =>
  !l ? 'Not live' : `Live${l.name ? `: ${l.name}` : ''}${l.alone ? ' (on its own computer)' : ''}`;

function RoomRow({
  room,
  live,
  here,
  onPick,
}: {
  room: Room;
  live?: RoomLive;
  here: boolean;
  onPick(): void;
}) {
  return (
    <button
      type="button"
      className={`room-row${here ? ' active' : ''}`}
      data-room={room.id}
      aria-current={here || undefined}
      onClick={onPick}
    >
      <span className={`dot sm ${live ? 'red' : 'grey'}`} aria-hidden="true" />
      <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
        <b className="ellipsis">{room.name}</b>
        <span className="muted small ellipsis">{liveWords(live)}</span>
      </span>
      {here && (
        <span className="muted small row" style={{ gap: 4 }}>
          <Icon name="check" size={12} /> This computer
        </span>
      )}
    </button>
  );
}

/** The rooms with what runs in each ("Live now"), and which one this computer is for. */
function RoomDialog({ first, onClose }: { first?: boolean; onClose(): void }) {
  const rooms = useRooms();
  const live = useLive((s) => s.rooms);
  const runs = useLive((s) => s.held || s.authority === 'fallback');
  const [asked, setAsked] = useState<Room>();
  const here = first ? undefined : thisRoomId();
  const now = rooms.find((r) => r.id === here);
  const pick = (r: Room) => {
    if (r.id === here) return onClose();
    if (now && live.some((l) => l.room === now.id)) return setAsked(r);
    onClose();
    goToRoom(r.id);
  };
  if (asked)
    return (
      <Dialog
        title={`${now?.name} is still live`}
        onClose={() => setAsked(undefined)}
        footer={
          <>
            <button type="button" onClick={() => setAsked(undefined)}>
              Stay in {now?.name}
            </button>
            {!runs && (
              <button type="button" className="primary" onClick={() => goToRoom(asked.id, true)}>
                Go to {asked.name}
              </button>
            )}
          </>
        }
      >
        <p style={{ marginTop: 0 }}>
          {runs
            ? `This computer runs the service in ${now?.name}. End it first.`
            : `The service in ${now?.name} goes on without this computer, with its screens and its sound. End it first if it is over.`}
        </p>
      </Dialog>
    );
  return (
    <Dialog
      title={first ? 'Which room is this computer for?' : 'Rooms'}
      onClose={first ? undefined : onClose}
      width={440}
      footer={
        first ? undefined : (
          <>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                onClose();
                navigate('#/settings/rooms');
              }}
            >
              Room settings…
            </button>
            <span className="spacer" />
            <button type="button" onClick={onClose}>
              Close
            </button>
          </>
        )
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        {first
          ? 'It opens the screens of that room and runs its services. ordo asks once and remembers it for this account of the computer.'
          : 'Choose another room to use this computer for it.'}
      </p>
      <div className="col" style={{ gap: 6 }}>
        {rooms.map((r) => (
          <RoomRow
            key={r.id}
            room={r}
            live={live.find((l) => l.room === r.id)}
            here={r.id === here}
            onPick={() => pick(r)}
          />
        ))}
      </div>
    </Dialog>
  );
}

/** The room this computer is set to, in the top bar. Nothing in a church with one. */
export function RoomButton() {
  const room = useThisRoom();
  const others = useLive((s) => s.rooms.filter((l) => l.room !== thisRoomId()).length);
  const [open, setOpen] = useState(false);
  if (!room) return null;
  return (
    <>
      <button
        type="button"
        className="tag room-btn"
        data-this-room={room.id}
        title={`This computer is for ${room.name}. ${
          others ? `${others === 1 ? 'Another room is' : `${others} other rooms are`} live. ` : ''
        }Click to see every room.`}
        onClick={() => setOpen(true)}
      >
        <span className="ellipsis">{room.name}</span>
        {others > 0 && <span className="dot sm red" data-others-live aria-hidden="true" />}
        <Icon name="chevronDown" size={11} />
      </button>
      {open && <RoomDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Asked once on each computer that runs services, when the church has rooms. The first room may be live meanwhile: a new
 * computer opens there before it has chosen.
 */
export function AskRoom() {
  const rooms = useRooms();
  const quiet = useLive((s) => s.stateKnown && !s.held && s.authority === 'hub');
  const [done, setDone] = useState(false);
  if (done || rooms.length < 2 || !quiet || chosenRoom() !== undefined) return null;
  return <RoomDialog first onClose={() => setDone(true)} />;
}
