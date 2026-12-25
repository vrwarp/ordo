import { useState } from 'react';
import { JobProgress } from '../components/JobProgress.tsx';
import {
  approximatedSlides,
  hiddenCount,
  missingSummary,
  plural,
  readNativeFallback,
  readNativeResult,
} from '../lib/pptxImport.ts';
import { useDeviceCanBake } from '../services/bakeGate.ts';
import { jobResultPresentationId, useJob } from '../services/jobs.ts';
import { useLibrary } from '../state/library.ts';
import type { Uploading } from '../views/library/ImportTab.tsx';
import { NativeSummary } from '../views/library/PptxImportCard.tsx';
import { deckTitle, worthALook } from './importReport.ts';
import { editHash } from './route.ts';

/** A file on its way to the hub. */
export function DeckUploadCard({ u }: { u: Uploading }) {
  return (
    <div className="card col import-card">
      <b className="ellipsis">{deckTitle(u.name)}</b>
      <JobProgress value={u.frac} label={`${u.phase} ${u.name}`} />
      <span className="muted small">
        {u.phase === 'Waiting' ? 'Waiting for the file before it' : 'Uploading…'}
      </span>
    </div>
  );
}

/**
 * An import as a speaker needs it: that it worked, what to look at, and a button to open it. How each slide was made,
 * the fonts, the notes and the log are under Details. Booth's card (`PptxImportCard`) shows all of it at once.
 */
export function DeckImportCard({ id, title }: { id: string; title: string }) {
  const job = useJob(id);
  const result = readNativeResult(job?.result);
  const fallback = readNativeFallback(job?.result);
  const lo = useJob(result?.pending ? result.loJobId : undefined);
  const fallbackJob = useJob(fallback?.jobId);
  const deckId = result?.presentationId ?? jobResultPresentationId(fallback ? fallbackJob : job);
  const deck = useLibrary((s) => s.data.presentations.find((p) => p.id === deckId));
  const deviceCanBake = useDeviceCanBake();
  const [open, setOpen] = useState(false);
  const now = fallback ? fallbackJob : job;
  const state = job?.state === 'failed' ? 'failed' : (now?.state ?? 'queued');
  const error = job?.error ?? fallbackJob?.error;
  const slides = result?.slides ?? deck?.sections.reduce((n, s) => n + s.slides.length, 0);
  const hidden = deck ? hiddenCount(deck) : 0;
  const approximated = deck ? approximatedSlides(deck) : undefined;
  const lines =
    state !== 'done'
      ? []
      : worthALook(result, {
          asPictures: !!fallback,
          differ: approximated ? approximated.slides.length + approximated.more : 0,
          missing: deck ? missingSummary(deck).slides : (result?.missing ?? 0),
          drawing: lo,
        });
  return (
    <section className="card col import-card" aria-label={`Import: ${title}`} data-deck-import={state}>
      <b className="ellipsis">{deckTitle(title)}</b>
      {state === 'done' ? (
        <span className="muted">
          {slides ? plural(slides, 'slide') : 'Imported'}
          {hidden ? `, ${hidden} hidden` : ''}
        </span>
      ) : state === 'failed' ? (
        <div className="banner red small" role="alert">
          This file could not be imported.{error ? ` ${error}` : ''}
        </div>
      ) : (
        <>
          <JobProgress value={now?.progress ?? 0} label="Import progress" />
          <span className="muted small">Importing…</span>
        </>
      )}
      {lines.length > 0 && (
        <ul className="import-look" data-worth-a-look>
          {lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      <div className="row">
        {deckId && state === 'done' && (
          <a className="btn primary" href={editHash(deckId)}>
            Open deck
          </a>
        )}
        {(state === 'done' || state === 'failed') && (result || !!job?.log.length) && (
          <button type="button" className="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? 'Hide details' : 'Details'}
          </button>
        )}
      </div>
      {open && (
        <div className="col import-details" data-import-details>
          {result && (
            <NativeSummary result={result} lo={lo} presentation={deck} deviceCanBake={deviceCanBake} />
          )}
          {!!job?.log.length && (
            <details>
              <summary>Log</summary>
              <div className="logbox">{job.log.join('\n')}</div>
            </details>
          )}
        </div>
      )}
    </section>
  );
}
