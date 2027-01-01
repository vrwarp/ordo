import type { LiveEvent, LiveState } from '@ordo/domain';

// ---- Guards against malformed input (hub journal corruption, a stale client, a hostile peer) ----

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function isNum(x: unknown): x is number {
  return typeof x === 'number' && Number.isFinite(x);
}

function isLayer(x: unknown): boolean {
  return (
    isObj(x) && 'content' in x && isNum(x.at) && isNum(x.seq) && (x.content === null || isObj(x.content))
  );
}

function isIndex(x: unknown): boolean {
  return x === undefined || (isNum(x) && Number.isInteger(x) && x >= 0);
}

function isSlides(x: unknown): boolean {
  return Array.isArray(x) && x.length > 0 && x.every((s) => isObj(s) && Array.isArray(s.objects));
}

/**
 * Cheap structural check of a LiveState (every field the reducer and renderers dereference without a guard).
 * Not a full schema validation: cue and content internals are not inspected.
 */
export function isLiveStateShape(x: unknown): x is LiveState {
  if (!isObj(x)) return false;
  if (!isNum(x.seq) || (x.mode !== 'idle' && x.mode !== 'live')) return false;
  if (!Array.isArray(x.cues) || !isIndex(x.live) || !isIndex(x.armed)) return false;
  const layers = x.layers;
  if (!isObj(layers)) return false;
  for (const k of ['background', 'slide', 'lowerThird', 'media'] as const)
    if (!isLayer(layers[k])) return false;
  const props = x.props;
  if (!isObj(props) || typeof props.logo !== 'boolean' || !isNum(props.at) || !isNum(props.seq)) return false;
  if (!isLayer(x.audio)) return false;
  if (!isObj(x.timers) || !Array.isArray(x.messages) || typeof x.black !== 'boolean') return false;
  if (x.music !== undefined && !isObj(x.music)) return false;
  if (x.stageTimer !== undefined) {
    const t = x.stageTimer;
    if (!isObj(t) || !isNum(t.lengthMs) || !isNum(t.elapsedMs) || typeof t.running !== 'boolean')
      return false;
    if (t.running && !isNum(t.startedAt)) return false;
  }
  if (x.stageTimers !== undefined && !isObj(x.stageTimers)) return false;
  if (x.step !== undefined && !(isObj(x.step) && isIndex(x.step.n) && isNum(x.step.at))) return false;
  if (!isIndex(x.countdownTurn)) return false;
  if (x.blankText !== undefined && typeof x.blankText !== 'boolean') return false;
  if (x.blackout !== undefined && typeof x.blackout !== 'boolean') return false;
  if (x.passage !== undefined) {
    const p = x.passage;
    if (!isObj(p) || typeof p.id !== 'string' || !isSlides(p.slides) || !isIndex(p.index)) return false;
    if (!isNum(p.index) || p.index >= (p.slides as unknown[]).length || !isNum(p.at) || !isNum(p.seq))
      return false;
  }
  if (x.back !== undefined && !(isObj(x.back) && typeof x.back.itemId === 'string' && isNum(x.back.cueIndex)))
    return false;
  if (x.held !== undefined && !(isObj(x.held) && isObj(x.held.deck) && Array.isArray(x.held.deck.sections)))
    return false;
  if (x.prerendered !== undefined && !Array.isArray(x.prerendered)) return false;
  if (x.drawOverride !== undefined && !Array.isArray(x.drawOverride)) return false;
  if (x.stalePictures !== undefined && !Array.isArray(x.stalePictures)) return false;
  if (x.pendingTextEdits !== undefined && !Array.isArray(x.pendingTextEdits)) return false;
  if (x.resolved !== undefined) {
    const r = x.resolved;
    if (!isObj(r) || !isObj(r.playlist) || !Array.isArray(r.playlist.items)) return false;
    if (!isObj(r.presentations) || !isObj(r.media)) return false;
  }
  return true;
}

