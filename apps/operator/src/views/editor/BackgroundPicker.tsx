import { fileUrl } from '@ordo/client';
import type { Media } from '@ordo/domain';
import { type ReactNode, useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { DialogHost } from '../../components/DialogHost.tsx';
import { Icon } from '../../components/Icons.tsx';
import { lazyPart } from '../../components/lazyPart.tsx';
import { movesNote } from '../../lib/generated.ts';
import { filesForKinds, kindsText, mediaAccept } from '../../lib/mediaKinds.ts';
import { isPresentationPicture, setAside } from '../../lib/mediaUse.ts';
import { chunk } from '../../pages.ts';
import { addToSharedMedia } from '../../services/sharedMedia.ts';
import { svgNote, tileHash } from '../../services/thumbs.ts';
import { useLibrary } from '../../state/library.ts';
import { thisApp, useSession } from '../../state/session.ts';
import { toast } from '../../state/toasts.ts';
import { DropZone, MEDIA_ACCEPT, SlideImages, uploadFiles, UploadProgress } from '../library/mediaShared.tsx';
import { useEditor } from './editorStore.ts';
import { MEDIA_TABS, type MediaTab, mediaTabOf, mediaTabs, namesIn } from './mediaTabs.ts';

/** The scenes and their thumbnails (design/32), loaded with the tab that shows them. */
// Not React.lazy: one that cannot be loaded, as the hub is away, would take the page with it (design/28 §17).
const GeneratedScenes = lazyPart(
  'generated-scenes',
  () => import('./GeneratedScenes.tsx'),
  (m) => m.default,
  { loading: <span className="muted">Loading…</span> },
);
const MIXER = chunk('./GeneratedMixer.tsx', () => import('./GeneratedMixer.tsx').then((m) => m.default));

/** What a media item that is not ready says beside its name. */
const NOT_READY: Record<Exclude<Media['state'], 'ready'>, string> = {
  uploaded: 'Still processing',
  processing: 'Still processing',
  failed: 'Could not be processed',
};

/**
 * Why a media item cannot be chosen yet in a picker that needs its size (`needsSize`: 'Replace' and the
 * background replace crop the new picture to the box from its width and height, so one the hub has not read
 * yet would be stretched): undefined when it can be.
 */
export function notChoosable(
  m: Pick<Media, 'state' | 'width' | 'height'>,
  needsSize: boolean,
): string | undefined {
  if (!needsSize) return undefined;
  if (m.state === 'failed') return 'This file couldn’t be processed.';
  if (!(m.width && m.width > 0 && m.height && m.height > 0))
    return 'Still processing. You can choose it once it’s ready.';
  return undefined;
}

/**
 * Pick a media item (backgrounds first) with poster thumbnails; upload new ones inline (prd/05). With `kinds`
 * it lists, opens and uploads only those kinds: an image picker takes images only (design/27 §11 item 6).
 * With `needsSize` an item whose size is not known yet (just uploaded, still processing) is listed but cannot
 * be chosen until it is (`notChoosable`). Each thumbnail is a button named by the media name. Where a background
 * is picked and the venue uses generated backgrounds (`settings.motion.enabled`), they are a tab of their own. In Decks the
 * pictures of imported presentations are set aside, as in Booth's Media tab, except those the open deck shows.
 */
export function MediaPickerDialog(props: {
  title: string;
  onPick: (m: Media) => void;
  onClose: () => void;
  kinds?: Media['kind'][];
  backgroundsFirst?: boolean;
  needsSize?: boolean;
  /** Said above the list. */
  note?: ReactNode;
}) {
  const media = useLibrary((s) => s.data.media);
  // With accounts: the shared media, this person's own, and what others put into the open deck.
  const access = useLibrary((s) => s.data.access?.media);
  const person = useSession((s) => !!(s.me?.person ?? s.offlinePerson));
  const deck = useEditor((s) => s.draft);
  const decks = thisApp() === 'decks';
  const inDeck = useMemo(() => (access || decks ? namesIn(deck) : new Set<string>()), [access, decks, deck]);
  const tabs = access ? mediaTabs(media, access, thisApp(), person, inDeck) : [];
  const [chosenTab, setTab] = useState<MediaTab>('shared');
  const tab = tabs.includes(chosenTab) ? chosenTab : 'shared';
  const motion = useLibrary((s) => s.data.settings.motion);
  const [q, setQ] = useState('');
  const [slideImages, setSlideImages] = useState(false);
  const hasSlideImages =
    decks && media.some((m) => isPresentationPicture(m) && (!props.kinds || props.kinds.includes(m.kind)));
  const [all, setAll] = useState(!props.backgroundsFirst);
  const [kindFilter, setKindFilter] = useState<'all' | 'image' | 'video' | 'generated'>('all');
  const showKindTabs = !props.kinds || props.kinds.length > 1;
  const canGenerate =
    motion?.enabled === true && !!props.backgroundsFirst && (!props.kinds || props.kinds.includes('image'));
  const generated = canGenerate && kindFilter === 'generated';
  const matches = useMemo(
    () =>
      media.filter(
        (m) =>
          // A countdown is inserted, never chosen as a picture (design/38).
          !m.countdown &&
          (!props.kinds || props.kinds.includes(m.kind)) &&
          (!showKindTabs || kindFilter === 'all' || m.kind === kindFilter) &&
          (all || m.isBackground) &&
          (!access ||
            (mediaTabOf(access[m.id], thisApp()) === tab && (tab !== 'deck' || inDeck.has(m.id)))) &&
          (!q || m.name.toLowerCase().includes(q.toLowerCase())),
      ),
    [media, q, all, props.kinds, showKindTabs, kindFilter, access, tab, inDeck],
  );
  const { shown: list, aside } = useMemo(
    () => setAside(matches, !decks || slideImages, inDeck),
    [matches, decks, slideImages, inDeck],
  );
  return (
    <Dialog title={props.title} onClose={props.onClose} width={900}>
      <div className="col">
        {props.note}
        {tabs.length > 1 && !generated && (
          <div
            className="ed-seg-bar"
            role="group"
            aria-label="Whose media"
            style={{ alignSelf: 'flex-start' }}
            data-media-tabs
          >
            {tabs.map((t) => (
              <button
                key={t}
                type="button"
                className={`small${tab === t ? ' on' : ''}`}
                aria-pressed={tab === t}
                onClick={() => setTab(t)}
              >
                {MEDIA_TABS[t]}
              </button>
            ))}
          </div>
        )}
        <div className="row wrap">
          <input
            className="grow"
            placeholder="Search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            autoFocus
          />
          {showKindTabs && (
            <div className="ed-seg-bar" role="group" aria-label="Filter media type">
              {(
                [
                  ['all', 'All'],
                  ['image', 'Images'],
                  ['video', 'Videos'],
                  ...(canGenerate ? [['generated', 'Generated'] as const] : []),
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={`small${kindFilter === k ? ' on' : ''}`}
                  onClick={() => setKindFilter(k)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {props.backgroundsFirst && !generated && (
            <label className="check">
              <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} /> Show all
              media
            </label>
          )}
          {hasSlideImages && !generated && <SlideImages on={slideImages} onChange={setSlideImages} />}
        </div>
        {generated ? (
          <GeneratedScenes q={q} onPick={props.onPick} />
        ) : (
          <>
            <DropZone
              accept={props.kinds ? mediaAccept(props.kinds) : MEDIA_ACCEPT}
              label={
                !props.kinds || props.kinds.includes('video')
                  ? 'Drop files to upload (they appear below; videos are usable once processed)'
                  : `Drop ${kindsText(props.kinds)} to upload (they appear below)`
              }
              onFiles={(f) => {
                const { ok, rejected } = props.kinds
                  ? filesForKinds(f, props.kinds)
                  : { ok: f, rejected: [] };
                if (rejected.length && props.kinds)
                  toast(
                    `Only ${kindsText(props.kinds)} can be chosen here: ${rejected.map((x) => x.name).join(', ')} ${rejected.length === 1 ? 'was' : 'were'} not uploaded.`,
                    'warn',
                    8000,
                  );
                if (!ok.length) return;
                void uploadFiles(ok, { isBackground: !!props.backgroundsFirst });
                // Shown where they land: what a person uploads in Decks is theirs, in Booth it is the church's.
                setTab(thisApp() === 'decks' ? 'mine' : 'shared');
              }}
            />
            <UploadProgress />
            {/* A search never passes over them without a word. */}
            {aside.length > 0 && (!!q || !list.length) && (
              <div className="row" data-slide-images-aside>
                <span className="muted">
                  {aside.length === 1
                    ? `1 slide image from an imported presentation ${q ? 'also matches' : 'is hidden'}.`
                    : `${aside.length} slide images from imported presentations ${q ? 'also match' : 'are hidden'}.`}
                </span>
                <button type="button" className="small" onClick={() => setSlideImages(true)}>
                  Show
                </button>
              </div>
            )}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))',
                // Rows keep their pictures' height and the list scrolls: Firefox squashes `auto` rows to fit maxHeight.
                gridAutoRows: 'max-content',
                gap: 8,
                maxHeight: 460,
                overflow: 'auto',
              }}
            >
              {list.map((m) => {
                const h = tileHash(m);
                const note = svgNote(m) ?? movesNote(m, motion);
                const blocked = notChoosable(m, !!props.needsSize);
                const pick = (
                  <button
                    key={m.id}
                    type="button"
                    className="thumb"
                    style={THUMB_BUTTON}
                    disabled={!!blocked}
                    data-svg-note={svgNote(m) ? '' : undefined}
                    aria-label={m.state === 'ready' ? m.name : `${m.name} (${NOT_READY[m.state]})`}
                    title={blocked ? `${m.name}: ${blocked}` : note ? `${m.name}. ${note}` : m.name}
                    onClick={() => props.onPick(m)}
                  >
                    <div
                      className="img"
                      style={{
                        backgroundImage: h
                          ? `url(${fileUrl(h)})`
                          : m.kind === 'video'
                            ? 'linear-gradient(135deg, #1e1b4b 0%, #0f766e 100%)'
                            : undefined,
                        position: 'relative',
                      }}
                    >
                      {m.kind === 'video' && (
                        <span className="ed-video-badge">
                          <Icon name="video" size={11} /> Video
                        </span>
                      )}
                      {m.generated && (
                        <span className="ed-video-badge" data-generated-note>
                          {motion?.enabled && motion.moving ? 'Generated · moves' : 'Generated · still'}
                        </span>
                      )}
                    </div>
                    <div className="cap">
                      <span className="ellipsis grow">{m.name}</span>
                      {m.state !== 'ready' && <span className="tag amber">{NOT_READY[m.state]}</span>}
                    </div>
                  </button>
                );
                if (tab !== 'mine' || access?.[m.id]?.can !== 'own') return pick;
                return (
                  <div key={m.id} className="col" style={{ gap: 4 }}>
                    {pick}
                    <button
                      type="button"
                      className="small ghost"
                      aria-label={`Add ${m.name} to shared media`}
                      onClick={() => void addToSharedMedia(m)}
                    >
                      Add to shared media
                    </button>
                  </div>
                );
              })}
            </div>
            {!list.length && !(q && aside.length) && (
              <span className="muted">
                {q
                  ? 'Nothing found'
                  : tab === 'mine' && all
                    ? 'Nothing of yours here yet. Media you add to your decks appears here.'
                    : all
                      ? 'Nothing to choose from yet. Add a file above.'
                      : 'No backgrounds yet. Add a file above, or show all media.'}
              </span>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

/** A thumbnail as a button: the thumbnail's own look (styles.css `.thumb`), not a button's padding and height. */
const THUMB_BUTTON = {
  display: 'block',
  width: '100%',
  padding: 0,
  minHeight: 0,
  textAlign: 'left',
  font: 'inherit',
  color: 'inherit',
} as const;

export function BackgroundPicker(props: {
  value?: string;
  onChange: (id: string | undefined) => void;
  disabled?: boolean;
  /** The dialog's title for a picture that is no background (a logo): uploads there are not marked as one. */
  title?: string;
}) {
  const media = useLibrary((s) => s.data.media);
  const canAdjust = useLibrary((s) => s.data.settings.motion?.enabled === true);
  const [open, setOpen] = useState<'list' | 'mixer'>();
  const m = props.value ? media.find((x) => x.id === props.value) : undefined;
  const h = tileHash(m);
  return (
    // In a narrow panel (the plan's Item options) the name and the buttons go below the picture.
    <div className="row" style={{ flexWrap: 'wrap' }}>
      <div
        style={{
          flex: 'none',
          width: 96,
          height: 54,
          borderRadius: 4,
          border: '1px solid var(--line)',
          background: h ? `#000 center/cover url(${fileUrl(h)})` : '#000',
        }}
      />
      <span className="grow col" style={{ gap: 2, minWidth: 'min(100%, 96px)' }}>
        <span className="ellipsis small">{m ? m.name : props.value ? 'Missing media' : 'None'}</span>
        {m?.generated && canAdjust && (
          <button
            type="button"
            className="small"
            style={{ alignSelf: 'flex-start' }}
            disabled={props.disabled}
            onClick={() => setOpen('mixer')}
          >
            Adjust
          </button>
        )}
      </span>
      <button type="button" className="small" disabled={props.disabled} onClick={() => setOpen('list')}>
        {props.value ? 'Replace…' : 'Choose…'}
      </button>
      {props.value && (
        <button
          type="button"
          className="small"
          disabled={props.disabled}
          onClick={() => props.onChange(undefined)}
        >
          None
        </button>
      )}
      {open === 'list' && (
        <MediaPickerDialog
          title={props.title ?? 'Choose a background'}
          kinds={['video', 'image']}
          backgroundsFirst={!props.title}
          onClose={() => setOpen(undefined)}
          onPick={(x) => {
            props.onChange(x.id);
            setOpen(undefined);
          }}
        />
      )}
      {open === 'mixer' && m?.generated && (
        <DialogHost
          chunk={MIXER}
          props={{
            start: { from: m.generated.preset ? 'scene' : 'mine', name: m.name, spec: m.generated },
            onClose: () => setOpen(undefined),
            onPick: (x: Media) => {
              props.onChange(x.id);
              setOpen(undefined);
            },
          }}
          name="generated-mixer"
          title="Adjust the background"
          loading={null}
        />
      )}
    </div>
  );
}
