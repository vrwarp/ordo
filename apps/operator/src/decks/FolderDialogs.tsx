import { api } from '@ordo/client';
import type { MoveEffect, MoveReq, ShareReq } from '@ordo/protocol';
import { type FormEvent, useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog.tsx';
import { teamOf } from '../lib/access.ts';
import { useLibrary } from '../state/library.ts';
import { makeFolder, moveTo, pathOf, refused } from './actions.ts';
import {
  deckAccess,
  folderAccess,
  isInside,
  marksOf,
  moveChoices,
  type Place,
  placeOfTeam,
  teamIn,
} from './deckList.ts';
import { looksAtBooth, openPlace, useHomeLists } from './homeStore.ts';
import { readTeam } from './teams.ts';
import { handsWords, playlistsUse, type Shared } from './shareRules.ts';

export function NewFolderDialog(props: { inside?: string; place?: Place; onClose: () => void }) {
  const lists = useHomeLists();
  const [name, setName] = useState('');
  // Made in Everyone's list, it is for everyone; made on a team's page it is the team's.
  const share: ShareReq['with'] | undefined =
    !props.inside && props.place === 'everyone' ? { kind: 'everyone' } : undefined;
  const team = props.inside ? undefined : teamIn(props.place);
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
    const f = await makeFolder(name.trim(), above?.id, shared ? share : undefined, team);
    setBusy(false);
    if (!f) return;
    openPlace(shared || above || team ? props.place : lists?.shelves[0]?.place, f.id);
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
            Make the folder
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
            Share it with everyone in Decks: they can open and change everything in it
          </label>
        )}
        <p className="muted small" style={{ margin: 0 }}>
          {others
            ? `Whoever has “${above.name}” can open this folder too.`
            : team
              ? `The folder will be ${place?.name ?? 'the team'}’s: everyone in it can open and change what is in it.`
              : shared
                ? 'You own the folder. Others can add decks to it.'
                : alone
                  ? 'Only you can open it, until you share it.'
                  : 'Everyone in Decks and Booth can open it.'}
        </p>
      </form>
    </Dialog>
  );
}

/**
 * Moves a deck or folder to another folder or another place, after saying whose it is then and who gains and loses by it
 * (design/35 §4).
 */
