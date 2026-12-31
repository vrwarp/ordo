import { api } from '@ordo/client';
import {
  type Media,
  type Playlist,
  type PlaylistItem,
  type Presentation,
  type ResolvedPlaylist,
  decksOf,
} from '@ordo/domain';
import { shownBackground } from '@ordo/domain';
import type { PastService, PlaylistRestoreRes } from '@ordo/protocol';
import { useEffect, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { itemTitle } from '../../lib/playlistItems.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { AfterDialog, PlayedDialog } from '../band/After.tsx';
import { SlideThumb } from '../live/SlideThumb.tsx';

const NOT_LIVE = { live: false, armed: false };
const day = (at: number) =>
  new Date(at).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
const time = (at: number) =>
  new Date(at).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** What is said of a service in the list: when it ran, and where. */
export function whenRun(s: Pick<PastService, 'startedAt' | 'endedAt' | 'room'>): string {
  return [s.room, `${time(s.startedAt)} – ${s.endedAt === undefined ? 'now' : time(s.endedAt)}`]
    .filter(Boolean)
    .join(' · ');
}

/** The services that were run in the last year, each as it was, and a new playlist from one (design/39 step 3). */
export function PastServices({ onClose, onMade }: { onClose(): void; onMade(p: Playlist): void }) {
  const [list, setList] = useState<PastService[]>();
  const [failed, setFailed] = useState<string>();
  const [open, setOpen] = useState<PastService>();
  const [more, setMore] = useState<'different' | 'played'>();
  const band = useLibrary((s) => s.data.presentations.some((p) => p.kind === 'song'));
  useEffect(() => {
    api<PastService[]>('/services').then(setList, (e) => setFailed(errorText(e)));
  }, []);
  if (more === 'different') return <AfterDialog onClose={() => setMore(undefined)} />;
  if (more === 'played') return <PlayedDialog onClose={() => setMore(undefined)} />;
  if (open)
    return <OneService of={open} onBack={() => setOpen(undefined)} onClose={onClose} onMade={onMade} />;
  return (
    <Dialog
      title="Past services"
      onClose={onClose}
      width={560}
      footer={
        band && (
          <>
            <button type="button" onClick={() => setMore('different')}>
              What was different…
            </button>
            <button type="button" onClick={() => setMore('played')}>
              Songs played, for CCLI…
            </button>
          </>
        )
      }
    >
      {failed && <div className="banner red">{failed}</div>}
      {!list && !failed && <span className="muted">Loading…</span>}
      {list?.length === 0 && (
        <span className="muted">Services appear here after you go live. They are kept for a year.</span>
      )}
      <div className="col" style={{ gap: 6 }}>
        {list?.map((s) => (
          <button
            key={s.id}
            type="button"
            className="room-row"
            data-past-service={s.name}
            onClick={() => setOpen(s)}
          >
            <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
              <b className="ellipsis">{s.name}</b>
              <span className="muted small ellipsis">
                {day(s.startedAt)} · {whenRun(s)}
              </span>
            </span>
            <Icon name="chevronRight" size={12} />
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function OneService({
  of,
  onBack,
  onClose,
  onMade,
}: {
  of: PastService;
  onBack(): void;
  onClose(): void;
  onMade(p: Playlist): void;
}) {
  const [copy, setCopy] = useState<ResolvedPlaylist>();
  const [failed, setFailed] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<ResolvedPlaylist>(`/services/${encodeURIComponent(of.id)}`).then(setCopy, (e) =>
      setFailed(errorText(e)),
    );
  }, [of.id]);
  const media = useMemo(
    () =>
      (id: string): Media | undefined =>
        copy?.media[id],
    [copy],
  );
  const make = async (asItWas: boolean) => {
    setBusy(true);
    try {
      const { playlist, leftOut } = await api<PlaylistRestoreRes>(
        `/services/${encodeURIComponent(of.id)}/playlist`,
        { method: 'POST', json: { asItWas } },
      );
      upsertLocal('playlists', playlist);
      toast(
        leftOut
          ? `“${playlist.name}” is made, without ${leftOut === 1 ? 'one item that is' : `${leftOut} items that are`} gone.`
          : `“${playlist.name}” is made.`,
        'ok',
      );
      onMade(playlist);
      onClose();
    } catch (e) {
      toast(`Could not make the playlist: ${errorText(e)}`, 'error', 8000);
      setBusy(false);
    }
  };
  return (
    <Dialog
      title={`${of.name} · ${day(of.startedAt)}`}
      onClose={onClose}
      width={980}
      footer={
        <>
          <button type="button" className="ghost" onClick={onBack}>
            All services
          </button>
          <span className="spacer" />
          <button
            type="button"
            disabled={!copy || busy}
            title="The same items, with the words and slides as they are in the library now"
            onClick={() => void make(false)}
          >
            New playlist with today’s slides
          </button>
          <button
            type="button"
            className="primary"
            disabled={!copy || busy}
            title="Decks that were changed or deleted since are made again beside today’s"
            onClick={() => void make(true)}
          >
            New playlist with these slides
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        {whenRun(of)}. These are its slides as they were then, with what was fixed during the service.
      </p>
      {failed && <div className="banner red">{failed}</div>}
      {!copy && !failed && <span className="muted">Loading…</span>}
      <div className="col" style={{ gap: 14, maxHeight: '58vh', overflow: 'auto' }}>
        {copy?.playlist.items.map((it) => (
          <ItemAsItWas key={it.id} item={it} decks={copy.presentations} media={media} />
        ))}
      </div>
    </Dialog>
  );
}

function ItemAsItWas({
  item,
  decks,
  media,
}: {
  item: PlaylistItem;
  decks: Readonly<Record<string, Presentation>>;
  media: (id: string) => Media | undefined;
}) {
  const title = itemTitle(item, { presentation: (id) => decks[id], media });
  const shown = item.kind === 'media' ? media(item.mediaId) : undefined;
  return (
    <section className="col" style={{ gap: 6 }} data-past-item={title}>
      <b>{title}</b>
      <div className="slide-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))' }}>
        {decksOf(item).flatMap((use) => {
          const p = decks[use.presentationId];
          return (p?.sections ?? []).flatMap((sec) =>
            sec.slides.map((s, i) => (
              <SlideThumb
                key={s.id}
                slide={s}
                presentationId={use.presentationId}
                isSong={p?.kind === 'song'}
                bgMediaId={shownBackground(
                  { sections: p?.sections, backgroundMediaId: use.backgroundMediaId ?? p?.backgroundMediaId },
                  s,
                )}
                media={media}
                label={sec.label}
                number={i + 1}
                marks={NOT_LIVE}
                width={148}
              />
            )),
          );
        })}
        {shown && (
          <SlideThumb
            bgMediaId={shown.id}
            media={media}
            isSong={false}
            label={shown.name}
            marks={NOT_LIVE}
            width={148}
          />
        )}
      </div>
    </section>
  );
}
