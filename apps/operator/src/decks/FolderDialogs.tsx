import { api } from '@ordo/client';
import type { MoveEffect, ShareReq } from '@ordo/protocol';
import { type FormEvent, useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog.tsx';
import { mayEdit } from '../lib/access.ts';
import { useLibrary } from '../state/library.ts';
import { makeFolder, moveTo, pathOf, refused } from './actions.ts';
import { folderAccess, folderChoices, isInside, marksOf, type Place } from './deckList.ts';
import { openPlace, useHomeLists } from './homeStore.ts';
import { playlistsUse, type Shared } from './shareRules.ts';

/** Whom a folder made in a place is meant for: a team's list and Everyone's make one that they have too. */
const shareOf = (place: Place | undefined): ShareReq['with'] | undefined =>
  place === 'everyone'
    ? { kind: 'everyone' }
    : place === 'booth'
      ? { kind: 'booth' }
      : place?.startsWith('team:')
        ? { kind: 'team', id: place.slice(5) }
        : undefined;

export function NewFolderDialog(props: { inside?: string; place?: Place; onClose: () => void }) {
  const lists = useHomeLists();
  const [name, setName] = useState('');
  const share = props.inside ? undefined : shareOf(props.place);
  const [shared, setShared] = useState(!!share);
  const [busy, setBusy] = useState(false);
  const above = props.inside ? lists?.folders.get(props.inside) : undefined;
  const place = lists?.shelves.find((s) => s.place === props.place);
  const alone = !lists || lists.shelves[0]!.place === 'mine';
  const others = !!above && !!lists && !marksOf(folderAccess(lists, above.id)).includes('private');
  const make = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    const f = await makeFolder(name.trim(), above?.id, shared ? share : undefined);
    setBusy(false);
    if (!f) return;
    openPlace(shared || above ? props.place : lists?.shelves[0]?.place, f.id);
    props.onClose();
  };
  return (
    <Dialog
      title={above ? `New folder in “${above.name}”` : 'New folder'}
      onClose={props.onClose}
      width={440}
      footer={
        <>
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="submit" form="new-folder" className="primary" disabled={!name.trim() || busy}>
            Create folder
          </button>
        </>
      }
    >
      <form id="new-folder" className="col" onSubmit={(e) => void make(e)}>
        <label className="field">
          <span>Name</span>
          <input
            type="text"
            autoFocus
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {share && (
          <label className="check">
            <input type="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Share with {place?.place === 'everyone' ? 'everyone in Decks' : place?.name}: they can open and
            edit everything in it
          </label>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          {others
            ? `Anyone with access to “${above.name}” can open this folder too.`
            : shared
              ? 'You own the folder. Others can add decks to it.'
              : alone
                ? 'Only you can open it until you share it.'
                : 'Everyone in Decks and Booth can open it.'}
        </p>
      </form>
    </Dialog>
  );
}

/** Moves a deck or folder into a folder, after saying who gains and who loses by it (design/34 §4.2). */
export function MoveDialog(props: { what: Shared; id: string; name: string; onClose: () => void }) {
  const { what, id, name, onClose } = props;
  const lists = useHomeLists();
  const from = useLibrary((s) =>
    what === 'deck'
      ? s.data.presentations.find((p) => p.id === id)?.folderId
      : s.data.folders.find((f) => f.id === id)?.parentId,
  );
  // In a folder this person may not see, or that is gone: "in no folder" is a move then too.
  const known = from !== undefined && !!lists?.folders.has(from);
  const [to, setTo] = useState<string | null>();
  const [effect, setEffect] = useState<MoveEffect>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (to === undefined) return;
    let late = false;
    setEffect(undefined);
    setFailed(undefined);
    api<MoveEffect>(`${pathOf(what, id)}/move?to=${encodeURIComponent(to ?? '')}`).then(
      (e) => !late && setEffect(e),
      (e) => !late && setFailed(refused(e, what)),
    );
    return () => {
      late = true;
    };
  }, [what, id, to]);
  if (!lists) return null;
  const choices = folderChoices(lists)
    .map((s) => ({
      ...s,
      rows: what === 'folder' ? s.rows.filter((r) => !isInside(lists, r.folder.id, id)) : s.rows,
    }))
    .filter((s) => s.rows.length);
  // Said, or somebody looks for the folder in vain.
  const closed = [...lists.folders.values()]
    .filter((f) => !mayEdit(folderAccess(lists, f.id)) && f.id !== from)
    .map((f) => f.name)
    .sort((a, b) => a.localeCompare(b));
  const move = async () => {
    if (to === undefined || busy) return;
    setBusy(true);
    const ok = await moveTo(what, id, to ?? undefined);
    setBusy(false);
    if (ok) onClose();
  };
  const row = (value: string | null, label: string, depth: number, here: boolean) => (
    <label key={value ?? ''} className="move-to" style={{ paddingInlineStart: 10 + depth * 20 }}>
      <input
        type="radio"
        name="move-to"
        checked={to === value}
        disabled={here}
        onChange={() => setTo(value)}
      />
      <span className="ellipsis" title={label}>
        {label}
      </span>
      {here && <span className="muted small">Current folder</span>}
    </label>
  );
  return (
    <Dialog
      title={`Move “${name}”`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!effect || busy} onClick={() => void move()}>
            Move
          </button>
        </>
      }
    >
      <div className="col">
        <div className="move-list" role="radiogroup" aria-label="Destination folder">
          {row(null, 'Not in a folder', 0, from === undefined)}
          {choices.map((s) => (
            <div key={s.place}>
              <h4>{s.place}</h4>
              {s.rows.map((r) => row(r.folder.id, r.folder.name, r.depth, r.folder.id === from))}
            </div>
          ))}
        </div>
        {!choices.length && (
          <span className="muted">There’s no other folder you can move it into. Create one first.</span>
        )}
        {closed.length > 0 && (
          <span className="muted small" data-move-closed>
            {closed.length === 1
              ? 'Not offered, as you can only view it'
              : 'Not offered, as you can only view them'}
            {': '}
            {closed.map((n) => `“${n}”`).join(', ')}
          </span>
        )}
        {from !== undefined && !known && (
          <span className="muted">It’s in a folder that isn’t shared with you.</span>
        )}
        <div className="move-effect" aria-live="polite" data-move-effect>
          {failed ? (
            <span className="error-text">{failed}</span>
          ) : to === undefined ? (
            <span className="muted">
              Choose a destination. You’ll see who gains or loses access before moving it.
            </span>
          ) : !effect ? (
            <span className="muted">Checking who has access there…</span>
          ) : effect.gains.length || effect.loses.length ? (
            <>
              {effect.gains.length > 0 && (
                <div>
                  <b>Who gains access:</b> {effect.gains.join(', ')}
                </div>
              )}
              {effect.loses.length > 0 && (
                <div>
                  <b>Who loses access:</b> {effect.loses.join(', ')}
                </div>
              )}
              {!!effect.playlists && <div>{playlistsUse(effect.playlists, what)}</div>}
            </>
          ) : (
            <span>Nobody gains or loses access.</span>
          )}
        </div>
      </div>
    </Dialog>
  );
}