export function MoveDialog(props: {
  what: Shared;
  id: string;
  name: string;
  at?: Place;
  onClose: () => void;
}) {
  const { what, id, name, onClose } = props;
  const lists = useHomeLists();
  const from = useLibrary((s) =>
    what === 'deck'
      ? s.data.presentations.find((p) => p.id === id)?.folderId
      : s.data.folders.find((f) => f.id === id)?.parentId,
  );
  // In a folder this person may not see, or that is gone: "in no folder" is a move then too.
  const known = from !== undefined && !!lists?.folders.has(from);
  // The value of a choice: `place:<place>`, `folder:<id>`, or `out`: out of the folder of somebody else.
  const [to, setTo] = useState<string | undefined>(props.at && `place:${props.at}`);
  const [effect, setEffect] = useState<MoveEffect>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  const req: MoveReq | undefined =
    to === undefined
      ? undefined
      : to.startsWith('folder:')
        ? { folder: to.slice(7) }
        : to.startsWith('place:')
          ? { place: teamIn(to.slice(6) as Place) ?? 'mine' }
          : {};
  useEffect(() => {
    if (to === undefined) return;
    let late = false;
    setEffect(undefined);
    setFailed(undefined);
    const query = new URLSearchParams(
      to.startsWith('folder:')
        ? { folder: to.slice(7) }
        : to.startsWith('place:')
          ? { place: teamIn(to.slice(6) as Place) ?? 'mine' }
          : {},
    );
    api<MoveEffect>(`${pathOf(what, id)}/move?${query}`).then(
      (e) => !late && setEffect(e),
      (e) => !late && setFailed(refused(e, what)),
    );
    return () => {
      late = true;
    };
  }, [what, id, to]);
  const access = lists && (what === 'deck' ? deckAccess(lists, id) : folderAccess(lists, id));
  const lives = access && teamOf(access);
  // Whom to ask to move it out, by name.
  const [managers, setManagers] = useState<string[]>();
  const stays = access?.can === 'team' && lives !== 'booth' ? lives : undefined;
  useEffect(() => {
    if (stays)
      readTeam(stays).then(
        (t) => setManagers(t?.managers),
        () => undefined,
      );
  }, [stays]);
  if (!lists || !access) return null;
  const choices = moveChoices(lists, what, id).filter((c) => c.place !== 'booth' || !looksAtBooth());
  // One that others share, and that lives in none of the places here: only out of its folder.
  const outside = !access.mine && !lives;
  const everywhere = choices.some((c) => c.place === 'all');
  // Said, or a folder this person looks for is missing without a word.
  const closed = [
    ...new Map(
      lists.shelves
        .flatMap((s) => [...s.folders, ...(s.lent?.folders ?? [])])
        .filter((r) => r.access.can === 'view' && !(what === 'folder' && isInside(lists, r.folder.id, id)))
        .map((r) => [r.folder.id, r.folder.name]),
    ).values(),
  ].sort((a, b) => a.localeCompare(b));
  const nameAt = (): string | undefined => {
    if (!to) return undefined;
    if (to.startsWith('folder:')) return `“${lists.folders.get(to.slice(7))?.name ?? ''}”`;
    return to === 'out' ? undefined : choices.find((c) => `place:${c.place}` === to)?.name;
  };
  const move = async () => {
    if (!req || busy) return;
    setBusy(true);
    const ok = await moveTo(what, id, everywhere && to?.startsWith('place:') ? {} : req, name, nameAt());
    setBusy(false);
    if (ok) onClose();
  };
  const row = (value: string, label: string, depth: number, here: boolean, top = false) => (
    <label
      key={value}
      className={`move-to${top ? ' move-top' : ''}`}
      style={{ paddingInlineStart: 10 + depth * 20 }}
    >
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
      {here && <span className="muted small">it is here</span>}
    </label>
  );
  const isHere = (place: Place) =>
    from === undefined &&
    (place === 'mine' ? !!access.mine : place === 'all' || (!!lives && place === placeOfTeam(lives)));
  const hands = effect ? handsWords(effect, what) : [];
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
        <div className="move-list" role="radiogroup" aria-label="Where to">
          {outside && row('out', 'Not in a folder', 0, from === undefined)}
          {choices.map((c) => (
            <div key={c.place} data-move-place={c.place}>
              {c.top ? (
                row(
                  everywhere ? 'out' : `place:${c.place}`,
                  everywhere ? 'Not in a folder' : c.name,
                  0,
                  isHere(c.place),
                  !everywhere,
                )
              ) : (
                <h4>{c.name}</h4>
              )}
              {c.rows.map((r) =>
                row(
                  `folder:${r.folder.id}`,
                  r.folder.name,
                  r.depth + (c.top && !everywhere ? 1 : 0),
                  r.folder.id === from,
                ),
              )}
            </div>
          ))}
        </div>
        {lives && access.can === 'team' && (
          <span className="muted small" data-move-stays>
            To use it elsewhere, make a copy.{' '}
            {managers?.length
              ? `${managers.join(' or ')} can move it.`
              : lives === 'booth'
                ? 'An admin can move it.'
                : `A manager of ${access.owner?.name ?? 'the team'} can move it.`}
          </span>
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
          <span className="muted">It is in a folder that is not shared with you.</span>
        )}
        <div className="move-effect" aria-live="polite" data-move-effect>
          {failed ? (
            <span className="error-text">{failed}</span>
          ) : to === undefined ? (
            <span className="muted">
              Choose a place. You see who will own it, and who gains and loses access, before it moves.
            </span>
          ) : !effect ? (
            <span className="muted">Looking who has it there…</span>
          ) : hands.length || effect.gains.length || effect.loses.length ? (
            <>
              {hands.map((w, i) => (i ? <div key={w}>{w}</div> : <b key={w}>{w}</b>))}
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
