import type { Job } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icons.tsx';
import { useLibrary } from '../state/library.ts';
import { useKeepsFonts } from '../views/library/FontsLink.tsx';
import { ImportJobCard, UploadCard, useDocumentImport } from '../views/library/ImportTab.tsx';
import { openDeckFiles } from './download.ts';
import { useImporting } from './importing.ts';
import { type ImportedDeck, importReport } from './importReport.ts';

type Started = { id: string; kind: string; title: string };

/** Imports in progress and what came of them: on the Import page, else in a corner of the page that is open. */
export function ImportHost() {
  const { waiting, slot } = useImporting();
  const jobs = useLibrary((s) => s.data.jobs);
  const [started, setStarted] = useState<Started[]>([]);
  const { uploads, documents } = useDocumentImport(
    { mode: 'native', extendBackgrounds: false },
    (job: Job, title: string) => setStarted((s) => [{ id: job.id, kind: job.kind, title }, ...s]),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: each drop is taken once, when it comes
  useEffect(() => {
    if (!waiting.length) return;
    useImporting.setState({ waiting: [] });
    for (const d of waiting) {
      if (d.decks.length) void openDeckFiles(d.decks, d.folderId);
      if (d.documents.length) void documents(d.documents, d.folderId ? [['folderId', d.folderId]] : []);
    }
  }, [waiting]);
  const total = started.length + uploads.length;
  if (!total) return null;
  const report = importReport(started, jobs);
  const busy = report.done.length + report.failed.length < total;
  const cards = (
    <>
      {total > 1 && <ImportSummary total={total} report={report} />}
      {uploads.map((u) => (
        <UploadCard key={u.key} u={u} />
      ))}
      {started.map((s) => (
        <ImportJobCard key={s.id} id={s.id} kind={s.kind} title={s.title} />
      ))}
    </>
  );
  if (slot) return createPortal(cards, slot);
  return (
    <section className="import-corner" aria-label="Imports" data-import-corner>
      <header>
        <b className="grow">
          {busy ? 'Importing' : 'Imported'} {total === 1 ? '1 file' : `${total} files`}
        </b>
        {!busy && (
          <button type="button" className="gs-round" aria-label="Close" onClick={() => setStarted([])}>
            <Icon name="close" size={16} />
          </button>
        )}
      </header>
      <div className="import-cards">{cards}</div>
    </section>
  );
}

export function ImportSummary({
  total,
  report,
}: {
  total: number;
  report: { done: ImportedDeck[]; failed: string[]; fonts: { family: string; decks: number }[] };
}) {
  const adds = useKeepsFonts();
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
          . A close one is used until{' '}
          {adds ? "someone adds them in ordo's Fonts page" : 'someone with Booth adds them'}.
        </span>
      )}
    </div>
  );
}
