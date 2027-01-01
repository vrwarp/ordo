import {
  DRAW_OVERRIDE_MAX,
  type LiveState,
  PENDING_TEXT_EDITS_MAX,
  PRERENDERED_MAX,
  STALE_PICTURES_MAX,
} from '@ordo/domain';

import { soundReaches } from './carry.ts';

/**
 * Structural invariants of a live state (design/25). Every window checks them after applying a change;
 * a violation means its state cannot be trusted: resync first, restart if that does not clear it.
 * Returns human-readable violations, empty when the state is sound. Never throws.
 */
export function checkInvariants(s: LiveState): string[] {
  const v: string[] = [];
  try {
    if (!Number.isInteger(s.seq) || s.seq < 0) v.push(`seq ${s.seq} is not a non-negative integer`);
    if (s.mode !== 'idle' && s.mode !== 'live') v.push(`mode ${String(s.mode)} is unknown`);
    if (!Array.isArray(s.cues)) {
      v.push('cues is not an array');
      return v;
    }
    const n = s.cues.length;
    if (s.mode === 'idle' && n > 0) v.push('idle state has cues');
    if (s.mode === 'live' && !s.resolved) v.push('live state has no resolved playlist');
    s.cues.forEach((c, i) => {
      if (c?.index !== i) v.push(`cue at ${i} has index ${c?.index}`);
      // Only a PowerPoint slide is hidden (design/27 §9); navigation reads nothing else as hidden.
      if (c?.hidden !== undefined && (c.hidden !== true || c.kind !== 'slide'))
        v.push(`cue ${i} is flagged hidden but is not a hidden slide`);
    });
    const inRange = (x: number | undefined, what: string) => {
      if (x !== undefined && (!Number.isInteger(x) || x < 0 || x >= n))
        v.push(`${what} ${x} out of range (0..${n - 1})`);
    };
    inRange(s.live, 'live');
    inRange(s.armed, 'armed');
    if (s.step !== undefined) {
      const clicks = s.live === undefined ? undefined : s.cues[s.live]?.clicks;
      if (clicks === undefined) v.push('a step is set but the live cue has no clicks');
      else if (!Number.isInteger(s.step.n) || s.step.n < 0 || s.step.n > clicks)
        v.push(`step ${s.step.n} out of range (0..${clicks})`);
    }
    const slide = s.layers?.slide?.content;
    if (slide) {
      inRange(slide.cueIndex, 'slide layer cue');
      const c = s.cues[slide.cueIndex];
      if (c && c.slideId !== slide.slideId)
        v.push(`slide layer slide ${slide.slideId} does not match cue ${slide.cueIndex}`);
    }
    const media = s.layers?.media?.content;
    if (media) {
      inRange(media.cueIndex, 'media layer cue');
      if (s.resolved && !s.resolved.media[media.mediaId])
        v.push(`media layer references unknown media ${media.mediaId}`);
      // A slide's own video (design/27 §8) plays in the box of the slide the slide layer shows.
      if (media.objectId !== undefined) {
        const c = s.cues[media.cueIndex];
        if (c && (c.mediaObjectId !== media.objectId || c.mediaId !== media.mediaId))
          v.push(`media layer object ${media.objectId} is not cue ${media.cueIndex}'s video`);
        if (slide?.cueIndex !== media.cueIndex)
          v.push(`media layer plays in cue ${media.cueIndex} but the slide layer shows ${slide?.cueIndex}`);
      }
    }
    const bg = s.layers?.background?.content;
    if (bg && s.resolved && !s.resolved.media[bg.mediaId])
      v.push(`background references unknown media ${bg.mediaId}`);
    const audio = s.audio?.content;
    if (audio) {
      inRange(audio.cueIndex, 'audio cue');
      if (s.resolved && !s.resolved.media[audio.mediaId])
        v.push(`audio references unknown media ${audio.mediaId}`);
      // A slide's own sound plays only while the live cue is within [its cue, untilCue].
      if (audio.slideOwned) {
        const until = audio.untilCue ?? audio.cueIndex;
        inRange(until, 'slide sound until cue');
        if (until < audio.cueIndex)
          v.push(`slide sound until cue ${until} is before its cue ${audio.cueIndex}`);
        const own = s.cues[audio.cueIndex]?.slideAudio;
        // A music playlist is on any of its songs.
        if (audio.song !== undefined ? !own?.list : own?.mediaId !== audio.mediaId)
          v.push(`slide sound ${audio.mediaId} is not cue ${audio.cueIndex}'s sound`);
        if (!soundReaches({ live: s.live, gone: s.held?.gone }, audio.fromCue ?? audio.cueIndex, until))
          v.push(`slide sound of cue ${audio.cueIndex} plays while cue ${s.live} is live`);
      }
    }
    for (const [name, layer] of Object.entries(s.layers ?? {})) {
      if (!layer || !Number.isFinite(layer.at)) v.push(`layer ${name} has no finite at`);
      else if (layer.seq > s.seq) v.push(`layer ${name} seq ${layer.seq} is ahead of state seq ${s.seq}`);
    }
    if (!Array.isArray(s.messages)) v.push('messages is not an array');
    else if (s.messages.length > 50) v.push(`${s.messages.length} messages exceed the bound`);
    if (s.props?.countdownTimerId && !s.timers?.[s.props.countdownTimerId])
      v.push('countdown prop references an unknown timer');
    // design/29 §1.7: what a service adds about its pictures is bounded and ends with it.
    if (s.prerendered !== undefined) {
      if (!Array.isArray(s.prerendered) || s.prerendered.length > PRERENDERED_MAX)
        v.push('prerendered images exceed the bound');
      else if (s.mode === 'idle' && s.prerendered.length) v.push('idle state has prerendered images');
    }
    if (s.drawOverride !== undefined) {
      if (!Array.isArray(s.drawOverride) || s.drawOverride.length > DRAW_OVERRIDE_MAX)
        v.push('draw overrides exceed the bound');
      else if (s.mode === 'idle' && s.drawOverride.length) v.push('idle state has draw overrides');
    }
    if (s.stalePictures !== undefined) {
      if (!Array.isArray(s.stalePictures) || s.stalePictures.length > STALE_PICTURES_MAX)
        v.push('stale images exceed the bound');
      else if (s.mode === 'idle' && s.stalePictures.length) v.push('idle state has stale images');
    }
    if (s.pendingTextEdits !== undefined) {
      if (!Array.isArray(s.pendingTextEdits) || s.pendingTextEdits.length > PENDING_TEXT_EDITS_MAX)
        v.push('waiting text fixes exceed the bound');
      else if (s.mode === 'idle' && s.pendingTextEdits.length) v.push('idle state has waiting text fixes');
    }
    if (s.back) {
      if (s.mode === 'idle') v.push('idle state has something shown for once');
      else if (s.live !== undefined && s.cues[s.live]?.itemId !== s.back.itemId)
        v.push('what is shown for once is not live');
      inRange(s.back.cueIndex, 'the cue after what is shown for once');
    }
    if (s.passage) {
      const { index, slides } = s.passage;
      if (s.mode === 'idle') v.push('idle state has a passage');
      if (!Number.isInteger(index) || index < 0 || index >= slides.length)
        v.push(`part ${index} of the passage is out of range (0..${slides.length - 1})`);
    }
    if (s.held) {
      const c = s.live === undefined ? undefined : s.cues[s.live];
      if (s.mode === 'idle') v.push('idle state has a held slide');
      else if (c?.kind !== 'slide' || !s.held.deck.sections[0]?.slides.some((x) => x.id === c.slideId))
        v.push('the held slide is not the live one');
      else if (s.held.gone !== undefined && (s.live !== n - 1 || s.held.gone < 0 || s.held.gone >= n))
        v.push(`the deleted slide's place ${s.held.gone} is out of range`);
    }
    if (s.blackout !== undefined) {
      if (typeof s.blackout !== 'boolean') v.push('blackout is not a boolean');
      else if (s.mode === 'idle' && s.blackout) v.push('idle state has blackout');
    }
    if (s.blankText !== undefined) {
      if (typeof s.blankText !== 'boolean') v.push('blankText is not a boolean');
      else if (s.mode === 'idle' && s.blankText) v.push('idle state has blankText');
      else if (s.blankText && s.layers?.slide?.content)
        v.push('blankText is on while slide layer has content');
    }
  } catch (err) {
    v.push(`invariant check threw: ${(err as Error).message}`);
  }
  return v;
}
