import { type Presentation, realFonts } from '@ordo/domain';
import type { PptxReimportPlan } from '@ordo/protocol';
import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { Check } from '../../components/fields.tsx';
import { JobProgress } from '../../components/JobProgress.tsx';
import {
  type ApproximatedSlide,
  approximatedSlides,
  classCounts,
  type ImportReport,
  importReport,
  missingSlideFonts,
  plural,
  treatAsSlides,
  wholeLine,
} from '../../lib/pptxImport.ts';
import { planSummary, reimportPlan } from '../../lib/pptxReimport.ts';
import { RASTER_REIMPORT_LINE, rasterDrawnLine, holdsRaster } from '../../lib/pptxRaster.ts';
import { useDeviceCanBake } from '../../services/bakeGate.ts';
import { useLibrary } from '../../state/library.ts';
import { errorText } from '../../state/toasts.ts';
import { ImportMissingFonts } from '../library/Pro7MissingFonts.tsx';
import { change, selectSlide, useEditor } from './editorStore.ts';
import { useClosed } from './useDeckEditing.ts';
import { type ReimportRun, reimportRunning, startReimport, useReimport } from './pptxJobs.ts';

/**
 * The Presentation panel's PowerPoint report (design/27 §11 item 12, §15 M4; M4 item F): what the import
 * made of the deck (`source.native` counts, legacy picture pages), what waits for LibreOffice or failed, what
 * nothing draws (design/27 M9, `Slide.pptx.missing`: a hub without LibreOffice lists it instead), the
 * fonts the hub lacks, the slides it approximated (each opens its slide), the import log (`source.log`), and
 * 'Re-import from PowerPoint…' with its dialog (the plan, made-editable slides each with 'Keep as it is').
 * Only for a presentation imported from PowerPoint. 'Convert to song' is the panel's own (`SongKindTools`).
 */
export function PptxReport({ p, readOnly }: { p: Presentation; readOnly: boolean }) {
  const fonts = useLibrary((s) => s.data.fonts);
  const run = useReimport((s) => s.runs[p.id]);
  const [open, setOpen] = useState(false);
  const deviceCanBake = useDeviceCanBake();
  const opener = useRef<HTMLButtonElement>(null);
  const region = useRef<HTMLElement>(null);
  const closed = useClosed(p.id);
  const report = useMemo(() => importReport(p), [p]);
  const approx = useMemo(() => approximatedSlides(p), [p]);
  const missing = useMemo(
    () =>
      missingSlideFonts(
        p.sections.flatMap((s) => s.slides),
        realFonts(fonts).map((f) => f.family),
      ),
    [p, fonts],
  );
  if (!report) return null;
  const close = () => {
    setOpen(false);
    // Focus goes back where the volunteer was: the button, or the report while the re-import runs.
    requestAnimationFrame(() => {
      const b = opener.current;
      (b && !b.disabled ? b : region.current)?.focus();
    });
  };
  return (
    <>
      <PptxReportView
        report={report}
        approx={approx}
        missingFonts={missing}
        deviceCanBake={deviceCanBake}
        readOnly={readOnly}
        closed={!!closed}
        run={run}
        openerRef={opener}
        regionRef={region}
        onReimport={() => setOpen(true)}
        onOpenSlide={(id) => selectSlide(id)}
        onTreatAsSlides={() => change(treatAsSlides, 'kind')}
      />
      {open && <ReimportDialog p={p} onClose={close} />}
    </>
  );
}

/** The decks 'Keep as a loop' was chosen for on this device. */
const LOOPS_KEPT_KEY = 'ordo.editor.loopsKept';

