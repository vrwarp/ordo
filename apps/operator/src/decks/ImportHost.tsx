import type { Job } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icons.tsx';
import { useJob } from '../services/jobs.ts';
import { PLACE_FIELD } from '../services/sendDocument.ts';
import { toast } from '../state/toasts.ts';
import { useDocumentImport } from '../views/library/ImportTab.tsx';
import { DeckImportCard, DeckUploadCard } from './DeckImportCard.tsx';
import { openDeckFiles } from './download.ts';
import { useImporting } from './importing.ts';
import { finishedLine, type ImportedDeck, importReport, openedAlone } from './importReport.ts';
import { useDecksRoute } from './route.ts';

type Started = { id: string; title: string };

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
    (job: Job, title: string) => setStarted((s) => [{ id: job.id, title }, ...s]),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: each drop is taken once, when it comes
  useEffect(() => {
    if (!waiting.length) return;
    useImporting.setState({ waiting: [] });
    setClosed(false);
    for (const d of waiting) {
      if (d.decks.length) void openDeckFiles(d.decks, d.folderId, d.team);
      if (d.documents.length)
        void documents(
          d.documents,
          d.folderId ? [['folderId', d.folderId]] : d.team ? [[PLACE_FIELD, d.team]] : [],
        );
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
  const route = useDecksRoute();
  const opened = openedAlone(report, total, route.name === 'edit' ? route.id : undefined);
  useEffect(() => {
    if (opened) setStarted([]);
  }, [opened]);
  if (!total) return null;
  const follow = started.map((s) => (
    <Follow key={s.id} id={s.id} onJob={(job) => setJobs((all) => ({ ...all, [s.id]: job }))} />
  ));
  const cards = (
    <>
      {total > 1 && <Summary total={total} report={report} />}
      {uploads.map((u) => (
        <DeckUploadCard key={u.key} u={u} />
      ))}
      {started.map((s) => (
        <DeckImportCard key={s.id} id={s.id} title={s.title} />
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
          title={busy ? 'Close (import continues in the background)' : 'Close'}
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
        Imported {report.done.length} of {total} {total === 1 ? 'deck' : 'decks'}
        {slides ? ` (${slides} ${slides === 1 ? 'slide' : 'slides'})` : ''}
      </b>
      {report.failed.length > 0 && <span>Couldn’t read: {report.failed.join(', ')}</span>}
      {look.length > 0 && <span>Worth a look: {look.map((d) => d.title).join(', ')}</span>}
      {report.fonts.length > 0 && <span>Some fonts were swapped for similar ones.</span>}
    </div>
  );
}
