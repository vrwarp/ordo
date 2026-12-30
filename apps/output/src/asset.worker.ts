import { isControl, startHeartbeat } from '@ordo/client';
import {
  type AssetToMain,
  type AssetLiveRole,
  type DrawingSwitches,
  type ToAsset,
  setChartsAhead,
  spriteCache,
} from '@ordo/renderer';
import { setFrames } from '@ordo/renderer/frame.ts';
import { setEffectUnits, unitCache } from '@ordo/renderer/units.ts';
import { RANK } from './lanes.ts';
import { unhandled } from './picture-contract.ts';
import { AwayClient, type FromPrepare } from './prepare-away.ts';
import './prepare/tables.ts';
import { registerWordArtLoader } from '@ordo/renderer/text/warpLoader.ts';
import { setLiveBentPictures } from './live-bent.ts';
import { type CounterGlobals, installBitmapCounter, noCount } from './bitmap-count.ts';
import { onSvgRaster, wantsOut } from './asset/files.ts';
import { loadFonts } from './asset/fonts.ts';
import { images } from './asset/kept.ts';
import { lanes, pictureSlices, push } from './asset/lanes.ts';
import { dropLate, remakeUnits } from './asset/late.ts';
import { pictures } from './asset/pictures.ts';
import { assetDetail, run, warmUp } from './asset/run.ts';
import { post, scope, state } from './asset/state.ts';
import {
  NO_HOLD,
  armedSlides,
  endTurnWaits,
  heldSeq,
  hurried,
  lateJobs,
  lateKey,
  rankOf,
  rushed,
  standInsSent,
  type LateJob,
} from './asset/waits.ts';
import { queueWarmUnits, stopWarmUnits, warmPainters, warmQueued } from './asset/warm.ts';

// B3 WordArt: this worker draws warped text bent, its painter loaded with the slide's drawers (prepare step).
registerWordArtLoader();

startHeartbeat(scope);

function usePreparePort(p: MessagePort): void {
  const client = new AwayClient(p, { onBitmap: (b) => state.bitmaps.received(b) });
  p.onmessage = (e: MessageEvent<FromPrepare>) => client.onMessage(e.data);
  state.away = client;
  client.size(state.width, state.height);
}