export function keptLoopDecks(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(LOOPS_KEPT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Remember 'Keep as a loop' for deck `id`; the decks kept now. */
export function keepLoopDeck(id: string): string[] {
  const kept = [...keptLoopDecks().filter((x) => x !== id), id].slice(-200);
  try {
    localStorage.setItem(LOOPS_KEPT_KEY, JSON.stringify(kept));
  } catch {
    // Storage blocked: it holds until the editor closes.
  }
  return kept;
}

/**
 * The stage's line on an imported deck PowerPoint plays as a loop (the 2026-11-13 review): imported decks open
 * canvas-first with the side panel closed, so the report's explanation (`PptxReportView`, `data-loop`) was found
 * only during a service, when the Stage showed standby and the stream was empty. One line on the stage says
 * so, with 'Treat as slides' and the way to the report; 'Keep as a loop' hides it for good on this device
 * (`keepLoopDeck`).
 */
export function LoopDeckBanner(props: {
  readOnly: boolean;
  onTreatAsSlides(): void;
  onReport(): void;
  onKeep(): void;
}) {
  return (
    <div className="banner blue row" style={{ margin: 8, flexWrap: 'wrap', gap: 6 }} data-loop-banner>
      <span className="grow">
        PowerPoint plays this deck as a loop: on the Audience screens it moves on by itself, and the Stage
        screen and the Lower-third stream show none of its text.
      </span>
      <button
        type="button"
        className="small primary"
        disabled={props.readOnly}
        onClick={props.onTreatAsSlides}
      >
        Treat as slides
      </button>
      <button type="button" className="small" onClick={props.onReport}>
        Import report
      </button>
      <button type="button" className="small" onClick={props.onKeep}>
        Keep as a loop
      </button>
    </div>
  );
}

export function PptxReportView(props: {
  report: ImportReport;
  approx: { slides: ApproximatedSlide[]; more: number };
  missingFonts: readonly string[];
  readOnly: boolean;
  /** It is read-only because this person may not change it, not because of a service. */
  closed?: boolean;
  /** The re-import followed in this visit. */
  run?: ReimportRun;
  openerRef?: RefObject<HTMLButtonElement | null>;
  /** The report itself, focused when the dialog closes on a running re-import (its button disabled). */
  regionRef?: RefObject<HTMLElement | null>;
  onReimport(): void;
  onOpenSlide(slideId: string): void;
  /** 'Treat as slides' on an announcement loop (`ImportReport.loop`). */
  onTreatAsSlides?(): void;
  /** W2: false when this device cannot make the pictures of the slides kept whole (the line says where they are made). */
  deviceCanBake?: boolean;
}) {
  const { report: r, approx, run } = props;
  const running = reimportRunning(run);
  const whole = run?.what === 'reimport';
  return (
    <section
      className="card col small"
      aria-label="Import report"
      ref={props.regionRef}
      tabIndex={-1}
      data-pptx-report
    >
      <b>Import report</b>
      {r.native ? (
        <ul className="row" style={{ listStyle: 'none', margin: 0, padding: 0, flexWrap: 'wrap' }}>
          {classCounts(r.native)
            .filter((c) => c.count > 0)
            .map((c) => (
              <li key={c.cls}>
                <span className={`tag ${c.count ? c.tone : ''}`} data-class={c.cls}>
                  {c.text}
                </span>
              </li>
            ))}
        </ul>
      ) : (
        <span data-legacy>
          Imported as images: text isn’t editable. Re-import from PowerPoint to make the slides editable.
        </span>
      )}
      {r.whole ? <span data-whole>{wholeLine(r.whole, props.deviceCanBake)}</span> : null}
      {r.rasters ? <span data-rasters>{rasterDrawnLine(r.rasters.shapes, r.rasters.pictures)}</span> : null}
      {r.native && r.pages > 0 && (
        <span>
          {plural(r.pages, 'image slide')} from an earlier import: re-importing makes{' '}
          {r.pages === 1 ? 'it' : 'them'} editable.
        </span>
      )}
      {r.loop && (
        <div className="banner small col" style={{ gap: 6 }} data-loop>
          <span>
            PowerPoint plays this deck as a loop, so it came in as an announcement loop. On the Audience
            screens each slide moves on by itself after its time and starts over after the last. While it
            runs, the Stage screen shows “Service starting soon” and the Lower-third stream shows nothing.
          </span>
          <span>
            If people should read its text (song lyrics, sermon points), treat it as slides: you advance
            through it manually, and its text shows on every screen.
          </span>
          <button
            type="button"
            className="small"
            style={{ alignSelf: 'flex-start' }}
            disabled={props.readOnly}
            onClick={props.onTreatAsSlides}
          >
            Treat as slides
          </button>
        </div>
      )}
      {r.hidden > 0 && (
        <span className="muted">
          {plural(r.hidden, 'hidden slide')}: Next skips {r.hidden === 1 ? 'it' : 'them'}, but clicking in the
          slide grid still shows {r.hidden === 1 ? 'it' : 'them'}.
        </span>
      )}
      {r.edited > 0 && (
        <span className="muted" data-edited-count>
          {plural(r.edited, 'slide')} edited in ordo since the import: a re-import keeps{' '}
          {r.edited === 1 ? 'it' : 'them'} as {r.edited === 1 ? 'it is' : 'they are'}.
        </span>
      )}
      {r.pending > 0 && (
        <div className="banner small" role="status">
          Part of {plural(r.pending, 'slide')} is still being drawn.
        </div>
      )}
      {r.missing > 0 && (
        <div className="banner small" data-missing>
          {plural(r.missing, 'slide')} {r.missing === 1 ? 'has' : 'have'} something ordo can’t draw: it was
          left out, and {r.missing === 1 ? 'the slide’s' : 'each slide’s'} PowerPoint options list what.
        </div>
      )}
      {r.failed > 0 && (
        <div className="banner small" data-failed>
          Part of {plural(r.failed, 'slide')} could not be drawn: {r.failed === 1 ? 'it shows' : 'they show'}{' '}
          what ordo rebuilt. Reset a slide from PowerPoint, or re-import, to try again.
        </div>
      )}
      <ImportMissingFonts
        families={props.missingFonts}
        heading="Fonts not uploaded to this hub (lines may break differently than in PowerPoint):"
        headingSame="Fonts not uploaded to this hub:"
        plain={(f) => f}
      />
      {approx.slides.length > 0 && (
        <details data-approximated>
          <summary>Approximated on {plural(approx.slides.length + approx.more, 'slide')}</summary>
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {approx.slides.map((s) => (
              <li key={s.slideId}>
                <button type="button" className="small ghost" onClick={() => props.onOpenSlide(s.slideId)}>
                  Slide {s.number}
                  {s.hidden ? ' (hidden)' : ''}
                </button>
                : {s.notes.join('; ')}
              </li>
            ))}
          </ul>
          {approx.more > 0 && <span className="muted">…and {plural(approx.more, 'more slide')}.</span>}
        </details>
      )}
      {r.log.length > 0 && (
        <details data-import-log>
          <summary>Import log ({plural(r.log.length + r.logMore, 'line')})</summary>
          {r.logMore > 0 && (
            <span className="muted">
              {plural(r.logMore, 'older line')} {r.logMore === 1 ? 'is' : 'are'} not shown.
            </span>
          )}
          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
            {r.log.map((l, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: the log is fixed until the next import
              <li key={i}>
                {l.warn && <span className="tag amber">Warning</span>} {l.text}
              </li>
            ))}
          </ul>
        </details>
      )}
      {running && whole && (
        <div className="col" style={{ gap: 4 }} role="status" data-reimport-status>
          <span>
            {run?.state === 'queued'
              ? 'The re-import is queued.'
              : `Re-importing from PowerPoint (${Math.round((run?.progress ?? 0) * 100)}%).`}
          </span>
          <JobProgress value={run?.progress ?? 0} label="Re-import from PowerPoint" />
        </div>
      )}
      {run?.state === 'failed' && whole && (
        <div className="banner red small" role="alert">
          The re-import failed{run.error ? `: ${run.error}` : '.'}
        </div>
      )}
      <button
        type="button"
        className="small"
        ref={props.openerRef}
        disabled={props.readOnly || running}
        onClick={props.onReimport}
        style={{ alignSelf: 'flex-start' }}
      >
        Re-import from PowerPoint…
      </button>
      <span className="muted">
        {props.closed
          ? 'Only someone who can edit this deck can re-import it.'
          : props.readOnly
            ? 'The presentation can be re-imported after the service.'
            : running && !whole
              ? 'A slide in this presentation is being rebuilt from PowerPoint.'
              : 'Converts the stored PowerPoint file again: unedited slides and image slides are rebuilt.'}
      </span>
    </section>
  );
}

/** The dialog's state while its plan loads. */
type PlanState = { plan?: PptxReimportPlan; error?: string };

/** 'Re-import from PowerPoint…': the plan (`GET`), the made-editable slides to keep, then the job. */
function ReimportDialog({ p, onClose }: { p: Presentation; onClose(): void }) {
  const dirty = useEditor((s) => s.dirty);
  const [state, setState] = useState<PlanState>({});
  const [keep, setKeep] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    reimportPlan(p.id).then(
      (plan) => {
        if (!gone) setState(plan ? { plan } : { error: 'The hub did not say what a re-import would do.' });
      },
      (e) => {
        if (!gone) setState({ error: errorText(e) });
      },
    );
    return () => {
      gone = true;
    };
  }, [p.id]);
  const confirm = async () => {
    setBusy(true);
    const ok = await startReimport(p, keep.size ? { keep: [...keep] } : {}, 'reimport');
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <ReimportDialogView
      {...state}
      keep={keep}
      dirty={dirty}
      busy={busy}
      onKeep={(id, on) =>
        setKeep((k) => {
          const next = new Set(k);
          if (on) next.add(id);
          else next.delete(id);
          return next;
        })
      }
      onConfirm={() => void confirm()}
      onClose={onClose}
      pictured={p.sections.some((sec) => sec.slides.some((sl) => holdsRaster(sl)))}
    />
  );
}

