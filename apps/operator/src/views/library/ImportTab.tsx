import { api, demoWithoutHub, upload } from '@ordo/client';
import type { HubCapabilities, Job } from '@ordo/protocol';
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { JobProgress } from '../../components/JobProgress.tsx';
import { DriveButton } from '../../components/DriveButton.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { useLivePlaylistId } from '../../hooks.ts';
import { loadHubCaps, useHubCaps } from '../../lib/hubCaps.ts';
import { IMPORT_STATE_LABEL } from '../../lib/jobText.ts';
import {
  documentAccept,
  documentFields,
  importCaps,
  importJobTitle,
  isImportJob,
  isPptxName,
  PPTX_NATIVE_JOB,
  type PptxImportChoice,
  picturesOffered,
  type Pro7Existing,
  pro7Added,
  pro7AgainLines,
  pro7Loops,
  pro7Sections,
  pro7Music,
  pro7Problems,
  readImportChoice,
  readPro7Existing,
  readPro7Fonts,
  readPro7FontsMore,
  writeImportChoice,
  writePro7Existing,
} from '../../lib/pptxImport.ts';
import { jobResultPresentationId, useJob } from '../../services/jobs.ts';
import { sendDocument } from '../../services/sendDocument.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';
import { DropZone } from './mediaShared.tsx';
import { JobLog, PptxImportCard } from './PptxImportCard.tsx';
import { Pro7SectionsCard } from './Pro7Sections.tsx';
import { Pro7LoopOffers, Pro7MusicLines } from './Pro7Loops.tsx';
import { Pro7MissingFonts } from './Pro7MissingFonts.tsx';
import { SongImportList } from './SongImports.tsx';
import { importSongs, textOf, useSongImports } from './songImports.ts';

