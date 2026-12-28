import { ApiFailure, type AwayApi, hubGone, setAwayApi } from '@ordo/client';
import type { Job } from '@ordo/protocol';
import { answersAway } from '@ordo/local-hub/away.ts';
import { diffLibrary, emptyLibrary } from '../core/libraryStore.ts';
import type { SavedHere } from '../core/waiting.ts';
import type { LibraryData } from '../lib/libraryData.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import type { AwayIn, AwayOut } from '../workers/away.worker.ts';

/*
 * Booth goes on importing and editing while its hub is away (design/40 step 5). The pages ask the hub's API as ever; what this
 * computer can do by itself is answered by a worker here, and what it saves is kept for the hub (`core/waiting.ts`).
 */

/** How long after the page opened the hub is still expected: until then a request is sent to it first. */
const FIRST_MS = 8000;
/** A hub that only started again answers what was asked before by then. */
const GONE_MS = 1500;
const opened = Date.now();

/** The hub cannot be reached, and it is not that it wants a sign-in. */
export function hubAway(): boolean {
  const l = useLive.getState();
  return installed && !l.hubConnected && !l.hubRefused && (l.everConnected || Date.now() - opened > FIRST_MS);
}
let installed = false;
/** This page answers for itself when the hub does not. */
export const canAnswer = (): boolean => installed;

/** What was made or changed here waits for the hub: until it has it, this computer's is the one to read and change. */
const waitsHere = (path: string) => {
  const [, kind, id] = path.replace(/\?.*$/, '').split('/');
  if (!id) return undefined;
  return useLive
    .getState()
    .changes.find(
      (w) =>
        w.kind === 'save' &&
        w.state === 'waiting' &&
        w.of === id &&
        kind === (w.what === 'media' ? 'media' : `${w.what}s`),
    );
};

/** The imports that ran here: only this computer knows them. */
const jobs = new Set<string>();
/** An import form that was read for this computer: its videos were tried here (`sendDocument.ts`). */
export const FOR_HERE = 'here';

const noAnswer = (e: unknown): boolean =>
  e instanceof ApiFailure ? e.status === 0 && e.code === 'network' : e instanceof TypeError;

const refuse = (message: string): Promise<Response> =>
  Promise.resolve(
    new Response(JSON.stringify({ error: { code: 'no_hub', message } }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    }),
  );

export function answerHere(ask: (r: Parameters<AwayApi>[0]) => Promise<Response>): AwayApi {
  return (r, failed) => {
    if (!answersAway(r.method, r.path)) return undefined;
    if (r.path.startsWith('/import/document')) return r.form?.has(FOR_HERE) ? ask(r) : undefined;
    if (r.path.startsWith('/jobs/')) return jobs.has(r.path.slice(6)) ? ask(r) : undefined;
    const waiting = waitsHere(r.path);
    if (r.method === 'DELETE') {
      // The hub has it too, and may have it in use: it is the hub's to delete.
      if (waiting?.isNew) return ask(r);
      return hubAway()
        ? refuse('The hub has this too, and this computer cannot reach it. Delete it once the hub is back.')
        : undefined;
    }
    return waiting || hubAway() || (failed !== undefined && noAnswer(failed)) ? ask(r) : undefined;
  };
}

/** Installed once for the page of a computer that runs services. */
export function installAway(saveHere: (saves: SavedHere[]) => Promise<void>): () => void {
  let worker: Worker | undefined;
  let sent: LibraryData = emptyLibrary();
  let n = 0;
  const waiting = new Map<number, { done: (m: AwayOut) => void; fail: (e: Error) => void }>();
  const start = (): Worker => {
    if (worker) return worker;
    const w = new Worker(new URL('../workers/away.worker.ts', import.meta.url), {
      type: 'module',
      name: 'ordo-away',
    });
    w.onmessage = (ev: MessageEvent<AwayOut>) => {
      waiting.get(ev.data.id)?.done(ev.data);
      waiting.delete(ev.data.id);
    };
    w.onerror = (e) => {
      w.terminate();
      if (worker === w) worker = undefined;
      sent = emptyLibrary();
      for (const q of waiting.values()) q.fail(new Error(e.message || 'This computer could not do it.'));
      waiting.clear();
    };
    worker = w;
    return w;
  };
  const ask = async (r: Parameters<AwayApi>[0]): Promise<Response> => {
    const w = start();
    const now = useLibrary.getState().data;
    const lib = diffLibrary(sent, now) ?? undefined;
    sent = now;
    const id = ++n;
    const m = await new Promise<AwayOut>((done, fail) => {
      waiting.set(id, { done, fail });
      w.postMessage({
        id,
        method: r.method,
        path: r.path,
        ...(r.body !== undefined ? { json: JSON.stringify(r.body) } : {}),
        ...(r.form
          ? { form: [...r.form].map(([k, v]) => [k, v, v instanceof File ? v.name : undefined]) }
          : {}),
        ...(lib ? { lib } : {}),
      } as AwayIn);
    });
    // Written down before anybody is told that it is saved.
    if (m.saves.length) await saveHere(m.saves);
    if (r.path.startsWith('/import/') && m.status === 202) jobs.add((JSON.parse(m.body) as Job).id);
    return new Response(m.status === 204 ? null : m.body, {
      status: m.status,
      headers: { 'content-type': 'application/json' },
    });
  };
  installed = true;
  setAwayApi(answerHere(ask));
  const off = useLive.subscribe((l, was) => {
    if (was.hubConnected && !l.hubConnected && !l.hubRefused)
      setTimeout(() => hubAway() && hubGone((r) => answersAway(r.method, r.path)), GONE_MS);
  });
  return () => {
    off();
    installed = false;
    setAwayApi(undefined);
    worker?.terminate();
  };
}
