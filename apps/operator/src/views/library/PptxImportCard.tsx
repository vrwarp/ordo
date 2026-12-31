import { newId, type Presentation } from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import { useAppMode } from '../../components/appMode.ts';
import { JobProgress } from '../../components/JobProgress.tsx';
import { IMPORT_STATE_LABEL } from '../../lib/jobText.ts';
import {
  approximatedSlides,
  classCounts,
  finishLaterLine,
  hiddenCount,
  loStatus,
  missingLine,
  missingSummary,
  type NativeImportFallback,
  type NativeImportResult,
  plural,
  readNativeFallback,
  readNativeResult,
  splitLine,
  wholeLine,
} from '../../lib/pptxImport.ts';
import { itemTitle } from '../../lib/playlistItems.ts';
import { rasterLines } from '../../lib/pptxRaster.ts';
import { useDeviceCanBake } from '../../services/bakeGate.ts';
import { jobResultPresentationId, useJob } from '../../services/jobs.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { navigate } from '../../useRoute.ts';
import { ImportMissingFonts } from './Pro7MissingFonts.tsx';

const stateTone = (s: Job['state']) => (s === 'done' ? 'green' : s === 'failed' ? 'red' : 'amber');
const bannerClass = (tone: 'amber' | 'green' | 'red') =>
  tone === 'amber' ? 'banner small' : `banner ${tone} small`;

/**
 * The import card of a native PowerPoint import (design/27 §3.4, §5, §10; M3 item H): how many slides are
 * editable, partly pictures or pictures, what LibreOffice still has to draw, fonts to upload, and what was
 * approximated. Follows the import job, its LibreOffice follow-up and, when the deck went to the picture
 * import instead, that job. On a hub without LibreOffice (design/27 M9, `NativeImportResult.libreoffice`)
 * nothing waits for it: the card names what ordo could not draw instead, and says nothing of LibreOffice.
 */
export function PptxImportCard({ id, title }: { id: string; title: string }) {
  const job = useJob(id);
  const result = readNativeResult(job?.result);
  const fallback = readNativeFallback(job?.result);
  const lo = useJob(result?.pending ? result.loJobId : undefined);
  const fallbackJob = useJob(fallback?.jobId);
  const pid = result?.presentationId;
  const presentation = useLibrary((s) => (pid ? s.data.presentations.find((p) => p.id === pid) : undefined));
  const deviceCanBake = useDeviceCanBake();
  const after = useOnAir();
  return (
    <PptxImportCardView
      title={title}
      job={job}
      result={result}
      fallback={fallback}
      fallbackJob={fallbackJob}
      lo={lo}
      presentation={presentation}
      deviceCanBake={deviceCanBake}
      onOpen={(p) => navigate({ name: 'edit', id: p, from: { name: 'library', tab: 'import' } })}
      after={after}
      onAdd={(p) => void intoService(p, after)}
    />
  );
}

/** Slides that come while the service runs go into it from here (design/42 step 7). */
function useOnAir(): { id: string; title: string } | undefined {
  const { decks } = useAppMode();
  const id = useLive((s) =>
    s.state.mode === 'live' ? s.state.cues[s.state.live ?? s.state.armed ?? 0]?.itemId : undefined,
  );
  const title = useLive((s) => {
    const { resolved } = s.state;
    const it = resolved?.playlist.items.find((x) => x.id === id);
    return it && resolved
      ? itemTitle(it, { presentation: (p) => resolved.presentations[p], media: (m) => resolved.media[m] })
      : undefined;
  });
  return !decks && id && title !== undefined ? { id, title } : undefined;
}

async function intoService(presentationId: string, after: { id: string } | undefined): Promise<void> {
  const { addToService } = await import('../../services/takeLive.ts');
  await addToService([{ id: newId(), kind: 'presentation', presentationId }], after?.id);
  navigate({ name: 'live' });
}