/** Cheap structural check of a LiveEvent: a known kind and the fields the reducer dereferences. */
export function isLiveEventShape(x: unknown): x is LiveEvent {
  if (!isObj(x) || typeof x.k !== 'string') return false;
  const needsAt =
    x.k !== 'goLive' &&
    x.k !== 'select' &&
    x.k !== 'message.dismiss' &&
    x.k !== 'message.clear' &&
    x.k !== 'prerender.add' &&
    x.k !== 'prerender.use' &&
    x.k !== 'item.skip' &&
    x.k !== 'item.band' &&
    x.k !== 'looks.show' &&
    x.k !== 'item.arrange' &&
    x.k !== 'item.hideSlides' &&
    x.k !== 'slide.editText';
  if (needsAt && !isNum(x.at)) return false;
  switch (x.k) {
    case 'goLive': {
      const r = x.resolved;
      return (
        isObj(r) &&
        isObj(r.playlist) &&
        Array.isArray(r.playlist.items) &&
        isObj(r.presentations) &&
        isObj(r.media) &&
        (x.keep === undefined || (x.keep === true && isNum(x.at))) &&
        (x.aside === undefined || typeof x.aside === 'string')
      );
    }
    case 'select':
    case 'go':
    case 'media.ended':
    case 'audio.ended':
      return isNum(x.cueIndex);
    case 'goToSection':
      return isNum(x.sectionIndex);
    case 'clear':
      return typeof x.layer === 'string';
    case 'blankText':
    case 'blackout':
      return x.on === undefined || typeof x.on === 'boolean';
    case 'passage.show':
      return typeof x.id === 'string' && typeof x.title === 'string' && isSlides(x.slides) && isNum(x.index);
    case 'passage.part':
      return isNum(x.index);
    case 'lowerThird':
      return typeof x.text === 'string';
    case 'timer.start':
    case 'timer.stop':
    case 'timer.reset':
      return typeof x.timerId === 'string';
    case 'stageTimer.start':
      return isNum(x.lengthMs) && typeof x.warn === 'boolean';
    case 'stageTimer.warn':
      return typeof x.on === 'boolean';
    case 'stageTimer.stop':
    case 'stageTimer.resume':
    case 'stageTimer.reset':
    case 'stageTimer.clear':
      return true;
    case 'message.send':
      return typeof x.id === 'string' && typeof x.text === 'string';
    case 'message.dismiss':
      return typeof x.id === 'string';
    case 'prerender.add':
      return (
        typeof x.presentationId === 'string' &&
        typeof x.slideId === 'string' &&
        typeof x.key === 'string' &&
        typeof x.file === 'string' &&
        isNum(x.size)
      );
    case 'prerender.use':
      return typeof x.presentationId === 'string' && typeof x.slideId === 'string';
    case 'item.skip':
      return typeof x.itemId === 'string' && typeof x.skipped === 'boolean';
    case 'looks.show':
      return (
        Array.isArray(x.looks) &&
        (x.media === undefined || Array.isArray(x.media)) &&
        (x.fonts === undefined || Array.isArray(x.fonts))
      );
    case 'item.arrange':
      return typeof x.itemId === 'string' && (x.sections === null || Array.isArray(x.sections));
    case 'item.band':
      return typeof x.itemId === 'string' && (x.band === null || isObj(x.band));
    case 'rehearse':
    case 'rehearse.audience':
      return typeof x.on === 'boolean';
    case 'item.hideSlides':
      return typeof x.itemId === 'string' && Array.isArray(x.hiddenSlides);
    case 'trigger.run':
      return typeof x.itemId === 'string';
    case 'lights.step':
      return x.by === -1 || x.by === 0 || x.by === 1;
    case 'slide.editText':
      return (
        typeof x.presentationId === 'string' &&
        typeof x.slideId === 'string' &&
        typeof x.objectId === 'string' &&
        typeof x.text === 'string'
      );
    case 'endService':
    case 'next':
    case 'prev':
    case 'nextItem':
    case 'prevItem':
    case 'passage.end':
    case 'logo':
    case 'media.play':
    case 'media.pause':
    case 'media.restart':
    case 'audio.stop':
    case 'music.next':
    case 'music.play':
    case 'message.clear':
      return true;
    default:
      return false;
  }
}
