/**
 * The edit layer (EDIT_LAYER_ON): what the canvas draws from snapshots while some of its objects change, and when those
 * snapshots are made.
 */
import type { SlideObject } from '@ordo/domain';
import type Konva from 'konva';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { BurstTracker, splitEditLayer } from '../editLayer.ts';
import { SplitDraw, splitDeps, type SplitLayer } from '../editLayerDraw.ts';
import { useEditorOptions } from '../editorTools.ts';
import { whenIdle } from './whenIdle.ts';

/** `nodes` are the objects' nodes, by id, on `objectsLayer`; `transformer` the selection's. */
export function useEditLayer(props: {
  objects: SlideObject[];
  objectIds: string[];
  measured: boolean;
  nodes: RefObject<Map<string, Konva.Shape>>;
  objectsLayer: RefObject<Konva.Layer | null>;
  transformer: RefObject<Konva.Transformer | null>;
}) {
  const { objects, objectIds, measured, nodes, objectsLayer, transformer: tr } = props;
  // ed1 EP-1/EP-2 (EDIT_LAYER_ON), rebuilt in close-016 ed2-rebuild: while objects are in an edit burst, the objects
  // layer draws the objects under and over the burst from two snapshots and the burst's objects (and the handles)
  // live (editLayerDraw.ts). The React tree is the one of the switch off: no object moves between layers, so none
  // is remounted entering or leaving a burst. Off: no snapshots (0.15.0).
  const editLayerOn = useEditorOptions().editLayer;
  const bursts = useRef<BurstTracker | null>(null);
  let hot: ReadonlySet<string> = new Set();
  if (editLayerOn) {
    bursts.current ??= new BurstTracker();
    hot = bursts.current.update(objects, performance.now());
  }
  // The burst run: the objects in burst (with the selection), and those between them in z order.
  const editIds = editLayerOn ? splitEditLayer(objects, hot, objectIds).edit.map((o) => o.id) : [];
  const split = useRef<SplitDraw | null>(null);
  const splitIds = useRef<ReadonlySet<string>>(new Set());
  // The burst settled (no change for CACHE_SETTLE_MS): the layer drawn whole again, without a React render of the
  // canvas (its scheduler task was the settle's extra cost: 2-10 ms measured; the edited node re-caches itself,
  // ObjectNode). The tracker reads the burst as over at the next render.
  // While no burst is on: the snapshots the selection's first burst will use, drawn when the editor is idle (so that
  // burst's first frame copies them instead of drawing every other object), with the ids whose drawing does not make
  // them stale (the selection's run). Asked again after a selection change, a burst, or another object drawn anew.
  const latest = useRef({ ids: objectIds, objects });
  latest.current = { ids: objectIds, objects };
  const prebuiltIds = useRef<ReadonlySet<string>>(new Set());
  const prebuildAsked = useRef(false);
  const askPrebuild = useCallback(() => {
    if (prebuildAsked.current) return;
    prebuildAsked.current = true;
    whenIdle(() => {
      prebuildAsked.current = false;
      const s = split.current;
      if (!s || splitIds.current.size > 0) return;
      const { ids, objects } = latest.current;
      const run = new Set(splitEditLayer(objects, new Set(ids), ids).edit.map((o) => o.id));
      prebuiltIds.current = run;
      s.prebuild(run, new Set(objects.map((o) => o.id)), (id) => nodes.current.get(id));
    });
  }, [nodes]);
  const endBurst = useCallback(() => {
    const s = split.current;
    if (!s || splitIds.current.size === 0) return;
    splitIds.current = new Set();
    s.setBurst(undefined, new Set(), () => undefined);
    objectsLayer.current?.batchDraw();
    // Made again for the next burst if the canvas changed size meanwhile.
    whenIdle(() => {
      if (split.current === s) s.prepare();
    });
    askPrebuild();
  }, [askPrebuild, objectsLayer]);
  const settleAt = bursts.current?.settleAt();
  useEffect(() => {
    if (settleAt === undefined) return;
    const t = setTimeout(endBurst, Math.max(0, settleAt - performance.now()) + 1);
    return () => clearTimeout(t);
  }, [settleAt, endBurst]);
  useLayoutEffect(() => {
    const layer = objectsLayer.current;
    if (!editLayerOn || !measured || !layer) return;
    const s = new SplitDraw(
      layer as unknown as SplitLayer,
      splitDeps(() => tr.current),
    );
    split.current = s;
    // The snapshot canvases made while the editor is idle, not in a burst's first frame.
    const idle = whenIdle(() => s.prepare());
    askPrebuild();
    return () => {
      idle();
      s.dispose();
      if (split.current === s) split.current = null;
      layer.batchDraw();
    };
  }, [editLayerOn, measured, askPrebuild, objectsLayer, tr]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new selection asks for its snapshots
  useEffect(() => {
    if (split.current) askPrebuild();
  }, [objectIds, askPrebuild]);
  // After each commit (the nodes are mounted): the burst run, every object, their nodes; none (a burst over before
  // its settle timer, a selection change): as at the settle.
  useLayoutEffect(() => {
    const s = split.current;
    if (!s) return;
    if (editIds.length === 0) {
      endBurst();
      return;
    }
    splitIds.current = new Set(editIds);
    s.setBurst(splitIds.current, new Set(objects.map((o) => o.id)), (id) => nodes.current.get(id));
  });
  // An object outside the burst run (or, between bursts, outside the selection's run) drawn anew (ObjectNode
  // `onDrawn`): the snapshots are stale; between bursts they are drawn again when idle.
  const onDrawn = useCallback(
    (id: string) => {
      const inBurst = splitIds.current.size > 0;
      if ((inBurst ? splitIds.current : prebuiltIds.current).has(id)) return;
      split.current?.invalidate();
      if (!inBurst) askPrebuild();
    },
    [askPrebuild],
  );
  return { editLayerOn, onDrawn };
}
