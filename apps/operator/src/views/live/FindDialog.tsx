import { type Presentation, shownBackground } from '@ordo/domain';
import { useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useMediaLookup } from '../../hooks.ts';
import { foundLine } from '../../lib/search.ts';
import { useSearch } from '../../services/search.ts';
import { showOnce } from '../../services/showOnce.ts';
import { useLibrary } from '../../state/library.ts';
import { SlideThumb } from './SlideThumb.tsx';

const NOT_LIVE = { live: false, armed: false };

/** Finds a song by its words and puts it on the screens over the item that is up (design/42 step 8). */
export function FindDialog({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<string>();
  const presentations = useLibrary((s) => s.data.presentations);
  const byId = useMemo(() => new Map(presentations.map((p) => [p.id, p])), [presentations]);
  const hits = useSearch(q.trim(), { kind: 'presentation', limit: 40 });
  const all: Presentation[] = q.trim()
    ? hits.flatMap((h) => {
        const p = byId.get(h.id);
        return p?.sections.some((s) => s.slides.length) ? [p] : [];
      })
    : [];
  const now = all.find((p) => p.id === picked) ?? all[0];

  const move = (by: number) => {
    const i = now ? all.indexOf(now) : -1;
    setPicked(all[Math.min(all.length - 1, Math.max(0, i + by))]?.id);
  };
  const show = (p: Presentation) => {
    showOnce(p.id);
    onClose();
  };

  return (
    <Dialog
      title="Find a song"
      width={860}
      onClose={onClose}
      footer={
        <>
          <span className="muted small grow">
            It goes on the screens now. After its last slide the service goes on where it is.
          </span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            data-find-show
            disabled={!now}
            onClick={() => now && show(now)}
          >
            Show it now
          </button>
        </>
      }
    >
      <input
        type="search"
        autoFocus
        className="find-box"
        placeholder="Words of a song"
        aria-label="Words of a song"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setPicked(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            move(e.key === 'ArrowDown' ? 1 : -1);
          } else if (e.key === 'Enter' && now) {
            e.preventDefault();
            show(now);
          }
        }}
      />
      <div className="find-both">
        <div className="find-list" role="listbox" aria-label="Found">
          {all.map((p) => (
            <button
              type="button"
              role="option"
              aria-selected={p === now}
              key={p.id}
              className={`find-hit${p === now ? ' on' : ''}`}
              data-find-hit={p.title}
              onClick={() => setPicked(p.id)}
              onDoubleClick={() => show(p)}
            >
              <Icon name={p.kind === 'song' ? 'music' : 'slides'} size={14} />
              <span className="col grow">
                <b className="ellipsis">{p.title}</b>
                <span className="muted small ellipsis">{foundLine(p, q)?.line}</span>
              </span>
            </button>
          ))}
          {q.trim() && !all.length && <div className="muted">Nothing found on this computer.</div>}
        </div>
        <div className="find-slides">{now && <Slides p={now} />}</div>
      </div>
    </Dialog>
  );
}

function Slides({ p }: { p: Presentation }) {
  const media = useMediaLookup();
  return (
    <div className="slide-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))' }}>
      {p.sections.flatMap((sec) =>
        sec.slides.map((s, i) => (
          <SlideThumb
            key={s.id}
            slide={s}
            presentationId={p.id}
            isSong={p.kind === 'song'}
            bgMediaId={shownBackground(p, s)}
            media={media}
            label={sec.label}
            number={i + 1}
            marks={NOT_LIVE}
            width={148}
          />
        )),
      )}
    </div>
  );
}
