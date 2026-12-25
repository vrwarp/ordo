import type { Job } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icons.tsx';
import { useJob } from '../services/jobs.ts';
import { toast } from '../state/toasts.ts';
import { ImportJobCard, UploadCard, useDocumentImport } from '../views/library/ImportTab.tsx';
import { openDeckFiles } from './download.ts';
import { useImporting } from './importing.ts';
import { finishedLine, type ImportedDeck, importReport } from './importReport.ts';

type Started = { id: string; kind: string; title: string };

/** Follows a job as its card does: the hub's announcements, and asking, as one can be missed (the demo makes none). */
function Follow({ id, onJob }: { id: string; onJob: (job: Job) => void }) {
  const job = useJob(id);
  // biome-ignore lint/correctness/useExhaustiveDependencies: told once for each change of the job
  useEffect(() => {
    if (job) onJob(job);
  }, [job]);
  return null;
}

/** Imports in progress and what came of them: on the Import page, else in a corner of the page that is open. */
export function ImportHost() {
  const { waiting, slot } = useImporting();
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  /** Closed while an import still runs: it goes on, and says when it is done. */
  const [closed, setClosed] = useState(false);
  const [started, setStarted] = useState<Started[]>([]);
  const { uploads, documents } = useDocumentImport(
    { mode: 'native', extendBackgrounds: false },
    (job: Job, title: string) => setStarted((s) => [{ id: job.id, kind: job.kind, title }, ...s]),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: each drop is taken once, when it comes
  useEffect(() => {
    if (!waiting.length) return;
    useImporting.setState({ waiting: [] });
    setClosed(false);
    for (const d of waiting) {
      if (d.decks.length) void openDeckFiles(d.decks, d.folderId);
      if (d.documents.length) void documents(d.documents, d.folderId ? [['folderId', d.folderId]] : []);
    }
  }, [waiting]);
  const total = started.length + uploads.length;
  const report = importReport(started, jobs);
  const busy = report.ended < total;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the end of a closed import matters
  useEffect(() => {
    if (!closed || busy || !started.length) return;
    // What failed is shown again, with its reason.
    setClosed(false);
    if (report.failed.length) return;
    toast(finishedLine(report.done, total), 'ok');
    setStarted([]);
  }, [closed, busy, started.length]);
  if (!total) return null;
  const follow = started.map((s) => (
    <Follow key={s.id} id={s.id} onJob={(job) => setJobs((all) => ({ ...all, [s.id]: job }))} />
  ));
  const cards = (
    <>
      {total > 1 && <Summary total={total} report={report} />}
      {uploads.map((u) => (
        <UploadCard key={u.key} u={u} />
      ))}
      {started.map((s) => (
        <ImportJobCard key={s.id} id={s.id} kind={s.kind} title={s.title} />
      ))}
    </>
  );
  if (slot || closed)
    return (
      <>
        {follow}
        {slot && createPortal(cards, slot)}
      </>
    );
  return (
    <section className="import-corner" aria-label="Imports" data-import-corner>
      {follow}
      <header>
        <b className="grow">
          {busy ? 'Importing' : 'Imported'} {total === 1 ? '1 file' : `${total} files`}
        </b>
        <button
          type="button"
          className="gs-round"
          aria-label="Close"
          title={busy ? 'Close (the import goes on)' : 'Close'}
          onClick={() => (busy ? setClosed(true) : setStarted([]))}
        >
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="import-cards">{cards}</div>
    </section>
  );
}

function Summary({
  total,
  report,
}: {
  total: number;
  report: { done: ImportedDeck[]; failed: string[]; fonts: { family: string; decks: number }[] };
}) {
  const slides = report.done.reduce((n, d) => n + d.slides, 0);
  const look = report.done.filter((d) => d.approximated > 0);
  return (
    <div className="card col" data-import-summary>
      <b>
        {report.done.length} of {total} decks are in{slides ? `, ${slides} slides` : ''}
      </b>
      {report.failed.length > 0 && <span>Could not be read: {report.failed.join(', ')}</span>}
      {look.length > 0 && (
        <span>
          Worth a look, some slides were approximated:{' '}
          {look.map((d) => `${d.title} (${d.approximated})`).join(', ')}
        </span>
      )}
      {report.fonts.length > 0 && (
        <span>
          Fonts the files do not bring along: {report.fonts.map((f) => `${f.family} (${f.decks})`).join(', ')}
          . A close one is used until someone adds them in ordo's Fonts page.
        </span>
      )}
    </div>
  );
}