export function PptxImportCardView(props: {
  title: string;
  job: Job | undefined;
  result?: NativeImportResult;
  fallback?: NativeImportFallback;
  fallbackJob?: Job;
  lo?: Job;
  presentation?: Pick<Presentation, 'sections'>;
  /** W2: false when this device cannot make the pictures of the slides kept whole (the line says where they are made). */
  deviceCanBake?: boolean;
  onOpen(presentationId: string): void;
  /** The item of the running service that is on the screens; absent: none runs from here. */
  after?: { id: string; title: string };
  onAdd?(presentationId: string): void;
}) {
  const { job, result, fallback, fallbackJob } = props;
  const state = job?.state ?? 'queued';
  const pid = result?.presentationId ?? jobResultPresentationId(fallbackJob);
  return (
    <section className="import-row" aria-label={`PowerPoint import: ${props.title}`} data-pptx-import>
      <div className="row">
        <b className="grow ellipsis">{props.title}</b>
        <span className={`tag ${stateTone(state)}`}>{IMPORT_STATE_LABEL[state]}</span>
      </div>
      {state !== 'done' && <JobProgress value={job?.progress ?? 0} label="Import progress" />}
      {job?.error && (
        <div className="banner red small" role="alert">
          {job.error}
        </div>
      )}
      {result && (
        <NativeSummary
          result={result}
          lo={props.lo}
          presentation={props.presentation}
          deviceCanBake={props.deviceCanBake}
        />
      )}
      {fallback && (
        <div className="banner small" role="status">
          The slides could not be made editable here
          {fallback.reason ? ` (${fallback.reason})` : ''}: they’re imported as images with LibreOffice
          instead
          {fallbackJob ? ` (${IMPORT_STATE_LABEL[fallbackJob.state].toLowerCase()}).` : '.'}
          {fallbackJob?.error ? ` ${fallbackJob.error}` : ''}
        </div>
      )}
      {pid && (
        <div className="row">
          <button type="button" className="small primary" onClick={() => props.onOpen(pid)}>
            Edit
          </button>
          {props.after && (
            <button
              type="button"
              className="small"
              title="What is on the screens stays until the next GO"
              data-import-add
              onClick={() => props.onAdd?.(pid)}
            >
              Add to this service, after “{props.after.title}”
            </button>
          )}
        </div>
      )}
      <JobLog job={job} />
    </section>
  );
}

/** What the hub wrote down while it imported. */
export function JobLog({ job }: { job: Job | undefined }) {
  if (!job?.log.length) return null;
  return (
    <details>
      <summary>Log</summary>
      <div className="logbox">{job.log.join('\n')}</div>
    </details>
  );
}

/** The fonts to add; in Decks folded into one line, as whoever imports a deck there seldom looks after the fonts. */
function CardFonts({ families }: { families: readonly string[] }) {
  const { decks } = useAppMode();
  if (!decks || !families.length) return <ImportMissingFonts families={families} />;
  return (
    <details data-fonts-folded>
      <summary>
        {plural(families.length, 'font')} not in ordo:{' '}
        {families.length === 1 ? 'a close one is' : 'close ones are'} used
      </summary>
      <ImportMissingFonts families={families} plain={(family) => family} />
    </details>
  );
}

