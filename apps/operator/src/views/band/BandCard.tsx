import {
  changesSince,
  changeText,
  chatMessage,
  dataOf,
  hasChords,
  newId,
  type Playlist,
  type Presentation,
  songOf,
  toldNow,
} from '@ordo/domain';
import { useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { bandUsed, lacksOfItem, lackText, songsOfItems } from '../../lib/bandPlan.ts';
import { useBand } from '../../state/band.ts';
import { useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { appUrl, copyText } from '../auth/links.ts';
import { openOf } from '../../lib/bandPlan.ts';
import { TakeOver } from './TakeOver.tsx';
import { AfterDialog } from './After.tsx';
import './band.css';

/** The set on the band's page. */
export const bandUrl = (plan?: string): string => {
  const u = new URL(appUrl('booth'), location.href);
  return new URL(`band/${plan ? `#set=${plan}` : ''}`, `${u.origin}${u.pathname}`).href;
};
export const dayOf = (iso: string | undefined): string | undefined =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })
    : undefined;

/**
 * What a plan is to the band (prd/16 NEWS-1 to NEWS-4): being planned or ready, what is missing, what they have not been
 * told, and the message for their own chat.
 */
export function BandCard({
  plan,
  saved,
  deck,
  onChange,
  onPick,
}: {
  plan: Playlist;
  saved: boolean;
  deck: (id: string) => Presentation | undefined;
  onChange: (fn: (p: Playlist) => Playlist) => void;
  onPick: (item: string) => void;
}) {
  const used = useLibrary((s) => bandUsed(s.data.presentations));
  const docs = useBand((s) => s.docs);
  const me = useSession((s) => s.me?.person?.name);
  const songs = useMemo(() => songsOfItems(plan.items, deck), [plan.items, deck]);
  const wrong = useMemo(() => {
    const n = new Map<string, number>();
    for (const d of docs) {
      const w = d.gone ? undefined : dataOf(d, 'wrong');
      if (w) n.set(w.song, (n.get(w.song) ?? 0) + 1);
    }
    return n;
  }, [docs]);
  const [message, setMessage] = useState<string>();
  const left = useBand((s) => s.left);
  const [settling, setSettling] = useState(false);
  const band = plan.band ?? {};
  const maybe = band.maybe ?? [];
  if ((!used && !band.ready && !maybe.length) || (!songs.size && !maybe.length)) return null;

  const tried = left.filter((l) => l.plan === plan.id).reduce((n, l) => n + openOf(l).length, 0);
  const lacks = plan.items.flatMap((it) => {
    const p = it.kind === 'presentation' ? deck(it.presentationId) : undefined;
    return p?.kind === 'song' ? lacksOfItem(it, p, wrong) : [];
  });
  const now = toldNow(plan, songs);
  const changes = band.told ? changesSince(band.told.songs, now) : [];
  const said = (more: object) => ({
    name: plan.name,
    day: dayOf(plan.serviceDate),
    link: bandUrl(plan.id),
    songs: now,
    ...more,
  });
  const told = { at: new Date().toISOString(), songs: now };
  const ready = () => {
    onChange((p) => ({
      ...p,
      band: { ...p.band, ready: { at: told.at, ...(me ? { by: me } : {}) }, wasReady: undefined, told },
    }));
    setMessage(chatMessage(said({})));
  };
  return (
    <div className="readiness col band-card" data-band-card={band.ready ? 'ready' : 'planned'}>
      <div className="row wrap" style={{ gap: 6, alignItems: 'center' }}>
        <b>The band</b>
        <span className={`tag xs ${band.ready ? 'green' : ''}`}>
          {band.ready ? 'Ready' : band.wasReady ? 'Being changed' : 'Being planned'}
        </span>
        <span className="spacer" />
        <a className="small" href={bandUrl(plan.id)} target="_blank" rel="noreferrer">
          See it as the band does
        </a>
      </div>
      {lacks.length > 0 && !band.ready && (
        <ul className="band-lacks" data-lacks={lacks.length}>
          {lacks.map((l) => (
            <li key={`${l.item} ${lackText(l)}`}>
              <button type="button" className="ghost small" onClick={() => onPick(l.item)}>
                {l.title}: {lackText(l)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {changes.length > 0 && (
        <details data-untold={changes.length}>
          <summary>
            {changes.length} {changes.length === 1 ? 'change' : 'changes'} the band has not been told about
          </summary>
          <ul className="band-lacks">
            {changes.map((c) => (
              <li key={`${c.k} ${c.item}`}>{changeText(c)}</li>
            ))}
          </ul>
        </details>
      )}
      <TakeOver plan={plan} />
      {tried > 0 && (
        <button type="button" className="small" data-tried={tried} onClick={() => setSettling(true)}>
          Practised, not kept: {tried}
        </button>
      )}
      {settling && <AfterDialog plan={plan.id} onClose={() => setSettling(false)} />}
      <div className="row wrap" style={{ gap: 6 }}>
        {!band.ready ? (
          <button type="button" className="small primary" onClick={ready} disabled={!songs.size}>
            Ready for the band
          </button>
        ) : (
          <>
            {changes.length > 0 && (
              <button
                type="button"
                className="small primary"
                onClick={() => {
                  setMessage(chatMessage(said({ changes })));
                  onChange((p) => ({ ...p, band: { ...p.band, told } }));
                }}
              >
                Tell the band
              </button>
            )}
            <button type="button" className="small" onClick={() => setMessage(chatMessage(said({})))}>
              The message
            </button>
            <button
              type="button"
              className="small"
              title="Copies stay, and say that the set is being changed"
              onClick={() =>
                onChange((p) => ({ ...p, band: { ...p.band, ready: undefined, wasReady: true } }))
              }
            >
              Not ready yet
            </button>
          </>
        )}
      </div>
      {maybe.length > 0 && (
        <div className="col" style={{ gap: 2 }} data-maybe>
          <span className="muted">Maybe: the band does not see these</span>
          {maybe.map((id) => {
            const p = deck(id);
            const s = p?.kind === 'song' ? songOf(p) : undefined;
            const without = (x: Playlist) => ({
              ...x,
              band: { ...x.band, maybe: (x.band?.maybe ?? []).filter((m) => m !== id) },
            });
            return (
              <span key={id} className="row" style={{ gap: 4 }}>
                <span className="grow ellipsis">
                  {p?.title ?? 'A song that is gone'}
                  {s?.key ? ` · ${s.key}` : ''}
                  {s && !hasChords(s) && !s.pdfs?.length ? ' · No chart' : ''}
                </span>
                {p && (
                  <button
                    type="button"
                    className="small"
                    onClick={() =>
                      onChange((x) => ({
                        ...without(x),
                        items: [...x.items, { id: newId(), kind: 'presentation', presentationId: id }],
                      }))
                    }
                  >
                    Into the set
                  </button>
                )}
                <button
                  type="button"
                  className="ghost icon-btn"
                  aria-label={`Not ${p?.title ?? 'this one'}`}
                  onClick={() => onChange(without)}
                >
                  <Icon name="close" size={11} />
                </button>
              </span>
            );
          })}
        </div>
      )}
      {message !== undefined && (
        <ChatMessage
          text={message}
          waits={!saved}
          missing={lacks.length}
          onClose={() => {
            setMessage(undefined);
          }}
        />
      )}
    </div>
  );
}

function ChatMessage(p: { text: string; waits: boolean; missing: number; onClose: () => void }) {
  const [text, setText] = useState(p.text);
  const [copied, setCopied] = useState<boolean>();
  return (
    <Dialog title="For the band’s chat" onClose={p.onClose} width={520}>
      <div className="col" style={{ gap: 10 }} data-chat-message>
        <p className="muted small">
          ordo sends nothing by itself. Paste this where the band talks; the link opens the set.
        </p>
        {p.missing > 0 && (
          <p className="band-warn small" role="note">
            {p.missing} {p.missing === 1 ? 'thing is' : 'things are'} still missing. They stay on the plan.
          </p>
        )}
        <textarea
          aria-label="Message"
          rows={Math.min(14, text.split('\n').length + 1)}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <div className="row" style={{ gap: 8, alignItems: 'center' }}>
          <button
            type="button"
            className="primary"
            onClick={() => void copyText(text).then((ok) => setCopied(ok))}
          >
            Copy
          </button>
          {copied !== undefined && (
            <span role="status">
              {copied ? 'Copied' : 'This browser does not copy. Select the text and copy it'}
            </span>
          )}
          <span className="spacer" />
          <button type="button" onClick={p.onClose}>
            Done
          </button>
        </div>
        {p.waits && <p className="muted small">The plan is not saved yet. The band sees it once it is.</p>}
      </div>
    </Dialog>
  );
}
