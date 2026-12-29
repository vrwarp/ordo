import {
  type BandHereNow,
  type BandNote,
  backText,
  bandLiveOf,
  type BandWord,
  dataOf,
  isTitleSectionId,
  newId,
  planSong,
  saidText,
  sameKey,
  sectionsOfItem,
  type SongItem,
  songOf,
} from '@ordo/domain';
import { canPair } from '@ordo/client/peerLink.ts';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useHubNow } from '../../hooks.ts';
import { bandUsed } from '../../lib/bandPlan.ts';
import { changeForBand } from '../../services/band.ts';
import { controller } from '../../services/controller.ts';
import { addToService } from '../../services/takeLive.ts';
import { useBand } from '../../state/band.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { toast } from '../../state/toasts.ts';
import { openOf } from '../../lib/bandPlan.ts';
import { AfterDialog } from '../band/After.tsx';
import { bandUrl } from '../band/BandCard.tsx';
import { keyChoices } from '../band/SongForBand.tsx';
import '../band/band.css';

const LetIn = lazy(() => import('../band/LetIn.tsx').then((m) => ({ default: m.LetIn })));
const HERE_MS = 10_000;
type Said = Extract<BandWord, { k: 'change' }>;

/** It is a rehearsal, all the time (REH-2): what the audience sees of it, and the real thing with one press. */
export function RehearsalBar() {
  const rehearsal = useLive((s) => (s.state.mode === 'live' ? s.state.rehearsal : undefined));
  if (!rehearsal) return null;
  return (
    <div className="rehearsal" role="status" data-rehearsal={rehearsal.audience ? 'shown' : 'hidden'}>
      <b>Rehearsal: the audience sees {rehearsal.audience ? 'it too' : 'nothing'}</b>
      <span className="spacer" />
      <button type="button" onClick={() => controller()?.rehearseAudience(!rehearsal.audience)}>
        {rehearsal.audience ? 'Hide it from the audience' : 'Show the audience'}
      </button>
      <button
        type="button"
        className="primary"
        title="The service begins with what is up now"
        onClick={() => controller()?.rehearse(false)}
      >
        <Icon name="live" size={13} />
        Go live from this slide
      </button>
    </div>
  );
}

/** Once a rehearsal has ended, what was tried in it; after a service only a word that it is there (REH-3, REH-4, AFTER-1). */
export function AfterEnd() {
  const used = useLibrary((s) => bandUsed(s.data.presentations));
  const run = useLive((s) =>
    s.state.mode === 'live' ? `${s.state.rehearsal ? 'r' : 's'}${s.state.resolved?.playlist.id}` : '',
  );
  const was = useRef(run);
  const [ended, setEnded] = useState<string>();
  const [open, setOpen] = useState(false);
  const left = useBand((s) => s.left);
  useEffect(() => {
    if (!run && was.current) setEnded(was.current);
    if (run) setEnded(undefined);
    was.current = run;
  }, [run]);
  const plan = ended?.slice(1);
  const mine = plan ? left.filter((l) => l.plan === plan && Date.now() - l.at < 120_000) : [];
  const news = mine.length > 0;
  const tried = mine.some((l) => openOf(l).length);
  useEffect(() => {
    if (!ended || !news || !used) return;
    if (ended[0] === 'r') setOpen(tried);
    else
      toast(tried ? 'Some of it was not as planned.' : 'The service has ended.', 'info', 20_000, {
        label: tried ? 'What was different' : 'Was it a practice?',
        run: () => setOpen(true),
      });
  }, [ended, news, tried, used]);
  return open ? <AfterDialog plan={plan} onClose={() => setOpen(false)} /> : null;
}

/**
 * What the band has of the running service (prd/16 REH-5, LIVE-3, LIVE-9, LIVE-10): the song that is on with its key, order
 * and notes, sections nobody planned with one press, who changed something last, and who is here.
 */
export function BandStrip() {
  const used = useLibrary((s) => bandUsed(s.data.presentations));
  const isLive = useLive((s) => s.state.mode === 'live');
  return isLive && used ? <Strip /> : null;
}

