import type { Job } from '@ordo/protocol';
import { useEffect, useRef, useState } from 'react';
import { importReport, type ImportedDeck } from './importReport.ts';
import { useVenueLive } from '../lib/venueLive.ts';
import { useLibrary } from '../state/library.ts';
import { DropZone } from '../views/library/mediaShared.tsx';
import { ImportJobCard, UploadCard, useDocumentImport } from '../views/library/ImportTab.tsx';
import { patchDeck } from './actions.ts';
import { openDeckFiles } from './download.ts';

type Started = { id: string; kind: string; title: string; folderId?: string };

/** Bring PowerPoint and Google Slides files in, one or many, into a folder (design/31 W2, W12). */
export function ImportPage() {
  const folders = useLibrary((s) => s.data.folders);
  const jobs = useLibrary((s) => s.data.jobs);
  const decks = useLibrary((s) => s.data.presentations);
  const serviceLive = useVenueLive((s) => !!s.live);
  const [folderId, setFolderId] = useState('');
  const folderNow = useRef(folderId);
  folderNow.current = folderId;
  const [started, setStarted] = useState<Started[]>([]);
  const { uploads, documents } = useDocumentImport(
    { mode: 'native', extendBackgrounds: false },
    (job: Job, title: string) =>
      setStarted((s) => [
        { id: job.id, kind: job.kind, title, folderId: folderNow.current || undefined },
        ...s,
      ]),
  );
  // Each finished deck goes to the folder chosen when its file was added.
  const filed = useRef(new Set<string>());
  const report = importReport(started, jobs);
  useEffect(() => {
    for (const d of report.done) {
      const want = started.find((s) => s.id === d.jobId)?.folderId;
      const p = decks.find((x) => x.id === d.deckId);
      if (!want || !p || p.folderId === want || filed.current.has(d.jobId)) continue;
      filed.current.add(d.jobId);
      void patchDeck(p, { folderId: want });
    }
  }, [report.done, decks, started]);
  return (
    <div className="decks-import">
      <h1>Bring decks in</h1>
      <p className="muted">
        PowerPoint files, and Google Slides decks: in Google Slides choose File, Download, Microsoft
        PowerPoint. Choose as many files as you like; every slide stays editable. A PDF comes in as pictures.
      </p>
      {serviceLive && (
        <div className="banner amber" data-import-live>
          A service is running at the church, and nothing can be imported until it ends. Your decks can still
          be edited and presented.
        </div>
      )}
      <label className="field" style={{ maxWidth: 320 }}>
        <span>Put them in</span>
        <select value={folderId} onChange={(e) => setFolderId(e.target.value)}>
          <option value="">No folder</option>
          {folders.map((f) => (
            <option key={f.id} value={f.id}>
              {f.name}
            </option>
          ))}
        </select>
      </label>
      {!serviceLive && (
        <DropZone
          accept=".pptx,.ppsx,.potx,.pptm,.pdf,.ordo"
          touchAccept=".pptx,.ppsx,.potx,.pptm,.pdf,.ordo"
          label="Drop PowerPoint, Google Slides (.pptx), PDF or deck (.ordo) files here"
          touchLabel="Choose files"
          onFiles={(f) => {
            const ours = [...f].filter((x) => /\.ordo$/i.test(x.name));
            const rest = [...f].filter((x) => !ours.includes(x));
            if (ours.length) void openDeckFiles(ours, folderId || undefined);
            if (rest.length) void documents(rest);
          }}
        />
      )}
      {started.length + uploads.length > 1 && (
        <Summary total={started.length + uploads.length} report={report} />
      )}
      {uploads.map((u) => (
        <UploadCard key={u.key} u={u} />
      ))}
      {started.map((s) => (
        <ImportJobCard key={s.id} id={s.id} kind={s.kind} title={s.title} />
      ))}
    </div>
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
