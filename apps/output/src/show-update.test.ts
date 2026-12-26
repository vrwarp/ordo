import { LOOK_MAIN, type LiveState, type ResolvedPlaylist } from '@ordo/domain';
import { reduce } from '@ordo/live-state';
import { planFrame } from '@ordo/renderer';
import { expect, it } from 'vitest';
import { liveState } from '../../../packages/renderer/src/fixtures.test-util.ts';

/** **Update show** (design/31 W7) on a screen: what is on it has the same keys, so nothing of it is drawn again. */
it('an update leaves every layer’s key as it is, and the slide after it is the new one', () => {
  const start = liveState();
  const at = start.cues.findIndex((c, i) => c.kind === 'slide' && start.cues[i + 1]?.itemId === c.itemId);
  const s: LiveState = reduce(start, { k: 'go', cueIndex: at + 1, at: 1000 });
  const cue = s.cues[at + 1]!;
  const p = s.resolved!.presentations[cue.presentationId!]!;
  // Every slide of the deck written anew, behind a new first one.
  const sections = p.sections.map((sec, i) => ({
    ...sec,
    slides: [
      ...(i ? [] : [{ ...sec.slides[0]!, id: 'new' }]),
      ...sec.slides.map((x) => ({
        ...x,
        objects: x.objects.map((o) => (o.type === 'text' ? { ...o, text: `${o.text} anew` } : o)),
      })),
    ],
  }));
  const newer: ResolvedPlaylist = {
    ...s.resolved!,
    manifestId: 'newer',
    presentations: { ...s.resolved!.presentations, [p.id]: { ...p, sections } },
  };
  const updated = reduce(s, { k: 'goLive', resolved: newer, keep: true, at: 5000 });
  expect(updated.live).not.toBe(s.live);
  const [was, now] = [planFrame(s, LOOK_MAIN), planFrame(updated, LOOK_MAIN)];
  expect(now.slide.key).toBe(was.slide.key);
  for (const layer of ['background', 'slide', 'lowerThird', 'media', 'audio'] as const)
    expect({ layer, key: now[layer].key, at: now[layer].at }).toEqual({
      layer,
      key: was[layer].key,
      at: was[layer].at,
    });
  expect(now.slide.desc?.slide).toEqual(was.slide.desc?.slide);
  const again = planFrame(reduce(updated, { k: 'go', cueIndex: updated.live!, at: 6000 }), LOOK_MAIN);
  expect(again.slide.key).not.toBe(was.slide.key);
  expect(JSON.stringify(again.slide.desc?.slide)).toContain(' anew');
});
