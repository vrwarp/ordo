/**
 * Worker thread of the CPU pool (pool.ts): ProPresenter decode (with its RTF), PPTX XML text extraction, the
 * pptx-preview annotation of a deck, font table parsing and the native PowerPoint import's tasks (pptx/). Built as its own bundle entry
 * (dist/cpu.worker.js); run from source under tsx in dev.
 * Messages: { id, kind, input } in, { id, ok, result | error } out. Messages tagged `__ordo` are ignored.
 */
import { parentPort } from 'node:worker_threads';
import { extractPptxText, importPro7, type Pro7ImportOptions } from '@ordo/importers';
import { annotatePptx } from '@ordo/pptx-render/annotate.ts';
import { readEmbeddedFontRefs } from '@ordo/pptx-scene/deck.ts';
import { openPackage } from '@ordo/pptx-scene/opc.ts';
import { eotTask } from './fonts/eot.ts';
import { readFontFace } from './fonts/sfnt.ts';
import { artTask } from './pptx/art.ts';
import { bakeTask } from './pptx/bakeTask.ts';
import { type ClientSceneTaskInput, clientSceneTask } from './pptx/clientScene.ts';
import { metafileTask } from './pptx/metafileTask.ts';
import { renderCopyTask } from './pptx/renderCopyTask.ts';
import { layoutsTask, sceneTask } from './pptx/sceneTask.ts';
import type {
  ArtTaskInput,
  BakeTaskInput,
  RenderCopyTaskInput,
  LayoutsTaskInput,
  MetafileTaskInput,
  SceneTaskInput,
} from './pptx/shared.ts';
import {
  type PrerenderKeysTaskInput,
  prerenderKeysTask,
  type SlideFileTaskInput,
  slideFileTask,
} from './slidetasks.ts';

type Req = { id: number; kind: string; input: Record<string, unknown>; __ordo?: unknown };

async function handle(m: Req): Promise<unknown> {
  switch (m.kind) {
    case 'pro7':
      return importPro7(
        m.input.files as Map<string, Uint8Array>,
        (m.input.opts as Pro7ImportOptions | undefined) ?? {},
      );
    case 'pptx':
      return extractPptxText(m.input.buf as Uint8Array);
    case 'pptx-annotate':
      return annotatePptx(m.input.buf as Uint8Array);
    case 'font':
      return readFontFace(m.input.buf as Uint8Array);
    case 'pptx-font-refs':
      return readEmbeddedFontRefs(openPackage(m.input.parts as Map<string, Uint8Array>));
    case 'eot':
      return eotTask(m.input as { buf: Uint8Array; part: string; contentType?: string });
    case 'pptx-scene':
      return sceneTask(m.input as unknown as SceneTaskInput);
    case 'pptx-layouts':
      return layoutsTask(m.input as unknown as LayoutsTaskInput);
    case 'pptx-render-copy':
      return renderCopyTask(m.input as unknown as RenderCopyTaskInput);
    case 'pptx-art':
      return artTask(m.input as unknown as ArtTaskInput);
    case 'pptx-bake':
      return bakeTask(m.input as unknown as BakeTaskInput);
    case 'pptx-metafile':
      return metafileTask(m.input as unknown as MetafileTaskInput);
    case 'pptx-client-scene':
      return clientSceneTask(m.input as unknown as ClientSceneTaskInput);
    case 'slide-file':
      return slideFileTask(m.input as unknown as SlideFileTaskInput);
    case 'prerender-keys':
      return prerenderKeysTask(m.input as unknown as PrerenderKeysTaskInput);
    default:
      throw new Error(`unknown task ${m.kind}`);
  }
}

parentPort?.on('message', (m: Req) => {
  if (!m || typeof m !== 'object' || '__ordo' in m) return;
  handle(m).then(
    (result) => parentPort?.postMessage({ id: m.id, ok: true, result }),
    (e: unknown) =>
      parentPort?.postMessage({ id: m.id, ok: false, error: e instanceof Error ? e.message : String(e) }),
  );
});
