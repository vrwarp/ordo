/** Words that a phone put in a box less than a pixel wide get the lyric box (phoneboxes.ts). */
import { DEFAULT_THEME, lyricSlide, type Presentation } from '@ordo/domain';
import { afterEach, expect, it, vi } from 'vitest';
import { LoopsMove } from '../src/loopsmove.ts';
import { repairPhoneBoxes } from '../src/phoneboxes.ts';
import { song, startHub, type TestHub } from './helpers.ts';

let hub: TestHub | undefined;
afterEach(async () => {
  await hub?.cleanup();
  hub = undefined;
});
const boxed = (box: { x: number; y: number; w: number; h: number }): Presentation => {
  const p = song('Grace');
  const slide = lyricSlide('Amazing grace');
  slide.objects[0]!.box = { ...box, rotation: 0 };
  return { ...p, sections: [{ ...p.sections[0]!, slides: [slide, lyricSlide('How sweet')] }] };
};
const boxOf = (id: string) => hub!.lib.presentations.must(id).sections[0]!.slides[0]!.objects[0]!.box;

it('gives them the lyric box in a new version, and leaves every other box alone', async () => {
  hub = await startHub();
  const { lib } = hub;
  const save = (p: Presentation) => lib.savePresentation(p, { create: true });
  const pasted = save(boxed({ x: 0.08, y: 0.25, w: 0.84, h: 0.5 }));
  const text = save(boxed({ x: 0.08, y: 0.28, w: 0.84, h: 0.28 }));
  const other = save(boxed({ x: 0.08, y: 40, w: 0.84, h: 300 }));
  expect(repairPhoneBoxes(lib)).toBe(2);
  for (const was of [pasted, text]) {
    expect(boxOf(was.id)).toEqual(DEFAULT_THEME.lyricBox);
    const now = lib.presentations.must(was.id);
    expect(now.rev).toBe(was.rev + 1);
    expect(now.sections[0]!.slides[1]).toEqual(was.sections[0]!.slides[1]);
    expect(lib.revision(was.id, was.rev).sections).toEqual(was.sections);
  }
  expect(lib.presentations.must(other.id)).toEqual(other);
  expect(repairPhoneBoxes(lib)).toBe(0);
});

it('happens as the hub starts, but not while a service is live', async () => {
  hub = await startHub();
  const p = hub.lib.savePresentation(boxed({ x: 0.08, y: 0.25, w: 0.84, h: 0.5 }), { create: true });
  let live = 'live';
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const move = new LoopsMove(hub.lib, hub.backups, {
    known: () => true,
    live: () => live,
    log: log as never,
  });
  move.start();
  expect(boxOf(p.id).w).toBe(0.84);
  live = 'idle';
  move.onLiveMode();
  expect(boxOf(p.id).w).toBe(DEFAULT_THEME.lyricBox.w);
  expect(log.error).not.toHaveBeenCalled();
});