function onJobMessage(m: ToAsset): void {
  switch (m.t) {
    case 'fonts': {
      const list = m.fonts;
      state.fonts$ = state.fonts$.then(
        () => loadFonts(list),
        () => loadFonts(list),
      );
      state.fonts$.catch((err) => console.error('[ordo asset] fonts', err));
      return;
    }
    case 'job': {
      const job = m.job;
      if (m.role === 'live') {
        // The slides this layer showed before left the screen: their late units are not made now.
        const gone: string[] = [];
        for (const [k, l] of lateJobs)
          if (l.layer === job.layer && k !== job.key) {
            dropLate(k, l);
            gone.push(lateKey(k));
          }
        if (gone.length) {
          lanes.cancel(gone);
          endTurnWaits(gone);
        }
        // A GO stops the warm-up: it goes on once the live work is done (bulk waits for it).
        if (warmQueued) {
          stopWarmUnits();
          queueWarmUnits();
        }
        // A jump while another cue of the layer stays armed: the armed job it would start after stops waiting for
        // units (`rushed`), so the jump is drawn within a unit turn, not after the arm's UNIT_WAIT_MS.
        const pending = new Set(Object.values(lanes.keys()).flat());
        for (const k of armedSlides.keys()) if (!pending.has(k)) armedSlides.delete(k);
        const rush = lanes
          .ahead(`layer ${job.layer}`, RANK.live)
          .filter((k) => k !== job.key && armedSlides.get(k) === job.layer);
        for (const k of rush) rushed.add(k);
        endTurnWaits(rush);
      }
      if (job.kind === 'slide' && (m.role ?? 'armed') === 'armed') armedSlides.set(job.key, job.layer);
      // B1: a picture's fallback (`fallback` ids) waits in the picture queue by its rank (picture-decode.ts).
      if (m.fallback && job.kind === 'slide') {
        pictures.fallback(job, m.role ?? 'live', m.fallback);
        return;
      }
      // Each layer is a chain: its content reaches the renderer in the order its stacks expect.
      push(
        {
          key: job.key,
          chain: `layer ${job.layer}`,
          rank: rankOf(job, m.role),
          gate: state.fonts$,
          run: (steps) => run(job, steps, m.role),
        },
        job.kind === 'slide' ? 'slide' : job.kind === 'image' ? 'image' : 'other',
      );
      return;
    }
    case 'warm': {
      const wj = m.warm;
      push(
        {
          key: wj.key,
          chain: 'warm',
          rank: RANK.bulk,
          gate: state.fonts$,
          run: (s) => warmUp(wj, s).finally(() => hurried.delete(wj.key)),
        },
        'warm',
      );
      return;
    }
    case 'warmUnits':
      // D2-1 warm-up: a live playlist with WordArt loads its painter now, so its cues are rarely drawn flat for want
      // of it (a live job never waits for it). Code only; nothing is drawn.
      warmPainters(m.warm.slides);
      state.warmList = { job: m.warm, next: 0 };
      stopWarmUnits();
      queueWarmUnits();
      return;
    case 'units': {
      // After an asset worker restart: a held slide's parts made again before it is drawn again.
      const job = m.job;
      const running = lateJobs.get(job.key);
      if (job.kind !== 'slide' || (running && !running.ended && !running.stopped)) return;
      // Its slide's late job from now on (pending until planned): a live job of another slide drops it.
      const late: LateJob = {
        layer: job.layer,
        hold: NO_HOLD,
        outstanding: new Set(),
        grew: false,
        fresh: [],
        last: performance.now(),
        ended: false,
        owns: false,
        stopped: false,
        pending: true,
      };
      lateJobs.set(job.key, late);
      const role = m.role;
      const seq = heldSeq.get(`layer ${job.layer} ${role}`) ?? 0;
      push(
        {
          key: lateKey(job.key),
          chain: 'late',
          rank: RANK.late,
          gate: state.fonts$,
          run: (s) => remakeUnits(job, role, late, seq, s),
        },
        'other',
      );
      return;
    }
    case 'hurry': {
      // Only jobs still queued or running: a hurry that arrives after its job is forgotten.
      const pending = new Set(Object.values(lanes.keys()).flat());
      const keys = m.keys.filter((k) => pending.has(k));
      for (const k of keys) {
        hurried.add(k);
        // Track G (deepen C2): its stand-in, already on the render worker as armed content, is the GO's now.
        const layer = standInsSent.get(k);
        if (layer !== undefined && state.port) {
          standInsSent.delete(k);
          state.port.postMessage({ t: 'liveRole', layer, key: k } satisfies AssetLiveRole);
        }
      }
      endTurnWaits(keys);
      return;
    }
    case 'cancel':
      pictures.cancel(m.keys);
      lanes.cancel(m.keys);
      endTurnWaits(m.keys);
      for (const k of m.keys) {
        hurried.delete(k);
        rushed.delete(k);
        standInsSent.delete(k);
      }
      return;
    case 'prune':
      images.prune(new Set(m.keep));
      return;
    // B1 pictures (picture-decode.ts): a picture job, the heartbeat and spans, and test mode's stall.
    case 'picture':
      pictures.picture(m.job);
      return;
    case 'watch':
      pictures.watch(m.gen, m.beatMs, m.sliceMs);
      return;
    case 'wanted':
      wantsOut.get(m.n)?.(m.hash, m.stored);
      return;
    case 'standIn':
      pictures.standIn(m.job, m.meta);
      return;
    case 'rerank':
      pictures.rerank(m.items);
      return;
    case 'admit':
      pictures.admit(m.goAt, m.windowMs, m.go);
      return;
    case 'ping':
      // The watchdog's ping (Q146): answered at this turn with a pong; reading it at all proves the thread turns.
      pictures.ping(m.gen, m.seq);
      return;
    // Main-thread messages (scope.onmessage handles them): named so that a new member fails the build here.
    // `stall` and `chaos` are the host's chaos hooks (test mode only): never honoured from the link port.
    case 'stall':
    case 'chaos':
    case 'bitmapCounts':
    case 'init':
    case 'ports':
    case 'resize':
    case 'svgRaster':
    case 'prepareGone':
      return;
    default:
      unhandled(m);
      return;
  }
}