export function ReimportDialogView(props: {
  plan?: PptxReimportPlan;
  error?: string;
  /** Made-editable slides ticked 'Keep as it is'. */
  keep: ReadonlySet<string>;
  /** Unsaved edits (saved first). */
  dirty: boolean;
  busy?: boolean;
  onKeep(slideId: string, keep: boolean): void;
  onConfirm(): void;
  onClose(): void;
  /** Q67: the presentation holds a picture of shapes (or had one before a Reset slide): a whole Re-import draws them again. */
  pictured?: boolean;
}) {
  const { plan } = props;
  const sum = plan ? planSummary(plan) : undefined;
  const changes = sum
    ? sum.rebuild + sum.pages + sum.madeEditable.filter((s) => !props.keep.has(s.slideId)).length
    : 0;
  return (
    <Dialog
      title="Re-import from PowerPoint"
      onClose={props.onClose}
      width={560}
      footer={
        <>
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            disabled={!sum || !changes || props.busy}
            onClick={props.onConfirm}
            autoFocus
          >
            Re-import
          </button>
        </>
      }
    >
      <div className="col" style={{ gap: 8 }} data-reimport-dialog>
        {!plan && !props.error && <span role="status">Reading what a re-import would do…</span>}
        {props.error && (
          <div className="banner red small" role="alert">
            {props.error}
          </div>
        )}
        {sum && (
          <>
            <span>ordo will convert the original PowerPoint file again.</span>
            <ul style={{ margin: 0, paddingLeft: 18 }} data-plan>
              {sum.rebuild > 0 && (
                <li>
                  {plural(sum.rebuild, 'slide')} not edited in ordo {sum.rebuild === 1 ? 'is' : 'are'} rebuilt
                  from it.
                </li>
              )}
              {sum.pages > 0 && (
                <li>
                  {plural(sum.pages, 'image slide')}{' '}
                  {sum.pages === 1 ? 'becomes an editable slide' : 'become editable slides'}.
                </li>
              )}
              {sum.keptEdited > 0 && (
                <li>
                  {plural(sum.keptEdited, 'slide')} edited in ordo {sum.keptEdited === 1 ? 'stays' : 'stay'}{' '}
                  as {sum.keptEdited === 1 ? 'it is' : 'they are'} (“Reset slide from PowerPoint” rebuilds
                  one).
                </li>
              )}
              {sum.other > 0 && (
                <li>
                  {plural(sum.other, 'other slide')} (not from this file){' '}
                  {sum.other === 1 ? 'stays as it is' : 'stay as they are'}.
                </li>
              )}
              {props.pictured && sum.rebuild > 0 && <li data-rasters>{RASTER_REIMPORT_LINE}</li>}
              <li>
                Slide notes, timings, backgrounds, sections and arrangements are kept
                {sum.userObjects > 0
                  ? `, and ${plural(sum.userObjects, 'object')} added in ordo ${sum.userObjects === 1 ? 'stays' : 'stay'} on top`
                  : ''}
                .
              </li>
            </ul>
            {sum.madeEditable.length > 0 && (
              <fieldset className="col" style={{ gap: 4 }} data-made-editable>
                <legend>Slides made editable before</legend>
                <span className="muted">
                  Their page image and the text boxes that repeat the PowerPoint text are replaced by the
                  rebuilt slide; anything else on them, the text boxes you added included, stays on top. A
                  slide whose text you corrected in ordo stays as it is, so the old wording does not come
                  back. Keep a slide to leave it as it is.
                </span>
                {sum.madeEditable.map((s) => (
                  <Check
                    key={s.slideId}
                    label={`Slide ${s.number}: keep as it is`}
                    value={props.keep.has(s.slideId)}
                    onChange={(v) => props.onKeep(s.slideId, v)}
                  />
                ))}
              </fieldset>
            )}
            {!changes && (
              <span role="status">
                Nothing to re-import: there are no unedited slides from the PowerPoint file.
              </span>
            )}
            <span className="muted">
              The re-import saves a new version: the version history keeps the presentation as it is now.
              {props.dirty ? ' Your unsaved changes are saved first.' : ''}
            </span>
          </>
        )}
      </div>
    </Dialog>
  );
}