export function JobCard({ id, title }: { id: string; title: string }) {
  const job = useJob(id);
  const pid = jobResultPresentationId(job);
  const state = job?.state ?? 'queued';
  const problems = pro7Problems(job);
  const added = pro7Added(job);
  const again = pro7AgainLines(job);
  return (
    <div className="import-row" data-import-job>
      <div className="row">
        <b className="grow ellipsis">{title}</b>
        <span className={`tag ${state === 'done' ? 'green' : state === 'failed' ? 'red' : 'amber'}`}>
          {IMPORT_STATE_LABEL[state]}
        </span>
      </div>
      {state !== 'done' && <JobProgress value={job?.progress ?? 0} label="Import progress" />}
      {job?.error && (
        <div className="banner red small" role="alert">
          {job.error}
        </div>
      )}
      {added.length > 0 && (
        <div className="small" data-import-configuration>
          Added from ProPresenter’s Configuration:
          <ul>
            {added.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}
      <Pro7MusicLines music={pro7Music(job)} />
      <Pro7SectionsCard offer={pro7Sections(job)} />
      <Pro7LoopOffers offers={pro7Loops(job)} />
      {again.length > 0 && (
        <ul className="small" style={{ margin: 0, paddingInlineStart: 18 }} data-import-again>
          {again.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      )}
      {problems.length > 0 && (
        <details className="banner small" data-import-problems>
          <summary>
            {problems.length === 1 ? '1 thing' : `${problems.length} things`} to check in this import
          </summary>
          <div className="logbox">{problems.join('\n')}</div>
        </details>
      )}
      <Pro7MissingFonts fonts={readPro7Fonts(job)} more={readPro7FontsMore(job)} />
      {pid && (
        <div className="row">
          <button
            type="button"
            className="small primary"
            onClick={() => navigate({ name: 'edit', id: pid, from: { name: 'library', tab: 'import' } })}
          >
            Edit
          </button>
        </div>
      )}
      <JobLog job={job} />
    </div>
  );
}

type Started = { id: string; kind: string; title: string };

/** This window's uploads and the jobs they became, kept while other pages are open. */
const useImports = create<{ uploads: Uploading[]; jobs: Started[] }>(() => ({ uploads: [], jobs: [] }));
let uploadKey = 0;
/** Rows for every file of a drop at once; each is uploaded in turn and its row removed when it ends. */
function queueUploads(files: File[]): number[] {
  const added = files.map(
    (f): Uploading => ({ key: ++uploadKey, name: f.name, bytes: f.size, phase: 'Waiting', frac: 0 }),
  );
  useImports.setState((s) => ({ uploads: [...added, ...s.uploads] }));
  return added.map((u) => u.key);
}
const patchUpload = (key: number, patch: Partial<Uploading>) =>
  useImports.setState((s) => ({
    uploads: s.uploads.map((u) => (u.key === key ? { ...u, ...patch } : u)),
  }));
const endUpload = (key: number) =>
  useImports.setState((s) => ({ uploads: s.uploads.filter((u) => u.key !== key) }));
const started = (job: Job, title: string) =>
  useImports.setState((s) => ({ jobs: [{ id: job.id, kind: job.kind, title }, ...s.jobs] }));

/** A ProPresenter file (a binary one) and not a ChordPro song, which can have the same '.pro' name. */
export async function isProPresenterFile(f: File): Promise<boolean> {
  if (!/\.pro$/i.test(f.name)) return false;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: the bytes a text file does not have
  return /[\0-\x08]/.test(await f.slice(0, 1024).text());
}

/** An import job's card: the PowerPoint import card for a native import, the plain job card otherwise. */
export function ImportJobCard({ id, kind, title }: Started) {
  return kind === PPTX_NATIVE_JOB ? (
    <PptxImportCard id={id} title={title} />
  ) : (
    <JobCard id={id} title={title} />
  );
}

const storage = () => (typeof localStorage === 'undefined' ? undefined : localStorage);

/**
 * How PowerPoint files are imported (design/27 §2, M3): 'Editable (recommended)', the native import, or
 * 'Pictures (LibreOffice)'; 'Extend plain backgrounds to 16:9' for the native import. Remembered per device.
 * 'Pictures (LibreOffice)' is offered only by a hub with LibreOffice (design/27 M9, `caps`; undefined: not
 * known yet); a choice remembered from another hub then imports as editable slides, and the screen says so.
 */
export function PptxImportChoices(props: {
  value: PptxImportChoice;
  onChange: (c: PptxImportChoice) => void;
  caps?: HubCapabilities;
}) {
  // One rule with the upload (`documentFields`): unknown caps offer no pictures.
  const offered = picturesOffered(props.caps);
  const c = props.value;
  // A remembered 'Pictures' choice where the hub cannot make them: editable slides.
  const mode = c.mode === 'libreoffice' && !offered ? 'native' : c.mode;
  const set = (patch: Partial<PptxImportChoice>) => props.onChange({ ...c, ...patch });
  const editableDescription =
    props.caps && !props.caps.pptx.art
      ? 'Text, images, shapes, charts, SmartArt, 3D, and WordArt become objects ordo draws; anything it can’t draw is listed on the import card.'
      : 'Text, images, and shapes become objects you can edit. What ordo can’t draw (a chart, SmartArt, or 3D) becomes an image on its slide.';
  return (
    <fieldset className="col" style={{ gap: 6, border: 0, margin: 0, padding: 0 }} data-pptx-import-mode>
      <legend className="small" style={{ padding: 0, marginBottom: 4, color: 'var(--fg2)' }}>
        PowerPoint slides
      </legend>
      {offered ? (
        <>
          <label className="check" style={{ alignItems: 'flex-start' }}>
            <input
              type="radio"
              name="pptx-import-mode"
              value="native"
              checked={mode === 'native'}
              onChange={() => set({ mode: 'native' })}
            />
            <span className="col" style={{ gap: 2 }}>
              <span>Editable (recommended)</span>
              <span className="muted small">{editableDescription}</span>
            </span>
          </label>
          <label className="check" style={{ alignItems: 'flex-start' }}>
            <input
              type="radio"
              name="pptx-import-mode"
              value="libreoffice"
              checked={mode === 'libreoffice'}
              onChange={() => set({ mode: 'libreoffice' })}
            />
            <span className="col" style={{ gap: 2 }}>
              <span>Images (LibreOffice)</span>
              <span className="muted small">
                Each slide becomes one image rendered by LibreOffice. Its text can be made editable later,
                slide by slide.
              </span>
            </span>
          </label>
        </>
      ) : (
        <div className="col" style={{ gap: 2 }}>
          <span>Editable slides</span>
          <span className="muted small">{editableDescription}</span>
        </div>
      )}
      {props.caps && !offered && c.mode === 'libreoffice' && (
        <span className="muted small" data-no-libreoffice>
          This hub has no LibreOffice, so PowerPoint files are imported as editable slides.
        </span>
      )}
      <label className="check" style={{ alignItems: 'flex-start' }}>
        <input
          type="checkbox"
          checked={c.extendBackgrounds}
          disabled={mode !== 'native'}
          onChange={(e) => set({ extendBackgrounds: e.target.checked })}
        />
        <span className="col" style={{ gap: 2 }}>
          <span>Extend plain backgrounds to 16:9</span>
          <span className="muted small">
            A 4:3 slide’s plain background color fills the whole screen instead of leaving black bars.
          </span>
        </span>
      </label>
    </fieldset>
  );
}

/** What to do with a presentation that the library has already (design/40 §5.1). Remembered per device. */
function Pro7ExistingChoice(props: { value: Pro7Existing; onChange: (how: Pro7Existing) => void }) {
  const choice = (how: Pro7Existing, name: string, says: string) => (
    <label className="check" style={{ alignItems: 'flex-start' }}>
      <input
        type="radio"
        name="pro7-existing"
        value={how}
        checked={props.value === how}
        onChange={() => props.onChange(how)}
      />
      <span className="col" style={{ gap: 2 }}>
        <span>{name}</span>
        <span className="muted small">{says}</span>
      </span>
    </label>
  );
  return (
    <fieldset className="col" style={{ gap: 6, border: 0, margin: 0, padding: 0 }} data-pro7-existing>
      <legend className="small" style={{ padding: 0, marginBottom: 4, color: 'var(--fg2)' }}>
        If a presentation is already in the library
      </legend>
      {choice(
        'keep',
        'Keep both (recommended)',
        'A song keeps its words and arrangements, and the imported version is added as a new arrangement. Any other presentation gets a copy beside it.',
      )}
      {choice(
        'overwrite',
        'Overwrite',
        'The imported version replaces it in every playlist. The version before stays in its history.',
      )}
      <span className="muted small">
        What has not changed in ProPresenter since the last import is left alone either way.
      </span>
    </fieldset>
  );
}

/** A file on its way to the hub: the import job only exists once the whole file has arrived. */
export type Uploading = {
  key: number;
  name: string;
  bytes: number;
  /** 'Waiting' behind the earlier files of the same drop, 'Reading' while a deck is parsed in the browser. */
  phase: 'Waiting' | 'Reading' | 'Uploading';
  frac: number;
};

function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(1)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(0)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

/**
 * PowerPoint and PDF uploads, one after another, with a row for each (the Import tab, and Decks' Import page):
 * `onStarted` gets each file's job once the hub has it.
 */
export function useDocumentImport(choice: PptxImportChoice, onStarted: (job: Job, title: string) => void) {
  const caps = useHubCaps();
  const uploads = useImports((s) => s.uploads);
  const fonts = useLibrary((s) => s.data.fonts);
  // While this computer runs a service or a show, the hub parses the file.
  const live = useLive((s) => s.state.mode === 'live');
  const documents = async (files: File[], extra: [string, string][] = []) => {
    // The hub's capabilities decide how a PowerPoint is parsed: a deck dropped before the tab heard them waits
    // briefly for the answer (`importCaps`), never parsed for a LibreOffice the hub turns out not to have.
    const keys = queueUploads(files);
    const known = files.some((f) => isPptxName(f.name)) ? await importCaps(caps, () => loadHubCaps()) : caps;
    for (const [i, f] of files.entries()) {
      const key = keys[i] as number;
      const fields = documentFields(f.name, choice, known);
      try {
        onStarted(
          await sendDocument(f, {
            fields: [...fields, ...extra],
            extendBackgrounds: choice.extendBackgrounds,
            caps: known,
            fonts,
            live,
            onProgress: (phase, frac) => patchUpload(key, { phase, frac }),
          }),
          f.name,
        );
      } catch (e) {
        toast(`${f.name}: ${errorText(e)}`, 'error');
      } finally {
        endUpload(key);
      }
    }
  };
  return { uploads, documents };
}

/** An upload's row at the top of the jobs list, until the hub answers with the job that replaces it. */
export function UploadCard({ u }: { u: Uploading }) {
  const pct = Math.round(Math.max(0, Math.min(1, u.frac)) * 100);
  return (
    <div className="import-row" aria-live="polite">
      <div className="row">
        <b className="grow ellipsis">{u.name}</b>
        <span className="tag amber">{u.phase}</span>
      </div>
      <JobProgress value={u.frac} label={`${u.phase} ${u.name}`} />
      <span className="muted small">
        {u.phase === 'Waiting'
          ? `${formatBytes(u.bytes)}, uploads after the files before it.`
          : `${u.phase} ${formatBytes(u.bytes)}: ${pct}%. The import starts when the upload finishes.`}
      </span>
    </div>
  );
}

/** ProPresenter 7, SongSelect and PPTX/PDF imports with job progress and logs (prd/05, design/20). */
export function ImportTab() {
  const caps = useHubCaps();
  const here = !useLive((s) => s.hubConnected) && !demoWithoutHub();
  const jobs = useImports((s) => s.jobs);
  const [choice, setChoice] = useState<PptxImportChoice>(() => readImportChoice(storage()));
  const [existing, setExisting] = useState<Pro7Existing>(() => readPro7Existing(storage()));
  const { uploads, documents } = useDocumentImport(choice, started);
  const [recent, setRecent] = useState<Job[]>([]);
  const [nasPath, setNasPath] = useState('');
  const [pasted, setPasted] = useState('');
  const progressOf = (key: number) => (frac: number) => patchUpload(key, { frac });
  const jobMap = useLibrary((s) => s.data.jobs);
  const live = useLivePlaylistId() !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency list
  useEffect(() => {
    void api<Job[] | { jobs: Job[] }>('/jobs')
      .then((r) => setRecent((Array.isArray(r) ? r : r.jobs).filter((j) => isImportJob(j.kind)).slice(0, 10)))
      .catch(() => undefined);
  }, [jobMap]);
  const presentations = useLibrary((s) => s.data.presentations);
  /** A recent import by the presentation it made, where it made one (and it is still there). */
  const recentTitle = (r: Job): string => {
    const id = (r.result as { presentationId?: string } | undefined)?.presentationId;
    return (id && presentations.find((p) => p.id === id)?.title) || importJobTitle(r);
  };
  const anySongs = useSongImports((s) => s.list.length > 0);
  const others = recent.filter((r) => !jobs.some((j) => j.id === r.id));

  const pro7Upload = async (files: File[]) => {
    const keys = queueUploads(files);
    for (const [i, f] of files.entries()) {
      const key = keys[i] as number;
      const fd = new FormData();
      fd.append('existing', existing);
      fd.append('file', f, f.name);
      try {
        patchUpload(key, { phase: 'Uploading' });
        started(await upload<Job>('/import/pro7', fd, progressOf(key)), `ProPresenter: ${f.name}`);
      } catch (e) {
        toast(`ProPresenter import: ${errorText(e)}`, 'error');
      } finally {
        endUpload(key);
      }
    }
  };
  const pro7Path = async () => {
    try {
      started(
        await api<Job>('/import/pro7', { method: 'POST', json: { path: nasPath.trim(), existing } }),
        `ProPresenter: ${nasPath.trim()}`,
      );
      setNasPath('');
    } catch (e) {
      toast(`ProPresenter import: ${errorText(e)}`, 'error');
    }
  };
  /** One song without a question opens at once; otherwise the list says what became of each. */
  const songs = async (files: Parameters<typeof importSongs>[0]) => {
    const [one, ...more] = await importSongs(files);
    if (one?.state === 'added' && !more.length && files.length === 1 && !one.parsed?.keyGuessed)
      navigate({ name: 'edit', id: one.song!, from: { name: 'library', tab: 'import' } });
  };
  const songselectFiles = async (files: File[]) => {
    const pro7 = await Promise.all(files.map(isProPresenterFile));
    const own = files.filter((_, i) => pro7[i]);
    if (own.length) await pro7Upload(own);
    const texts = files.filter((_, i) => !pro7[i]);
    if (texts.length) await songs(texts.map((f) => ({ name: f.name, read: () => textOf(f) })));
  };
  const songselectPaste = () => {
    const text = pasted;
    setPasted('');
    return songs([{ name: 'Pasted text', read: async () => text }]);
  };
  return (
    <SplitPane
      storageKey="library-import-split"
      panels={[
        {
          id: 'import-sources',
          content: (
            <div className="pl-pane">
              <div className="pl-pane-head">
                <span className="prop-section-title" style={{ margin: 0 }}>
                  Import from
                </span>
              </div>
              <div className="studio-well">
                {live && (
                  <div className="banner small" style={{ margin: 14 }} role="status">
                    A service is running. Files can be imported now; it takes longer.
                  </div>
                )}
                <div className="prop-section">
                  <span className="prop-section-title">ProPresenter 7</span>
                  <span className="muted small">
                    Drop individual .pro presentations, playlists, bundles or a .zip of the ProPresenter
                    library here. Media found alongside is uploaded. Builds, timers and audience looks are
                    skipped and listed in the log.
                  </span>
                  <span className="muted small">
                    To bring in ProPresenter’s settings, first drop a .zip of its Configuration folder:
                    lighting macros, stage layouts, plain messages and the CCLI license number. Presentations
                    and playlists imported after that use its macros.
                  </span>
                  <span className="muted small">
                    For its music playlists, put the file Audio from the Playlists folder in that .zip too.
                    The songs themselves can be in it, or be added afterwards.
                  </span>
                  <Pro7ExistingChoice
                    value={existing}
                    onChange={(how) => {
                      setExisting(how);
                      writePro7Existing(storage(), how);
                    }}
                  />
                  <DropZone
                    accept=".pro,.proplaylist,.probundle,.zip,application/zip"
                    touchAccept=".pro,.proplaylist,.probundle,.zip,application/zip"
                    label="Drop ProPresenter files or a library .zip"
                    touchLabel="Choose ProPresenter files or a library .zip"
                    onFiles={(f) => void pro7Upload(f)}
                  />
                  <div className="row" style={{ gap: 8 }}>
                    <input
                      className="grow"
                      aria-label="Folder or file on the hub’s computer"
                      placeholder="…or a folder or file on the hub’s computer, e.g., /import/ProPresenter"
                      value={nasPath}
                      onChange={(e) => setNasPath(e.target.value)}
                    />
                    <button type="button" disabled={!nasPath.trim()} onClick={() => void pro7Path()}>
                      Import
                    </button>
                  </div>
                </div>

                <div className="prop-section">
                  <span className="prop-section-title">Songs (SongSelect, ChordPro)</span>
                  <span className="muted small">
                    Songs as text: ChordPro (.chordpro, .cho, .pro) or .txt, from SongSelect, WorshipTools or
                    anywhere else, as many at once as you like. Their chords become the band’s charts.
                  </span>
                  <DropZone
                    accept=".txt,.chordpro,.cho,.chopro,.pro,.crd"
                    touchAccept=""
                    label="Drop song files"
                    touchLabel="Choose song files"
                    onFiles={(f) => void songselectFiles(f)}
                  />
                  <textarea
                    rows={5}
                    aria-label="SongSelect lyrics or ChordPro text"
                    placeholder="…or paste the SongSelect lyrics or ChordPro text"
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                  />
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button type="button" disabled={!pasted.trim()} onClick={() => void songselectPaste()}>
                      Import pasted text
                    </button>
                  </div>
                </div>

                <div className="prop-section">
                  <span className="prop-section-title">PowerPoint &amp; PDF</span>
                  <span className="muted small">
                    PowerPoint slides (.pptx, .ppsx, .potx, .pptm) become slides you can edit
                    {caps?.pptx.pictures === false ? '' : ', or one image each if you prefer'}. PDF pages
                    become picture slides at 1920×1080.
                  </span>
                  {caps && !caps.pdf && (
                    <span className="muted small" data-no-pdf>
                      {here
                        ? 'The hub is away: PowerPoint is imported on this computer. A PDF needs the hub.'
                        : 'PDF files cannot be imported on this hub. Ask whoever installed it to add poppler-utils.'}
                    </span>
                  )}
                  <PptxImportChoices
                    value={choice}
                    caps={caps}
                    onChange={(c) => {
                      setChoice(c);
                      writeImportChoice(storage(), c);
                    }}
                  />
                  <DropZone
                    accept={documentAccept(caps)}
                    touchAccept={`${documentAccept(caps)},application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation`}
                    label={caps && !caps.pdf ? 'Drop PowerPoint files' : 'Drop PowerPoint or PDF files'}
                    touchLabel={
                      caps && !caps.pdf ? 'Choose PowerPoint files' : 'Choose PowerPoint or PDF files'
                    }
                    onFiles={(f) => void documents(f)}
                  />
                  {/* Nothing of Google's is loaded into the page that runs a service. */}
                  <DriveButton
                    several
                    pdf={caps?.pdf !== false}
                    off={live ? 'After the service that is running.' : undefined}
                    onFiles={(f) => void documents(f)}
                  />
                </div>
              </div>
            </div>
          ),
        },
        {
          id: 'import-jobs',
          size: 440,
          min: 300,
          max: 680,
          content: (
            <div className="studio-sidebar">
              <div className="pl-pane-head">
                <span className="prop-section-title" style={{ margin: 0 }}>
                  Recent imports
                </span>
              </div>
              <div className="pl-pane-scroll">
                <SongImportList />
                {uploads.map((u) => (
                  <UploadCard key={`upload-${u.key}`} u={u} />
                ))}
                {jobs.map((j) => (
                  <ImportJobCard key={j.id} {...j} />
                ))}
                {others.map((r) => (
                  <ImportJobCard key={r.id} id={r.id} kind={r.kind} title={recentTitle(r)} />
                ))}
                {!uploads.length && !jobs.length && !others.length && !anySongs && (
                  <div className="muted small" style={{ padding: 14 }}>
                    No imports yet. ProPresenter, PowerPoint and PDF files show their progress here; a song
                    from SongSelect opens at once.
                  </div>
                )}
              </div>
            </div>
          ),
        },
      ]}
    />
  );
}
