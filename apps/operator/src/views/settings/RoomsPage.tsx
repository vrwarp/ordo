import { api } from '@ordo/client';
import { MAIN_ROOM, type Room, ROOMS_MAX } from '@ordo/domain';
import { useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Check, Field, Select, TextField } from '../../components/fields.tsx';
import { useLive } from '../../state/live.ts';
import { rooms as roomsNow, thisRoomId, useRooms } from '../../state/room.ts';
import { chosenRoom, rememberRoom } from '../../state/roomKey.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { goToRoom, liveWords } from '../rooms/RoomPicker.tsx';

const USUAL = [
  { value: 'shared', label: 'Shared: the hub runs it, a spare computer can take over' },
  { value: 'computer', label: 'This computer only: runs on without internet' },
] as const;

/** Adds a room. The first time it also names the one that was always there. */
function AddRoom({ onClose }: { onClose(): void }) {
  const first = useRooms().length === 0;
  const [now, setNow] = useState('');
  const [name, setName] = useState('');
  const [usual, setUsual] = useState<Room['usual']>('shared');
  const [shares, setShares] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const rooms = useRooms();
  const known = first ? [{ id: MAIN_ROOM, name: now.trim() || 'the room you have now' }] : rooms;
  const ready = name.trim() !== '' && (!first || now.trim() !== '');
  const add = async () => {
    setBusy(true);
    try {
      await api<Room>('/rooms', {
        method: 'POST',
        json: { name: name.trim(), usual, shares, ...(first ? { first: now.trim() } : {}) },
      });
      // Whoever sets this up is at a computer of the room that was there.
      if (chosenRoom() === undefined) rememberRoom(MAIN_ROOM);
      toast(`${name.trim()} is ready. Open ordo on its computer and choose it there.`, 'ok', 8000);
      onClose();
      navigate('#/settings/rooms');
    } catch (e) {
      toast(errorText(e), 'error');
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Add a room"
      onClose={onClose}
      width={520}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!ready || busy} onClick={() => void add()}>
            {busy ? 'Adding…' : 'Add'}
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 12 }}>
        <span className="muted">
          A room has its own screens, volume, speakers and lights, and a service of its own. Songs, decks,
          playlists and looks stay shared.
        </span>
        {first && (
          <TextField
            label="Name of what you have now"
            value={now}
            placeholder="e.g. English"
            onChange={setNow}
          />
        )}
        <TextField label="Name of the new room" value={name} placeholder="e.g. Chinese" onChange={setName} />
        <Select label="Its services usually run" value={usual} options={[...USUAL]} onChange={setUsual} />
        <Field group label="Uses the same screens, speakers or lights as">
          <div className="col" style={{ gap: 4 }}>
            {known.map((r) => (
              <Check
                key={r.id}
                label={r.name}
                value={shares.includes(r.id)}
                onChange={(on) => setShares((l) => (on ? [...l, r.id] : l.filter((x) => x !== r.id)))}
              />
            ))}
          </div>
        </Field>
        <span className="muted small">
          It starts with a copy of the screens and sound of {first ? 'what you have now' : known[0]?.name}.
          Change them at its computer, in Settings.
        </span>
      </div>
    </Dialog>
  );
}

/** On the General page of a church with one: the only place that offers a second. */
export function FirstRoom() {
  const one = useRooms().length === 0;
  const [open, setOpen] = useState(false);
  if (!one) return null;
  return (
    <div className="col" style={{ gap: 8 }} data-section="first-room">
      <h2>Another service with its own setup</h2>
      <span className="muted small">
        For a second congregation, a practice in another room or a retreat: its own screens, volume and
        computer, with the same library. Two can be live at the same time.
      </span>
      <div>
        <button type="button" onClick={() => setOpen(true)}>
          Set up another…
        </button>
      </div>
      {open && <AddRoom onClose={() => setOpen(false)} />}
    </div>
  );
}

