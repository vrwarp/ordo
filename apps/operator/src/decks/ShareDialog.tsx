import { api } from '@ordo/client';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { Dialog } from '../components/Dialog.tsx';
import { useLibrary } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
import { savedDeck } from './download.ts';
import { sharedUrl } from './route.ts';

/** Links to one deck for people without a PIN (ADR 0022). */
type Link = {
  id: string;
  can: 'view' | 'comment';
  notes: boolean;
  createdAt: string;
  expiresAt: string;
  comments: number;
};

const useShare = create<{ id?: string }>(() => ({}));
export const shareDeck = (id: string): void => useShare.setState({ id });

export function ShareHost() {
  const id = useShare((s) => s.id);
  return id ? <ShareDialog key={id} id={id} onClose={() => useShare.setState({ id: undefined })} /> : null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
/** Whether other people's devices can open this address at all. */
const onlyHere = () => /^(localhost|127\.|\[::1\])|\.localhost$/.test(location.hostname);

function ShareDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const title = useLibrary((s) => s.data.presentations.find((p) => p.id === id)?.title ?? '');
  const at = `/presentations/${encodeURIComponent(id)}/links`;
  const [links, setLinks] = useState<Link[]>();
  const [can, setCan] = useState<Link['can']>('comment');
  const [notes, setNotes] = useState(false);
  const [days, setDays] = useState(14);
  const [made, setMade] = useState<{ id: string; url: string }>();
  useEffect(() => {
    api<Link[]>(at).then(setLinks, (e) => toast(`Links could not be read: ${errorText(e)}`, 'error'));
  }, [at]);
  const make = async () => {
    // The link shows the saved deck: what is on screen now goes first.
    if (!(await savedDeck(id))) return;
    try {
      const { secret, ...l } = await api<Link & { secret: string }>(at, {
        method: 'POST',
        json: { can, notes, days },
      });
      setLinks((v) => [...(v ?? []), l]);
      setMade({ id: l.id, url: sharedUrl(l.id, secret) });
    } catch (e) {
      toast(`The link was not made: ${errorText(e)}`, 'error');
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made!.url);
      toast('Link copied.', 'ok');
    } catch {
      toast('Select the link and copy it.', 'warn');
    }
  };
  const end = async (l: Link, comments = false) => {
    try {
      await api(`${at}/${encodeURIComponent(l.id)}${comments ? '?comments=1' : ''}`, { method: 'DELETE' });
      setLinks((v) => v?.filter((x) => x.id !== l.id));
      if (made?.id === l.id) setMade(undefined);
    } catch (e) {
      toast(`The link still works: ${errorText(e)}`, 'error');
    }
  };
  return (
    <Dialog title={`Share “${title}”`} onClose={onClose} width={520}>
      <p className="muted" style={{ marginTop: 0 }}>
        Anyone with the link sees this deck and nothing else, without a PIN. Hidden slides are never shown.
      </p>
      {onlyHere() && (
        <div className="banner amber">
          This address works on this computer only. Open Decks at its church address to share a link.
        </div>
      )}
      <div className="col">
        <label className="field">
          <span>They can</span>
          <select value={can} onChange={(e) => setCan(e.target.value as Link['can'])}>
            <option value="comment">look and comment, and read the other comments</option>
            <option value="view">only look</option>
          </select>
        </label>
        <label className="field">
          <span>It ends after</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={1}>1 day</option>
            <option value={7}>1 week</option>
            <option value={14}>2 weeks</option>
            <option value={30}>30 days</option>
            <option value={90}>90 days</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} />
          Show the speaker notes too
        </label>
        <button type="button" className="primary" onClick={() => void make()}>
          Make a link
        </button>
      </div>
      {made && (
        <div className="card col" data-new-link>
          <b>Copy it now: it is not shown again</b>
          <div className="row">
            <input
              readOnly
              aria-label="The link"
              className="grow"
              value={made.url}
              onFocus={(e) => e.target.select()}
            />
            <button type="button" onClick={() => void copy()}>
              Copy
            </button>
          </div>
        </div>
      )}
      {!!links?.length && (
        <div className="col" data-links>
          <b>Links that work now</b>
          {links.map((l) => (
            <div key={l.id} className="row">
              <span className="grow">
                {l.can === 'comment' ? 'Look and comment' : 'Only look'}
                {l.notes ? ', with notes' : ''}, made {day(l.createdAt)}, ends {day(l.expiresAt)}
              </span>
              <button type="button" className="small danger" onClick={() => void end(l)}>
                End it
              </button>
              {l.comments > 0 && (
                <button type="button" className="small danger" onClick={() => void end(l, true)}>
                  End it and delete its {l.comments} comment{l.comments === 1 ? '' : 's'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