/** The import's result: per-class counts, compact slides, LibreOffice work, fonts and approximations. */
export function NativeSummary(props: {
  result: NativeImportResult;
  lo?: Job;
  presentation?: Pick<Presentation, 'sections'>;
  deviceCanBake?: boolean;
}) {
  const r = props.result;
  const lo = loStatus(r.pending, props.lo);
  const approx = props.presentation ? approximatedSlides(props.presentation) : { slides: [], more: 0 };
  const hidden = props.presentation ? hiddenCount(props.presentation) : 0;
  const noLo = r.libreoffice === false;
  // What ordo could not draw: from the slides when the presentation is here (it may have changed since).
  const gaps = props.presentation
    ? missingSummary(props.presentation)
    : { slides: r.missing ?? 0, kinds: [] };
  const missing = missingLine(gaps.slides, gaps.kinds);
  return (
    <div className="col" style={{ gap: 6 }}>
      {/* W8 is critical (design/29 §3): the slides show only their text until the finish job runs, so it is the first
          line (§1.10: critical lines at the top). */}
      {r.finishLater ? (
        <div className="banner small" role="status" data-finish-later data-critical>
          {finishLaterLine(r.finishLater)}
        </div>
      ) : null}
      <div className="row wrap" style={{ gap: 6 }}>
        <span>{plural(r.slides, 'slide')}:</span>
        <ul
          className="row wrap"
          aria-label="Slides by kind"
          style={{ listStyle: 'none', margin: 0, padding: 0, gap: 6 }}
        >
          {classCounts(r)
            .filter((c) => c.count > 0)
            .map((c) => (
              <li key={c.cls}>
                <span className={`tag ${c.count ? c.tone : ''}`} data-class={c.cls}>
                  {c.text}
                </span>
              </li>
            ))}
        </ul>
      </div>
      {r.split ? (
        <span className="small" data-split>
          {splitLine(r.split)}
        </span>
      ) : null}
      {r.whole ? (
        <span className="muted small" data-whole>
          {wholeLine(r.whole, props.deviceCanBake)}
        </span>
      ) : null}
      {rasterLines(r.rasters).map((line) => (
        <span key={line} className="muted small" data-rasters>
          {line}
        </span>
      ))}
      {r.hybrid > 0 &&
        (noLo ? (
          <span className="muted small">
            Partly drawn: what ordo cannot draw is left out, and each slide says what; the rest of the slide
            is editable.
          </span>
        ) : (
          <span className="muted small">
            Partly images: what ordo can’t edit (a chart, SmartArt, 3D, or WordArt) is an image rendered by
            LibreOffice; the rest of the slide is editable.
          </span>
        ))}
      {r.picture > 0 && (
        <span className="muted small">
          {noLo
            ? 'Not drawn: ordo could not rebuild these slides, so they keep only their text, for search.'
            : 'Images: ordo couldn’t rebuild these slides, so they show an image of the PowerPoint slide.'}
        </span>
      )}
      {missing && (
        <div className="banner small" role="status" data-missing>
          {missing}
        </div>
      )}
      {hidden > 0 && (
        <span className="muted small" data-hidden-count>
          {plural(hidden, 'hidden slide')}: Next skips {hidden === 1 ? 'it' : 'them'}, but clicking in the
          slide grid still shows {hidden === 1 ? 'it' : 'them'}.
        </span>
      )}
      {r.compact > 0 && (
        <div className="banner small">
          {noLo
            ? `${plural(r.compact, 'slide')} kept only ${r.compact === 1 ? 'its' : 'their'} text to keep the presentation small enough to send to every screen.`
            : `${plural(r.compact, 'slide')} became ${r.compact === 1 ? 'an image' : 'images'} to keep the presentation small enough to send to every screen.`}
        </div>
      )}
      {lo && (
        <div className={bannerClass(lo.tone)} role="status" data-lo-status>
          {lo.text}
          {lo.detail && <div className="small">{lo.detail}</div>}
        </div>
      )}
      <CardFonts families={r.missingFonts} />
      {approx.slides.length > 0 && (
        <details data-approximated>
          <summary>Approximated on {plural(approx.slides.length + approx.more, 'slide')}</summary>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {approx.slides.map((s) => (
              <li key={s.slideId}>
                <b>
                  Slide {s.number}
                  {s.hidden ? ' (hidden)' : ''}
                </b>
                : {s.notes.join('; ')}
              </li>
            ))}
          </ul>
          {approx.more > 0 && <span className="muted small">…and {plural(approx.more, 'more slide')}.</span>}
        </details>
      )}
      {r.notes.length > 0 && (
        <details data-import-notes>
          <summary>Import notes ({r.notes.length})</summary>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {r.notes.map((n, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the notes are fixed once the job is done
              <li key={i}>{n}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