async function change(id: string, what: Partial<Pick<Room, 'name' | 'usual' | 'shares'>>): Promise<void> {
  try {
    await api(`/rooms/${encodeURIComponent(id)}`, { method: 'PATCH', json: what });
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

/** "Shares equipment" is said of both rooms, whichever of the two has it written down. */
async function share(a: Room, b: Room, on: boolean): Promise<void> {
  if (on) return change(a.id, { shares: [...a.shares, b.id] });
  if (a.shares.includes(b.id)) await change(a.id, { shares: a.shares.filter((x) => x !== b.id) });
  if (b.shares.includes(a.id)) await change(b.id, { shares: b.shares.filter((x) => x !== a.id) });
}

async function remove(r: Room): Promise<void> {
  const last = roomsNow().length === 2;
  if (
    !(await confirmDialog(
      `Remove ${r.name}?`,
      `Its screens, their links and its volume go with it. Songs, decks and playlists stay.${
        last ? ' With one room left, ordo is as it was before you added rooms.' : ''
      }`,
      'Remove',
      true,
    ))
  )
    return;
  try {
    await api(`/rooms/${encodeURIComponent(r.id)}`, { method: 'DELETE' });
    if (r.id === thisRoomId()) goToRoom(MAIN_ROOM);
  } catch (e) {
    toast(errorText(e), 'error');
  }
}

function RoomCard({ room, rooms }: { room: Room; rooms: readonly Room[] }) {
  const live = useLive((s) => s.rooms.find((l) => l.room === room.id));
  const anyLive = useLive((s) => s.rooms.length > 0);
  const here = room.id === thisRoomId();
  const others = rooms.filter((r) => r.id !== room.id);
  return (
    <div className="card col" style={{ gap: 10 }} data-room-card={room.id}>
      <div className="row" style={{ alignItems: 'center', gap: 8 }}>
        <span className={`dot sm ${live ? 'red' : 'grey'}`} aria-hidden="true" />
        <span className="muted small grow">{liveWords(live)}</span>
        {here ? (
          <span className="tag">This computer</span>
        ) : (
          <button type="button" className="small" onClick={() => goToRoom(room.id)}>
            Use this computer for it
          </button>
        )}
      </div>
      <TextField
        label="Name"
        value={room.name}
        commitOnBlur
        onChange={(name) => name.trim() && void change(room.id, { name: name.trim() })}
      />
      <Select
        label="Its services usually run"
        value={room.usual}
        options={[...USUAL]}
        onChange={(usual) => void change(room.id, { usual })}
      />
      <Field
        group
        label="Uses the same screens, speakers or lights as"
        hint="Going live in one then reminds you if the other is still live."
      >
        <div className="row wrap" style={{ gap: 14 }}>
          {others.map((r) => (
            <Check
              key={r.id}
              label={r.name}
              value={room.shares.includes(r.id) || r.shares.includes(room.id)}
              onChange={(on) => void share(room, r, on)}
            />
          ))}
        </div>
      </Field>
      {room.id !== MAIN_ROOM && (
        <div>
          <button
            type="button"
            className="small ghost danger"
            disabled={anyLive}
            title={anyLive ? 'Not while a room is live' : undefined}
            onClick={() => void remove(room)}
          >
            Remove
          </button>
        </div>
      )}
    </div>
  );
}

/** Settings → Rooms (design/39 §4), from the second room on. */
export function RoomsPage() {
  const rooms = useRooms();
  const anyLive = useLive((s) => s.rooms.length > 0 || s.state.mode === 'live');
  const [adding, setAdding] = useState(false);
  if (!rooms.length) return <FirstRoom />;
  return (
    <div className="col" style={{ gap: 12, maxWidth: 640 }} data-rooms-page>
      <h2>Rooms</h2>
      <span className="muted">
        Each room has its own screens, volume, speakers, lights and service. Songs, decks, playlists and looks
        are shared. Screens and sound of a room are set at its computer.
      </span>
      {rooms.map((r) => (
        <RoomCard key={r.id} room={r} rooms={rooms} />
      ))}
      <div>
        <button
          type="button"
          disabled={anyLive || rooms.length >= ROOMS_MAX}
          title={
            anyLive
              ? 'Not while a room is live'
              : rooms.length >= ROOMS_MAX
                ? `There can be ${ROOMS_MAX} rooms`
                : undefined
          }
          onClick={() => setAdding(true)}
        >
          Add a room…
        </button>
      </div>
      {adding && <AddRoom onClose={() => setAdding(false)} />}
    </div>
  );
}