function Strip() {
  const state = useLive((s) => s.state);
  const { docs, talk } = useBand();
  const now = useHubNow(2000);
  const [open, setOpen] = useState(false);
  const live = useMemo(() => bandLiveOf(state), [state]);
  const plan = state.resolved?.playlist;
  const on = live.pos && live.items.find((x) => x.id === live.pos!.item);
  const it = on?.song ? plan?.items.find((x) => x.id === on.id) : undefined;
  const deck = on?.song ? state.resolved?.presentations[on.song] : undefined;
  const song = it?.kind === 'presentation' && deck ? planSong(it as SongItem, songOf(deck)) : undefined;
  const at = live.pos?.at ?? -1;

  const slides = new Set(deck?.sections.filter((s) => s.slides.length).map((s) => s.id));
  const shown = state.live === undefined ? [] : sectionsOfItem(state.cues, state.live);
  const stepsWithSlides = song?.steps.filter((s) => slides.has(s.section)).length ?? 0;
  /** The place among the slides' sections of what comes after so many steps; a title card stands before them. */
  const placeAfter = (n: number) =>
    shown.length -
    stepsWithSlides +
    (song?.steps.slice(0, n).filter((s) => slides.has(s.section)).length ?? 0);
  const label = (id: string) => song?.sections.find((s) => s.id === id);
  const unplanned = (deck?.sections ?? []).filter(
    (s) => s.slides.length && !isTitleSectionId(s.id) && !song?.steps.some((x) => x.section === s.id),
  );
  /** A section that is not in the order comes on now, after the one that is up, and is in the order from then on. */
  const putOn = (id: string) => {
    if (!song) return;
    const ids = song.steps.map((s) => s.section);
    ids.splice(at + 1, 0, id);
    // Both go the same way, one after the other.
    controller()?.arrangeItem(song.item, ids);
    controller()?.goToSection(placeAfter(at + 1));
  };

  const step = song?.steps[at];
  const notes = song
    ? docs.flatMap((d) => {
        const n =
          d.gone || d.kind !== 'note' || d.who !== 'all' ? undefined : (dataOf(d, 'note') as BandNote);
        return n && n.song === song.song && (!n.plan || n.plan === plan?.id) ? [n] : [];
      })
    : [];
  const here = step
    ? notes.filter((n) => n.section === step.section && (!n.nth || n.nth === step.nth)).map((n) => n.text)
    : [];

  const last = plan ? talk?.room.changesOf(plan.id).at(-1) : undefined;
  const crew = [...(talk?.room.crew.values() ?? [])].filter(
    (h) => !h.dev.startsWith('booth') && now - h.heard < HERE_MS,
  );
  const lacks = last ? crew.filter((h) => (h.upTo ?? 0) < last.c && h.dev !== last.dev) : [];
  const text = [
    song?.note,
    ...here,
    ...(song?.steps[at + 1] && label(song.steps[at + 1]!.section)?.band
      ? [`Next, without slides: ${label(song.steps[at + 1]!.section)!.label}`]
      : []),
  ].filter(Boolean);

  return (
    <section className="band-strip" aria-label="The band" data-band-strip={song?.song ?? ''}>
      <div className="band-strip-row">
        {song ? (
          <>
            <b className="ellipsis band-strip-title">{song.title}</b>
            <Select
              ariaLabel="Key, for everyone"
              value={keyChoices(song.key).find((k) => sameKey(k, song.key)) ?? ''}
              options={[
                ...(song.key ? [] : [{ value: '', label: 'Key' }]),
                ...keyChoices(song.key).map((k) => ({ value: k, label: k })),
              ]}
              onChange={(k) =>
                k &&
                changeForBand(song.item, { key: sameKey(k, song.usual ?? song.key) && song.usual ? null : k })
              }
            />
            <span className="muted small band-strip-tempo">{song.tempo ? Math.round(song.tempo) : ''}</span>
            <ol className="band-order" aria-label="The order the band has">
              {song.steps.map((s, i) => {
                const sec = label(s.section);
                const goes = slides.has(s.section);
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the place in the order is what it is
                  <li key={i}>
                    <button
                      type="button"
                      className={`small${i === at ? ' on' : ''}${goes ? '' : ' without'}`}
                      aria-current={i === at ? 'step' : undefined}
                      disabled={!goes}
                      title={goes ? `Show ${sec?.label} now` : `${sec?.label}: only the band has it`}
                      onClick={() => controller()?.goToSection(placeAfter(i))}
                    >
                      {sec?.short ?? '?'}
                      {s.up ? <sup>+{s.up}</sup> : null}
                    </button>
                  </li>
                );
              })}
            </ol>
            {unplanned.length > 0 && (
              <span className="row band-unplanned" data-unplanned>
                <span className="muted small">Not in the order:</span>
                {unplanned.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="small"
                    title={`Show ${s.label} now`}
                    onClick={() => putOn(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </span>
            )}
          </>
        ) : (
          <span className="muted small">No song is on. The band’s charts stay where they are.</span>
        )}
      </div>
      <div className="band-strip-row">
        <span className="ellipsis small grow" data-band-notes title={text.join('\n')}>
          {text.join(' · ')}
        </span>
        <NextSong after={on?.id} />
        {last && <LastSaid w={last} />}
        <button
          type="button"
          className={`small band-crew${lacks.length ? ' lacks' : ''}`}
          onClick={() => setOpen(true)}
          data-crew={crew.length}
          data-lacks={lacks.length}
        >
          {lacks.length
            ? `${lacks.length} without the last change`
            : `${crew.length} ${crew.length === 1 ? 'iPad' : 'iPads'} here`}
        </button>
      </div>
      {open && plan && (
        <CrewDialog crew={crew} last={last} link={bandUrl(plan.id)} onClose={() => setOpen(false)} />
      )}
    </section>
  );
}

/** A song nobody planned, sent to every iPad as the next one: its words come after the song that is on (LIVE-5). */
function NextSong({ after }: { after: string | undefined }) {
  const next = useBand((s) => s.now.live.next);
  const items = useLive((s) => s.state.resolved?.playlist.items);
  const known = useLibrary((s) => s.data.presentations.some((p) => p.id === next?.song));
  if (!next || !items) return null;
  const at = items.findIndex((x) => x.id === after);
  const there = items.slice(at + 1).some((x) => x.kind === 'presentation' && x.presentationId === next.song);
  return (
    <span className="row band-said" data-next-song>
      <span className="ellipsis small">
        <b>{next.by}:</b> next is {next.title}
        {next.key ? `, in ${next.key}` : ''}
      </span>
      {there ? (
        <span className="muted small">It is in the plan</span>
      ) : known ? (
        <button
          type="button"
          className="small"
          onClick={() =>
            void addToService(
              [
                {
                  id: newId(),
                  kind: 'presentation',
                  presentationId: next.song,
                  ...(next.key ? { band: { key: next.key } } : {}),
                },
              ],
              after,
            )
          }
        >
          Put it next
        </button>
      ) : (
        <span className="muted small">It is not on this computer</span>
      )}
    </span>
  );
}

/** Who changed what last, and the way back, which anybody may take (LIVE-3, ALL-13). */
function LastSaid({ w }: { w: Said }) {
  const resolved = useLive((s) => s.state.resolved);
  const it = resolved?.playlist.items.find((x) => x.id === w.item);
  const d = it?.kind === 'presentation' ? resolved?.presentations[it.presentationId] : undefined;
  if (!it || !d) return null;
  const song = planSong(it as SongItem, songOf(d));
  const back = w.was;
  return (
    <span className="row band-said" data-said>
      <span className="ellipsis small">
        <b>{w.by}:</b> {saidText(song, w.change)}
      </span>
      {back && (
        <button type="button" className="small" onClick={() => changeForBand(w.item, back)}>
          {backText(back, song) === 'Undo' ? 'Take it back' : backText(back, song)}
        </button>
      )}
    </span>
  );
}

function CrewDialog({
  crew,
  last,
  link,
  onClose,
}: {
  crew: readonly BandHereNow[];
  last: Said | undefined;
  link: string;
  onClose: () => void;
}) {
  const [letting, setLetting] = useState(false);
  return (
    <Dialog title="The band’s iPads" width={520} onClose={onClose}>
      {!crew.length && (
        <p className="muted">
          Nobody has the band’s page open. They open it at <b>{link.replace(/#.*/, '')}</b>
        </p>
      )}
      <ul className="band-people">
        {crew.map((h) => {
          const behind = !!last && h.dev !== last.dev && (h.upTo ?? 0) < last.c;
          return (
            <li
              key={h.dev}
              data-person={h.by}
              data-lit={(h.touchedAt && Date.now() - h.touchedAt < 8000) || undefined}
            >
              <b>{h.by}</b>
              <span className="muted small grow">
                {[h.instrument, h.follows ? 'follows' : 'turns alone', h.links ? '' : 'through the hub only']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className={`tag xs ${behind ? 'amber' : 'green'}`}>
                {behind ? 'Without the last change' : 'Has it all'}
              </span>
            </li>
          );
        })}
      </ul>
      <p className="muted small">
        What an iPad lacks it takes by itself once it hears the band again. Until then its owner can set the
        key by hand: “Everyone is in …”.
      </p>
      {letting ? (
        <Suspense>
          <LetIn />
        </Suspense>
      ) : (
        <div className="row">
          {canPair() && (
            <button type="button" className="small" onClick={() => setLetting(true)}>
              An iPad hears nobody…
            </button>
          )}
          <span className="spacer" />
          <a href={link} target="_blank" rel="noreferrer">
            Open the band’s page
          </a>
        </div>
      )}
    </Dialog>
  );
}
