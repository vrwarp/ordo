/**
 * The compact layout's Live now strip (design/28 §2.2, decision 12, §10 item 9; src/lib/liveStrip.ts): the live
 * plan, never a cue label or slide text; unknown when offline or when the
 * source fails; hidden when idle or before the first answer.
 */
import { describe, expect, it } from 'vitest';
import { liveSheetText, liveStrip } from '../src/lib/liveStrip.ts';
import { fromSummary } from '../src/lib/venueLive.ts';

const base = { status: 'ok' as const, online: true, sessionOffline: false };

describe('liveStrip', () => {
  it('names the plan, and says that it can be changed for next time', () => {
    const s = liveStrip({ ...base, live: { playlistName: 'Sunday Service' } });
    expect(s).toEqual({ kind: 'live', text: 'Live at the venue: Sunday Service', name: 'Sunday Service' });
    expect(liveSheetText(s)).toContain('Sunday Service can be changed all the same');
    expect(liveSheetText(s)).toContain('for next time');
  });

  it('never carries the cue label, even from a summary that has one', () => {
    const live = fromSummary({
      seq: 4,
      mode: 'live',
      playlistId: 'p1',
      playlistName: 'Sunday Service',
      liveLabel: 'Amazing grace how sweet the sound',
      lockedPresentationIds: ['s1'],
    });
    expect(live?.cueLabel).toBe('Amazing grace how sweet the sound');
    const s = liveStrip({ ...base, live });
    expect(JSON.stringify(s)).not.toContain('Amazing grace');
    expect(liveSheetText(s)).not.toContain('Amazing grace');
  });

  it('is hidden while idle and before the first answer', () => {
    expect(liveStrip({ ...base, live: undefined }).kind).toBe('hidden');
    expect(liveStrip({ ...base, status: 'unknown', live: { playlistName: 'X' } }).kind).toBe('hidden');
  });

  it('is unknown when offline or when the source keeps failing', () => {
    const live = { playlistName: 'Sunday Service' };
    expect(liveStrip({ ...base, online: false, live })).toMatchObject({
      kind: 'unknown',
      reason: 'offline',
      text: 'Live status unknown',
    });
    expect(liveStrip({ ...base, sessionOffline: true, live: undefined }).kind).toBe('unknown');
    expect(liveStrip({ ...base, status: 'failing', live })).toMatchObject({
      kind: 'unknown',
      reason: 'unreachable',
      text: 'Live status unknown',
    });
    // The sheet says why; neither names a plan that may no longer be live.
    expect(liveSheetText(liveStrip({ ...base, online: false, live }))).toContain('This device is offline');
    const failing = liveSheetText(liveStrip({ ...base, status: 'failing', live }));
    expect(failing).toContain("can't reach ordo");
    expect(failing).not.toContain('Sunday Service');
  });

  it('bounds a long plan name', () => {
    const s = liveStrip({ ...base, live: { playlistName: 'x'.repeat(5000) } });
    expect(s.kind === 'live' && s.name.length).toBe(200);
  });
});
