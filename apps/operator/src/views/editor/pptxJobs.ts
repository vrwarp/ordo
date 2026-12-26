/**
 * The editor's side of 'Re-import from PowerPoint' (design/27 §11 "Round trip and migration", §15 M4; M4
 * item F): the Presentation panel's re-import, the PowerPoint card's 'Reset slide from PowerPoint' and the
 * Slide panel's 'Make editable' on a legacy page all run the hub's `pptx-reimport` job. Unsaved edits are
 * saved first (the job writes a new revision), the job is followed (`original.ts` `followJob`), and its
 * revision is taken over like a PowerPoint follow-up's (`adoptJobSaves`: 'pptx-reimport' is one of
 * `PPTX_JOB_SAVERS`), so edits made meanwhile stay, slide by slide. One re-import per presentation at a time.
 */
import { api } from '@ordo/client';
import type { Presentation, Slide } from '@ordo/domain';
import type { Job, PptxReimportReq } from '@ordo/protocol';
import { create } from 'zustand';
import {
  REIMPORT_FAILED,
  type ReimportWhat,
  readReimportResult,
  reimportMessage,
  requestReimport,
} from '../../lib/pptxReimport.ts';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { adoptJobSaves, replaceBase, save, useEditor } from './editorStore.ts';
import { followJob } from './original.ts';

/** A re-import job as far as the editor followed it. */
export type ReimportRun = {
  id: string;
  what: ReimportWhat;
  /** The slide a 'Reset slide' or 'Make editable' is for. */
  slideId?: string;
  state: Job['state'];
  progress: number;
  error?: string;
};

/** The re-import each presentation asked for in this visit. */
export const useReimport = create<{ runs: Record<string, ReimportRun> }>(() => ({ runs: {} }));

/** A re-import still running (or waiting) for a presentation. */
export function reimportRunning(r: ReimportRun | undefined): boolean {
  return !!r && (r.state === 'queued' || r.state === 'running');
}

function track(
  pid: string,
  j: Pick<Job, 'id' | 'state' | 'progress' | 'error'>,
  what: ReimportWhat,
  slideId?: string,
) {
  useReimport.setState((s) => ({
    runs: {
      ...s.runs,
      [pid]: {
        id: j.id,
        what,
        ...(slideId ? { slideId } : {}),
        state: j.state,
        progress: j.progress,
        ...(j.error ? { error: j.error } : {}),
      },
    },
  }));
}

/**
 * Take the job's revision into the open editor: as a PowerPoint job's when only such jobs saved since its
 * base (unsaved edits merged in, `adoptJobSaves`); else, when nothing is unsaved, the latest version as it is.
 * False when unsaved edits kept it out (a slide the re-import rebuilt was also changed meanwhile, or someone
 * else saved): the editor's banner says a newer version exists and the next save meets the conflict dialog.
 */
async function takeOver(pid: string): Promise<boolean> {
  if (useEditor.getState().id !== pid) {
    upsertLocal('presentations', await api<Presentation>(`/presentations/${pid}`));
    return true;
  }
  if ((await adoptJobSaves()) !== 'other') return true;
  const latest = await api<Presentation>(`/presentations/${pid}`);
  upsertLocal('presentations', latest);
  const s = useEditor.getState();
  if (s.id !== pid || s.dirty) return false;
  replaceBase(latest);
  return true;
}

/** The toast when unsaved edits kept a re-import's revision out of the editor. */
export const REIMPORT_HELD =
  'You edited slides while the re-import was rebuilding them. The editor still shows your version; save to choose which version to keep.';

/** Follow a re-import job the hub queued (the request's answer, or 'Make editable''s), then take it over. */
export function followReimport(
  pid: string,
  job: Pick<Job, 'id' | 'state' | 'progress' | 'error'>,
  what: ReimportWhat,
  slideId?: string,
  /** Reset slide of a slide that held a picture of shapes: the done message says its shapes are shapes again (Q57.d). */
  heldPicture = false,
): Promise<Job | undefined> {
  track(pid, job, what, slideId);
  return followJob(job.id, {
    getJob: (id) => api<Job>(`/jobs/${id}`),
    wait: (ms) => new Promise((r) => setTimeout(r, ms)),
    seen: (j) => track(pid, j, what, slideId),
    gone: () =>
      useReimport.setState((s) => {
        const { [pid]: _gone, ...runs } = s.runs;
        return { runs };
      }),
    ended: async (j) => {
      if (j.state === 'failed') {
        toast(`${REIMPORT_FAILED[what]}: ${j.error ?? 'unknown error'}`, 'error', 10_000);
        return;
      }
      const r = readReimportResult(j.result);
      let taken = true;
      try {
        if (r?.rev) taken = await takeOver(pid);
      } catch (e) {
        toast(`The re-import is done; reload the presentation to see it (${errorText(e)}).`, 'warn');
        return;
      }
      const m = reimportMessage(what, r, heldPicture);
      if (taken) toast(m.text, m.tone, 8000);
      else toast(`${m.text} ${REIMPORT_HELD}`, 'warn', 12_000);
    },
  });
}

/**
 * Ask the hub for a re-import of the open presentation and follow it: unsaved edits are saved first.
 * Resolves once the job is queued (true) or refused (false).
 */
export async function startReimport(
  p: Pick<Presentation, 'id'>,
  req: PptxReimportReq,
  what: ReimportWhat,
  slideId?: string,
  heldPicture = false,
): Promise<boolean> {
  if (reimportRunning(useReimport.getState().runs[p.id])) {
    toast('A re-import of this presentation is already running.', 'warn');
    return false;
  }
  if (useEditor.getState().dirty && !(await save())) return false;
  let job: Job;
  try {
    job = await requestReimport(p.id, req);
  } catch (e) {
    toast(`${REIMPORT_FAILED[what]}: ${errorText(e)}`, 'error');
    return false;
  }
  void followReimport(p.id, job, what, slideId, heldPicture);
  return true;
}

/** Whether a hub answer is a queued job (a rerouted 'Make editable') rather than a presentation. */
export function isJob(v: unknown): v is Job {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as Job).id === 'string' &&
    typeof (v as Job).kind === 'string' &&
    typeof (v as Job).state === 'string'
  );
}

/**
 * Whether 'Make editable' on this slide rebuilds it from the PowerPoint file (the hub reroutes it to the
 * re-import while the file is stored): a legacy page of a PowerPoint import that is not a native slide.
 */
export function rebuildsFromPptx(
  p: Pick<Presentation, 'source'>,
  slide: Pick<Slide, 'imported' | 'pptx'>,
): boolean {
  const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
  return !!fileId && !!slide.imported && !slide.pptx && slide.imported.fileId === fileId;
}