/** The output's drawing switches (`init`). */
function applyDrawing(d: DrawingSwitches): void {
  state.drawing = {
    ...(d.late === 'next' || d.late === 'fade' ? { late: d.late } : {}),
    ...(d.warm === false ? { warm: false } : {}),
    ...(d.effects === 'base' ? { effects: 'base' as const } : {}),
    ...(d.frame === 'off' ? { frame: 'off' as const } : {}),
    ...(d.arm === 'wait' ? { arm: 'wait' as const } : {}),
    ...(d.standin === 'gpu' ? { standin: 'gpu' as const } : {}),
    ...(d.jump === 'whole' || d.jump === 'standin' ? { jump: d.jump } : {}),
    ...(d.charts === 'inturn' ? { charts: 'inturn' as const } : {}),
    ...(typeof d.unitTurnMs === 'number' && d.unitTurnMs > 0
      ? { unitTurnMs: Math.min(d.unitTurnMs, 5000) }
      : {}),
    ...(typeof d.frameBudgetMs === 'number' && d.frameBudgetMs > 0
      ? { frameBudgetMs: Math.min(d.frameBudgetMs, 60_000) }
      : {}),
    ...(typeof d.standinHoldMs === 'number' && d.standinHoldMs > 0
      ? { standinHoldMs: Math.min(d.standinHoldMs, 10_000) }
      : {}),
  };
  if (state.drawing.warm === false) stopWarmUnits();
  // C6: `?effects=base` draws effects and decorations as 62a1c3a did (geometry units only); each init sets it.
  setEffectUnits(state.drawing.effects !== 'base');
  // `?frame=off` draws a slide past a count cut as before the underlay frame; `?effects=base` promises 62a1c3a's drawing.
  setFrames(state.drawing.frame !== 'off' && state.drawing.effects !== 'base');
  // d/svc 5: `?charts=inturn` lays charts out in the draw turn (0.15.0).
  setChartsAhead(state.drawing.charts !== 'inturn');
}

scope.onmessage = (ev) => {
  const m = ev.data;
  if (isControl(m)) return;
  switch (m.t) {
    case 'init':
      if (m.port) state.port = m.port;
      state.width = m.width;
      state.height = m.height;
      state.token = m.token;
      state.apiPrefix = m.apiPrefix;
      applyDrawing(m.drawing ?? {});
      state.testMode = m.testMode === true;
      if (state.testMode && state.bitmaps === noCount)
        state.bitmaps = installBitmapCounter(globalThis as unknown as CounterGlobals);
      // Track H (H2): a channel to the prepare worker only while the window's switch is on; without one, none.
      if (m.prepare) usePreparePort(m.prepare);
      else state.away = undefined;
      // C2 track M: test mode counts the sprite cache's evictions too (production counts nothing), and takes
      // `?bent=` (`drawing.liveBent`) over LIVE_BENT_PICTURES_ON.
      if (state.testMode) spriteCache.countStats();
      if (state.testMode && typeof m.drawing?.liveBent === 'boolean') setLiveBentPictures(m.drawing.liveBent);
      return;
    case 'bitmapCounts':
      // Test mode's readout: the counters and the bitmaps the caches hold, counted from the caches (the bent texts'
      // pictures among them: bitmaps of the sprite cache's 'warp' share, B3 WordArt).
      scope.postMessage({
        t: 'bitmapCounts',
        id: m.id,
        counts: state.bitmaps.counts(),
        cached: images.size + unitCache.count('unit') + spriteCache.count('warp'),
        ...(state.away ? { away: { ...state.away.stats } } : {}),
        pictureSlices: { ...pictureSlices },
        ...(state.testMode ? { detail: assetDetail() } : {}),
      } satisfies AssetToMain);
      return;
    case 'stall':
      // Test mode's chaos hook (host.ts stallAsset, the watchdog's e2e): only from the main thread, only in test mode.
      if (state.testMode) pictures.stall(m.ms);
      return;
    case 'chaos':
      // The e2e arms' picture hooks: only from the main thread, only in test mode.
      if (state.testMode) {
        const { t: _t, ...hooks } = m;
        state.chaos = { ...state.chaos, ...hooks };
      }
      return;
    case 'ports':
      // Only the channels whose other end restarted come (wire-plan.ts): a fresh asset worker gets both; after a
      // render restart only `render` comes, and the link channel (its jobs in flight) stays.
      try {
        if (m.render) state.port?.close();
        if (m.link) state.linkPort?.close();
      } catch {
        /* closed */
      }
      if (m.render) state.port = m.render;
      if (m.link) {
        state.linkPort = m.link;
        state.linkPort.onmessage = (e: MessageEvent<ToAsset>) => onJobMessage(e.data);
      }
      // The switches this worker draws with, for the link's diagnostics.
      post({ t: 'drawing', switches: state.drawing });
      return;
    case 'resize':
      state.width = m.width;
      state.height = m.height;
      state.away?.size(state.width, state.height);
      return;
    case 'prepareGone':
      // Review live-1: the window saw the prepare worker die; what waits on it falls back now, not after 2 s.
      state.away?.gone();
      return;
    case 'svgRaster':
      onSvgRaster(m);
      return;
    default:
      onJobMessage(m);
  }
};
