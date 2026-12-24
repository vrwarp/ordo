import { describe, expect, it } from 'vitest';
import { opaqueLive } from './compositor.ts';
import {
  FIT_CONTAIN,
  FIT_COVER,
  GO_ARM_STANDIN,
  LayerStack,
  MAX_COMPOSITE_SCALE,
  SRC_BITMAP,
  SRC_VIDEO,
  compositeScale,
  drawnPx,
  fitRect,
  pictureAspectOk,
  pictureDecodeSize,
  pictureScale,
  pictureFits,
} from './stacks.ts';

type B = { id: string; closed: boolean };
const F = 1000 / 60;

function setup() {
  const released: string[] = [];
  const ls = new LayerStack<B>((b) => {
    b.closed = true;
    released.push(b.id);
  });
  const bmp = (id: string): B => ({ id, closed: false });
  const offer = (key: string) => ls.offer({ key, kind: SRC_BITMAP, bitmap: bmp(key) });
  return { ls, released, offer };
}

describe('LayerStack checkpoint (O46: a frame taken back)', () => {
  const state = (ls: LayerStack<B>) => [
    ls.liveStack.key,
    ls.armedStack.key,
    ls.hasQueued ? ls.queued.key : '',
    ls.standInKey,
    ls.flipPending,
    ls.standInPending,
    ls.fading,
    ls.flips,
  ];

  it('restore undoes a flip that promoted the queue (the old live content let go): nothing is released', () => {
    const { ls, released, offer } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    offer('P');
    ls.holdFlip('P');
    offer('N'); // queued behind the protected target
    ls.requestFlip('P', 16, 0, 10);
    const before = state(ls);
    ls.checkpoint();
    expect(ls.tick(16, F)).toBe(true);
    expect(ls.flippedSinceCheckpoint()).toBe(true);
    expect(state(ls)).not.toEqual(before);
    ls.restore();
    expect(state(ls)).toEqual(before);
    expect(ls.flippedSinceCheckpoint()).toBe(false);
    expect(released).toEqual([]);
    expect(ls.liveStack.bitmap?.closed).toBe(false);
    // the frame ticked again after the GO dropped the flip: nothing flips; commit releases nothing
    ls.cancelFlip();
    expect(ls.tick(16, F)).toBe(false);
    ls.commit();
    expect(released).toEqual([]);
    expect(ls.liveStack.key).toBe('A');
  });

  it('restore undoes a stand-in shown over the live content; commit after a kept frame releases each let-go bitmap once', () => {
    const { ls, released, offer } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    ls.putStandIn({ key: 'si:F5', kind: SRC_BITMAP, bitmap: { id: 'si:F5', closed: false } }, 5);
    ls.flipStandIn(16);
    const before = state(ls);
    ls.checkpoint();
    ls.tick(16, F);
    expect(ls.liveStack.key).toBe('si:F5');
    expect(released).toEqual([]); // A waits for commit
    ls.restore();
    expect(state(ls)).toEqual(before);
    expect(ls.standIn.bitmap?.id).toBe('si:F5');
    // kept this time: A is let go at commit, once
    ls.tick(16, F);
    ls.commit();
    expect(released).toEqual(['A']);
    ls.commit();
    expect(released).toEqual(['A']);
  });

  it('restore keeps a running crossfade as it was', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    offer('B');
    ls.requestFlip('B', 16, 300, 10);
    ls.tick(16, F);
    expect(ls.fading).toBe(true);
    offer('C'); // queued during the fade
    ls.requestFlip('C', 100, 0, 90);
    const before = state(ls);
    const w = ls.weight(160);
    ls.checkpoint();
    expect(ls.tick(100, F)).toBe(true);
    expect(ls.fading).toBe(false);
    ls.restore();
    expect(state(ls)).toEqual(before);
    expect(ls.fading).toBe(true);
    expect(ls.weight(160)).toBe(w);
  });

  it('restore keeps what an upload in the frame did to content the frame did not move (it is not uploaded twice)', () => {
    const { ls, offer } = setup();
    ls.resetUploads(true); // a compositor that uploads (WebGPU)
    offer('A');
    ls.liveStack.ready = true;
    ls.armedStack.ready = true;
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    offer('B');
    expect(ls.armedStack.ready).toBe(false);
    ls.requestFlip('B', 16, 0, 10);
    ls.checkpoint();
    ls.armedStack.ready = true; // uploaded in this frame, just before its flip
    expect(ls.tick(16, F)).toBe(true);
    ls.restore();
    expect([ls.liveStack.key, ls.armedStack.key, ls.armedStack.ready]).toEqual(['A', 'B', true]);
  });
});

describe('LayerStack', () => {
  it('arms into the armed stack and flips at the scheduled time with a crossfade', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.requestFlip('A', 1000, 300, 900);
    expect(ls.tick(900, F)).toBe(false);
    expect(ls.tick(1000, F)).toBe(true);
    expect(ls.liveStack.key).toBe('A');
    expect(ls.fading).toBe(true);
    expect(ls.weight(1150)).toBe(0.5);
    ls.tick(1300, F);
    expect(ls.fading).toBe(false);
    expect(ls.weight(1300)).toBe(1);
    expect(ls.lateFlips).toBe(0);
  });

  it('holds the previous content until an unarmed cue arrives, then flips ASAP', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    ls.requestFlip('B', 1000, 0, 900);
    expect(ls.tick(1000, F)).toBe(false);
    expect(ls.liveStack.key).toBe('A');
    offer('B');
    expect(ls.tick(1100, F)).toBe(true);
    expect(ls.liveStack.key).toBe('B');
    expect(ls.lateFlips).toBe(1);
  });

  it('queues an arm during a fade and promotes it when the fade ends', () => {
    const { ls, offer, released } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    offer('B');
    ls.requestFlip('B', 1000, 300, 900);
    ls.tick(1000, F);
    // Next cue arrives during the fade: the armed stack is the outgoing A, so C waits.
    offer('C');
    expect(ls.heldKeys()).toEqual({ live: 'B', armed: 'A', queued: 'C' });
    ls.tick(1310, F);
    expect(ls.heldKeys()).toEqual({ live: 'B', armed: 'C', queued: '' });
    expect(released).toContain('A');
  });

  it('a GO during a fade to the queued cue ends the fade and flips', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    offer('B');
    ls.requestFlip('B', 1000, 300, 900);
    ls.tick(1000, F);
    offer('C');
    ls.requestFlip('C', 1100, 300, 1050);
    expect(ls.tick(1100, F)).toBe(true);
    expect(ls.liveStack.key).toBe('C');
    expect(ls.armedStack.key).toBe('B');
    expect(ls.fading).toBe(true);
  });

  it('flips to empty without arming and fades the old content out', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    ls.requestFlip('', 500, 200, 400);
    expect(ls.tick(500, F)).toBe(true);
    expect(ls.liveStack.key).toBe('');
    expect(ls.armedStack.key).toBe('A');
    expect(ls.weight(600)).toBe(0.5);
  });

  it('ignores a flip to what is already live and drops duplicate arms', () => {
    const { ls, offer, released } = setup();
    offer('A');
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    offer('A');
    expect(released).toContain('A');
    ls.requestFlip('A', 100, 300, 50);
    expect(ls.tick(200, F)).toBe(false);
    expect(ls.flips).toBe(1);
  });

  it('replacing the armed content releases the old bitmap', () => {
    const { ls, offer, released } = setup();
    offer('A');
    offer('B');
    expect(released).toEqual(['A']);
    expect(ls.armedStack.key).toBe('B');
  });

  it('does not let the next arm evict the content of a scheduled flip', () => {
    const { ls, offer } = setup();
    ls.requestFlip('A', 1000, 0, 900);
    offer('A');
    offer('B'); // next cue armed before A's flip time
    expect(ls.heldKeys()).toEqual({ live: '', armed: 'A', queued: 'B' });
    expect(ls.tick(1000, F)).toBe(true);
    // A cut: the queued arm is promoted right after the swap.
    expect(ls.heldKeys()).toEqual({ live: 'A', armed: 'B', queued: '' });
  });

  it('marks itself dirty when held keys change', () => {
    const { ls, offer } = setup();
    ls.dirty = false;
    offer('A');
    expect(ls.dirty).toBe(true);
  });
});

describe('LayerStack: an in-place refresh that fades in (design/14 "Late units", r2b units-live)', () => {
  /** A live 'A' (its first copy a1) and an armed 'B'. */
  function live() {
    const t = setup();
    const bmp = (id: string): B => ({ id, closed: false });
    t.ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bmp('a1') });
    t.ls.requestFlip('A', 0, 0, 0);
    t.ls.tick(0, F);
    t.offer('B');
    const refresh = (id: string, fadeMs = 300) =>
      t.ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bmp(id), refresh: true, refreshFadeMs: fadeMs });
    return { ...t, refresh };
  }

  it('an in-place refresh at mid-fade blends both copies, keeping the old one until the fade ends', () => {
    const { ls, released, refresh } = live();
    refresh('a2');
    // Nothing flips; the held keys stay; the old copy is kept and the new one fades in over it.
    expect(ls.heldKeys()).toEqual({ live: 'A', armed: 'B', queued: '' });
    expect(ls.tick(1000, F)).toBe(false);
    expect(ls.refading).toBe(true);
    expect((ls.liveStack.bitmap as B).id).toBe('a1');
    expect((ls.incoming.bitmap as B).id).toBe('a2');
    expect(ls.refadeWeight(1150)).toBe(0.5);
    expect(released).toEqual([]);
    // At its end the new copy is the live one and the old one is let go.
    ls.tick(1300, F);
    expect(ls.refading).toBe(false);
    expect((ls.liveStack.bitmap as B).id).toBe('a2');
    expect(ls.hasIncoming).toBe(false);
    expect(released).toEqual(['a1']);
    expect(ls.flips).toBe(1);
  });

  it('a GO in the middle of an in-place fade ends it and flips at once', () => {
    const { ls, released, refresh } = live();
    refresh('a2');
    ls.tick(1000, F);
    expect(ls.refading).toBe(true);
    ls.requestFlip('B', 1100, 300, 1090);
    expect(ls.tick(1100, F)).toBe(true);
    expect(ls.liveStack.key).toBe('B');
    expect(ls.refading).toBe(false);
    expect(ls.hasIncoming).toBe(false);
    // The slide that leaves fades out as its new copy.
    expect((ls.armedStack.bitmap as B).id).toBe('a2');
    expect(released).toEqual(['a1']);
    expect(ls.lateFlips).toBe(0);
  });

  it('waits for the new copy to be uploaded before fading; a GO before then flips at once and drops it', () => {
    const { ls, released, refresh } = live();
    ls.gated = true;
    refresh('a2');
    expect(ls.incoming.ready).toBe(false);
    ls.tick(1000, F);
    expect(ls.refading).toBe(false);
    ls.incoming.ready = true;
    ls.tick(1016, F);
    expect(ls.refading).toBe(true);
    expect(ls.refadeWeight(1016)).toBe(0);
    // A second copy before the first one was uploaded replaces it.
    const t = live();
    t.ls.gated = true;
    t.refresh('a2');
    t.refresh('a3');
    expect((t.ls.incoming.bitmap as B).id).toBe('a3');
    expect(t.released).toEqual(['a2']);
    t.ls.requestFlip('B', 1100, 300, 1090);
    expect(t.ls.tick(1100, F)).toBe(true);
    expect(t.ls.hasIncoming).toBe(false);
    expect(t.released).toEqual(['a2', 'a3']);
    expect((t.ls.armedStack.bitmap as B).id).toBe('a1');
    void released;
  });

  it('a refresh without a fade, during a flip fade, or of the armed cue swaps in place as before', () => {
    const { ls, released, refresh } = live();
    refresh('a2', 0);
    expect(ls.hasIncoming).toBe(false);
    expect((ls.liveStack.bitmap as B).id).toBe('a2');
    expect(released).toEqual(['a1']);
    // The armed cue's late parts: its copy is replaced, silently.
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: { id: 'b2', closed: false }, refresh: true });
    expect((ls.armedStack.bitmap as B).id).toBe('b2');
    expect(ls.hasIncoming).toBe(false);
    // While a GO's crossfade runs, a refresh of the incoming live content swaps in place.
    ls.requestFlip('B', 2000, 300, 1990);
    ls.tick(2000, F);
    expect(ls.fading).toBe(true);
    ls.offer({
      key: 'B',
      kind: SRC_BITMAP,
      bitmap: { id: 'b3', closed: false },
      refresh: true,
      refreshFadeMs: 300,
    });
    expect(ls.hasIncoming).toBe(false);
    expect((ls.liveStack.bitmap as B).id).toBe('b3');
  });
});

describe('fitRect', () => {
  it('covers and contains', () => {
    const out = new Float32Array(4);
    fitRect(1000, 1000, 1920, 1080, FIT_COVER, out);
    expect([...out]).toEqual([0, -420, 1920, 1920]);
    fitRect(1000, 1000, 1920, 1080, FIT_CONTAIN, out);
    expect([...out]).toEqual([420, 0, 1080, 1080]);
    fitRect(0, 0, 1920, 1080, FIT_CONTAIN, out);
    expect([...out]).toEqual([0, 0, 1920, 1080]);
  });
});

describe('LayerStack: B1 eviction safety (expectFlip, holdFlip; ADR 0017 Decision 2)', () => {
  it('offer(A); offer(B) before requestFlip(A) keeps A under expectFlip; B queued, promoted after the flip', () => {
    const { ls, offer, released } = setup();
    offer('A');
    ls.expectFlip('A');
    offer('B'); // the next cue's arm, before the GO's flip is requested
    expect(ls.heldKeys()).toEqual({ live: '', armed: 'A', queued: 'B' });
    expect(released).toEqual([]);
    ls.requestFlip('A', 100, 0, 50);
    expect(ls.tick(100, F)).toBe(true);
    expect(ls.heldKeys()).toEqual({ live: 'A', armed: 'B', queued: '' });
  });

  it('the latest queued arm wins; the protected target is never evicted', () => {
    const { ls, offer, released } = setup();
    offer('A');
    ls.expectFlip('A');
    offer('B');
    offer('C');
    offer('D');
    expect(ls.heldKeys()).toEqual({ live: '', armed: 'A', queued: 'D' });
    expect(released).toEqual(['B', 'C']);
  });

  it('a later arm never evicts while expectFlip(A) is set, however many arms come', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.expectFlip('A');
    for (let i = 0; i < 20; i++) {
      offer(`N${i}`);
      expect(ls.armedStack.key).toBe('A');
    }
    ls.expectFlip('');
    offer('Z'); // protection lifted: replaces the armed content as on main
    expect(ls.armedStack.key).toBe('Z');
  });

  it("expectFlip names two keys of one layer (a GO's fallback and picture, C1-int R1): neither is evicted", () => {
    const { ls, offer, released } = setup();
    ls.expectFlip('F');
    ls.expectFlip('P');
    offer('P'); // the picture lands first
    offer('N'); // the next cue's arm overtakes the GO's flipCue
    expect(ls.heldKeys()).toEqual({ live: '', armed: 'P', queued: 'N' });
    offer('F'); // the fallback lands too: both targets held, the newcomer N let go
    expect(ls.heldKeys()).toEqual({ live: '', armed: 'P', queued: 'F' });
    offer('M'); // a later arm never evicts either
    expect(ls.heldKeys()).toEqual({ live: '', armed: 'P', queued: 'F' });
    expect(released).toEqual(['N', 'M']);
    expect(ls.protects('F') && ls.protects('P')).toBe(true);
    ls.expectFlip(''); // cleared: neither protected
    expect(ls.protects('F') || ls.protects('P')).toBe(false);
  });

  it('a protected target in the queue (armed during a fade) is not evicted: the newcomer is let go', () => {
    const { ls, offer, released } = setup();
    offer('L');
    ls.requestFlip('L', 0, 300, 0);
    ls.tick(0, F); // fading into L for 300 ms
    offer('A'); // queued: the armed stack is the outgoing one
    ls.expectFlip('A');
    offer('B');
    expect(ls.heldKeys()).toEqual({ live: 'L', armed: '', queued: 'A' });
    expect(released).toContain('B');
    ls.requestFlip('A', 100, 0, 50);
    expect(ls.tick(100, F)).toBe(true); // the fade ends, A promoted and flipped on one frame
    expect(ls.liveStack.key).toBe('A');
  });

  it("GateFix17: the pending flip's target in the queue (a GO during a fade) is not evicted by the next cue", () => {
    const { ls, offer, released } = setup();
    offer('L');
    ls.requestFlip('L', 0, 300, 0);
    ls.tick(0, F); // fading into L for 300 ms
    ls.requestFlip('G', 100, 0, 100); // a GO during the fade: its flip comes first (the link sends it first)
    offer('G'); // queued: the armed stack is the outgoing one
    ls.dirty = false;
    offer('N'); // the next cue's content: never takes the queue from the flip's target, it is let go
    expect(ls.heldKeys()).toEqual({ live: 'L', armed: '', queued: 'G' });
    expect(released).toEqual(['N']);
    expect(ls.dirty, 'let go: reported, so the link sees N is not held').toBe(true);
    expect(ls.tick(100 + F, F)).toBe(true); // the fade ends, G promoted and flipped on one frame
    expect(ls.liveStack.key).toBe('G');
    // No flip pending for the queued key: the latest arm wins, as before.
    const t = setup();
    t.offer('L');
    t.ls.requestFlip('L', 0, 300, 0);
    t.ls.tick(0, F);
    t.offer('A');
    t.offer('B');
    expect(t.ls.heldKeys()).toEqual({ live: 'L', armed: '', queued: 'B' });
    expect(t.released).toEqual(['A']);
  });

  it("O84: the armed cue's content delivered before the GO's flip (the inverted order) never evicts the GO", () => {
    // GateFix17's send order makes the flip come first; here the render worker gets the asset port's two contents
    // before the link port's flip, and the GO is still drawn on its frame.
    const { ls, released } = setup();
    // Track G off (`?arm=wait`): 0.14.0's O84, the newcomer let go (an on-twin follows).
    ls.armQueue = false;
    const offer = (key: string, role?: 'live' | 'armed') =>
      ls.offer({ key, kind: SRC_BITMAP, bitmap: { id: key, closed: false }, role });
    offer('L', 'live');
    ls.requestFlip('L', 0, 0, 0);
    ls.tick(0, F);
    expect(ls.liveStack.key).toBe('L');
    offer('G', 'live'); // the GO's slide, from the asset port: no flip is pending yet
    ls.dirty = false;
    offer('N', 'armed'); // the next cue's slide, also before the flip
    expect(ls.heldKeys()).toEqual({ live: 'L', armed: 'G', queued: '' });
    expect(released).toEqual(['N']);
    expect(ls.dirty, 'let go: reported, so the link sees N is not held').toBe(true);
    ls.requestFlip('G', 100, 0, 98); // the flip, from the link port, last
    expect(ls.tick(100, F), 'the GO is drawn on its frame').toBe(true);
    expect(ls.liveStack.key).toBe('G');
    expect(ls.lateFlips).toBe(0);
    // Taken by its flip: the live role is spent, and the next cue's content is armed as before.
    offer('N', 'armed');
    expect(ls.heldKeys()).toEqual({ live: 'G', armed: 'N', queued: '' });
    // A live-role newcomer still replaces live-role content no flip has taken (the operator moved on).
    offer('H', 'live');
    offer('K', 'live');
    expect(ls.heldKeys().armed).toBe('K');
  });

  it("O84: during a fade the GO's queued live-role content is not evicted by an armed-role newcomer", () => {
    const { ls, released } = setup();
    const offer = (key: string, role?: 'live' | 'armed') =>
      ls.offer({ key, kind: SRC_BITMAP, bitmap: { id: key, closed: false }, role });
    offer('L', 'live');
    ls.requestFlip('L', 0, 300, 0);
    ls.tick(0, F); // fading into L for 300 ms: the armed stack is the outgoing one
    offer('G', 'live'); // a GO during the fade: queued, before its flip
    ls.dirty = false;
    offer('N', 'armed');
    expect(ls.heldKeys()).toEqual({ live: 'L', armed: '', queued: 'G' });
    expect(released).toEqual(['N']);
    expect(ls.dirty).toBe(true);
    ls.requestFlip('G', 100, 0, 98);
    expect(ls.tick(100 + F, F)).toBe(true); // the fade ends, G promoted and flipped on one frame
    expect(ls.liveStack.key).toBe('G');
  });

  it('O84: a flip requested to another key spends a live role; without roles the stack keeps its old rules', () => {
    const { ls, released } = setup();
    ls.armQueue = false; // track G off: 0.14.0's rules (an on-twin follows)
    const offer = (key: string, role?: 'live' | 'armed') =>
      ls.offer({ key, kind: SRC_BITMAP, bitmap: { id: key, closed: false }, role });
    offer('G', 'live');
    ls.requestFlip('H', 100, 0, 98); // a newer GO targets H: G is no GO's content now
    ls.cancelFlip();
    offer('N', 'armed');
    expect(ls.heldKeys().armed).toBe('N');
    expect(released).toEqual(['G']);
    // The same key offered again keeps its live role (a GO's slide drawn again).
    offer('P', 'live');
    offer('P', 'armed');
    offer('Q', 'armed');
    expect(ls.heldKeys().armed).toBe('P');
    // No role (main's path, benches): latest wins, as before.
    const t = setup();
    t.offer('A');
    t.offer('B');
    expect(t.ls.heldKeys().armed).toBe('B');
    expect(t.released).toEqual(['A']);
  });

  describe("track G (GO_ARM_STANDIN): an armed newcomer waits in the queue for the GO's flip instead of being let go", () => {
    const roles = () => {
      const t = setup();
      const offer = (key: string, role?: 'live' | 'armed') =>
        t.ls.offer({ key, kind: SRC_BITMAP, bitmap: { id: key, closed: false }, role });
      return { ...t, offer };
    };

    it('is on by default (the constant), off per stack with ?arm=wait', () => {
      expect(GO_ARM_STANDIN).toBe(true);
      expect(new LayerStack<B>().armQueue).toBe(true);
    });

    it("the next cue's stand-in before the GO's flip is queued, promoted after the flip; a GO to it during the fade flips on its frame", () => {
      const { ls, released, offer } = roles();
      offer('L', 'live');
      ls.requestFlip('L', 0, 0, 0);
      ls.tick(0, F);
      offer('G', 'live'); // the GO's slide, from the asset port: its flip not here yet
      ls.dirty = false;
      offer('N', 'armed'); // the next cue's stand-in, drawn at its arm
      expect(ls.heldKeys()).toEqual({ live: 'L', armed: 'G', queued: 'N' });
      expect(released, 'neither is let go').toEqual([]);
      expect(ls.dirty, 'held keys changed: reported').toBe(true);
      ls.requestFlip('G', 100, 300, 98); // the flip, last, with a fade
      expect(ls.tick(100, F), 'the GO is drawn on its frame').toBe(true);
      expect(ls.liveStack.key).toBe('G');
      expect(ls.lateFlips).toBe(0);
      expect(released).toEqual([]);
      // The full copy of N (same key) during the fade replaces the queued stand-in (closed once).
      offer('N', 'armed');
      expect(ls.heldKeys()).toEqual({ live: 'G', armed: 'L', queued: 'N' });
      expect(released).toEqual(['N']);
      // A GO to N 50 ms after (during G's fade): the fade ends, N promoted and flipped on its due frame.
      ls.requestFlip('N', 150, 0, 148);
      expect(ls.tick(150, F)).toBe(true);
      expect(ls.liveStack.key).toBe('N');
      expect(ls.lateFlips).toBe(0);
      expect(released).toEqual(['N', 'L']);
    });

    it('without a fade the queued stand-in is armed right after the flip; the latest armed newcomer wins', () => {
      const { ls, released, offer } = roles();
      offer('L', 'live');
      ls.requestFlip('L', 0, 0, 0);
      ls.tick(0, F);
      offer('G', 'live');
      offer('N', 'armed');
      offer('M', 'armed'); // a newer arm (the operator moved the next cue): replaces the queued one
      expect(ls.heldKeys()).toEqual({ live: 'L', armed: 'G', queued: 'M' });
      expect(released).toEqual(['N']);
      ls.requestFlip('G', 100, 0, 98);
      expect(ls.tick(100, F)).toBe(true);
      expect(ls.heldKeys()).toEqual({ live: 'G', armed: 'M', queued: '' });
      expect(released).toEqual(['N', 'L']);
    });

    it('a GO to the queued stand-in before the pending live content flipped promotes it and flips it on its frame', () => {
      const { ls, released, offer } = roles();
      offer('L', 'live');
      ls.requestFlip('L', 0, 0, 0);
      ls.tick(0, F);
      offer('G', 'live');
      offer('N', 'armed');
      ls.requestFlip('N', 100, 0, 98); // a newer GO: G is no GO's content now
      expect(ls.tick(100, F)).toBe(true);
      expect(ls.liveStack.key).toBe('N');
      expect(ls.lateFlips).toBe(0);
      expect(released).toEqual(['G']);
    });

    it('a fresh copy of the queued key offered when the armed stack is free replaces the queued one (no older copy promoted later)', () => {
      const { ls, released, offer } = roles();
      offer('L', 'live');
      ls.requestFlip('L', 0, 0, 0);
      ls.tick(0, F);
      offer('G', 'live');
      offer('N', 'armed'); // queued stand-in
      ls.requestFlip('X', 100, 0, 98); // the operator jumped: G loses its live role
      offer('N', 'armed'); // N's full copy: the armed stack is free now
      expect(ls.heldKeys()).toEqual({ live: 'L', armed: 'N', queued: '' });
      // The queued older copy first, then G (the armed stack's).
      expect(released).toEqual(['N', 'G']);
      ls.requestFlip('N', 200, 0, 198);
      expect(ls.tick(200, F)).toBe(true);
      expect(ls.heldKeys()).toEqual({ live: 'N', armed: 'L', queued: '' });
    });

    it('O84 and GateFix17 hold with it on: live-role content and protected or flip targets are never evicted', () => {
      // Live-role content in the queue (a GO during a fade): the armed newcomer is let go, as before.
      const a = roles();
      a.offer('L', 'live');
      a.ls.requestFlip('L', 0, 300, 0);
      a.ls.tick(0, F);
      a.offer('G', 'live');
      a.offer('N', 'armed');
      expect(a.ls.heldKeys()).toEqual({ live: 'L', armed: '', queued: 'G' });
      expect(a.released).toEqual(['N']);
      // The GO's content in the armed stack and a protected target in the queue: the newcomer is let go.
      const b = roles();
      b.offer('L', 'live');
      b.ls.requestFlip('L', 0, 0, 0);
      b.ls.tick(0, F);
      b.offer('G', 'live');
      b.offer('P', 'armed');
      b.ls.expectFlip('P');
      b.offer('N', 'armed');
      expect(b.ls.heldKeys()).toEqual({ live: 'L', armed: 'G', queued: 'P' });
      expect(b.released).toEqual(['N']);
      // The pending flip's target in the queue: the newcomer is let go.
      const c = roles();
      c.offer('L', 'live');
      c.ls.requestFlip('L', 0, 300, 0);
      c.ls.tick(0, F);
      c.ls.requestFlip('G', 100, 0, 100);
      c.offer('G');
      c.offer('N', 'armed');
      expect(c.ls.heldKeys()).toEqual({ live: 'L', armed: '', queued: 'G' });
      expect(c.released).toEqual(['N']);
      // A live-role newcomer still replaces live-role content no flip has taken (the operator moved on).
      const d = roles();
      d.offer('G', 'live');
      d.offer('K', 'live');
      expect(d.ls.heldKeys()).toEqual({ live: '', armed: 'K', queued: '' });
    });

    it("deepen C2: a stand-in a GO took after it was sent (`takeLive`) is never evicted by the next cue's content, whichever port is first", () => {
      // The asset port: N's stand-in (armed, sent at its arm), then N taken by its GO (`liveRole`), then the next cue's
      // content M; the link port's flip to N comes after both (the inverted order O84 guards against).
      const { ls, released, offer } = roles();
      offer('L', 'live');
      ls.requestFlip('L', 0, 0, 0);
      ls.tick(0, F);
      offer('N', 'armed');
      ls.takeLive('N');
      expect(ls.armedStack.liveRole).toBe(true);
      offer('M', 'armed');
      expect(ls.heldKeys(), 'M waits in the queue; N stays armed').toEqual({
        live: 'L',
        armed: 'N',
        queued: 'M',
      });
      expect(released).toEqual([]);
      ls.requestFlip('N', 100, 0, 98);
      expect(ls.tick(100, F), 'the GO is drawn on its frame').toBe(true);
      expect(ls.heldKeys()).toEqual({ live: 'N', armed: 'M', queued: '' });
      expect(ls.lateFlips).toBe(0);
      // Queued behind live-role content (the stand-in came while the previous GO waited for its flip): taken there too.
      const t = roles();
      t.offer('L', 'live');
      t.ls.requestFlip('L', 0, 0, 0);
      t.ls.tick(0, F);
      t.offer('G', 'live');
      t.offer('N', 'armed');
      t.ls.takeLive('N');
      expect(t.ls.queued.liveRole).toBe(true);
      t.offer('M', 'armed');
      expect(t.ls.heldKeys(), 'M is let go (reported), never N').toEqual({
        live: 'L',
        armed: 'G',
        queued: 'N',
      });
      expect(t.released).toEqual(['M']);
      // Not held (cancelled, or already let go) or already live: nothing changes.
      t.ls.takeLive('X');
      t.ls.takeLive('L');
      expect(t.ls.liveStack.liveRole).toBe(false);
      // Off (`?arm=wait`): 0.14.0, no stand-in is ever sent, so nothing is taken; the call changes nothing.
      const o = roles();
      o.ls.armQueue = false;
      o.offer('N', 'armed');
      o.ls.takeLive('N');
      expect(o.ls.armedStack.liveRole).toBe(false);
    });

    it('a frame taken back (O46 restore) puts the queued stand-in back', () => {
      const { ls, released, offer } = roles();
      offer('L', 'live');
      ls.requestFlip('L', 0, 0, 0);
      ls.tick(0, F);
      offer('G', 'live');
      offer('N', 'armed');
      ls.requestFlip('G', 100, 0, 98);
      ls.checkpoint();
      expect(ls.tick(100, F)).toBe(true);
      expect(ls.heldKeys().armed).toBe('N');
      ls.restore();
      expect(ls.heldKeys()).toEqual({ live: 'L', armed: 'G', queued: 'N' });
      expect(released).toEqual([]);
    });
  });

  it('holdFlip protects like expectFlip, and the two are independent', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.holdFlip('A');
    ls.expectFlip('N');
    offer('N'); // the next cue: queued behind the held GO target
    expect(ls.heldKeys()).toEqual({ live: '', armed: 'A', queued: 'N' });
    offer('X'); // the queue holds the protected N: X is let go
    expect(ls.heldKeys().queued).toBe('N');
    ls.expectFlip('');
    expect(ls.protects('A')).toBe(true);
    expect(ls.protects('N')).toBe(false);
    expect(ls.protects('')).toBe(false);
  });

  it('holds() sees live, armed and queued keys; reset clears the protection', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.expectFlip('A');
    offer('B');
    expect(['A', 'B', 'C'].map((k) => ls.holds(k))).toEqual([true, true, false]);
    ls.reset();
    expect(ls.protects('A')).toBe(false);
    expect(ls.holds('A')).toBe(false);
  });

  it('lateFlips is unchanged by the protection (a protected flip on time is not late)', () => {
    const { ls, offer } = setup();
    offer('A');
    ls.expectFlip('A');
    offer('B');
    ls.requestFlip('A', 1000, 0, 900);
    ls.tick(1000, F);
    expect([ls.flips, ls.lateFlips]).toEqual([1, 0]);
  });
});

describe('LayerStack: composite scale (B1 1920 pictures on a wider window, Q110.c)', () => {
  it('keeps a bitmap scale in [1, MAX_COMPOSITE_SCALE]; anything else, and every non-bitmap, is 1', () => {
    expect(
      [2, 1, 1.5, 0.5, 0, -2, Number.NaN, Number.POSITIVE_INFINITY, undefined, 100].map(compositeScale),
    ).toEqual([2, 1, 1.5, 1, 1, 1, 1, 1, 1, MAX_COMPOSITE_SCALE]);
    const { ls } = setup();
    ls.offer({ key: 'V', kind: SRC_VIDEO, videoSlot: 0, scale: 2 });
    expect(ls.armedStack.scale).toBe(1);
  });

  it('carries the scale through the queue, the flip and a clear', () => {
    const { ls } = setup();
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: { id: 'a', closed: false } });
    ls.expectFlip('A');
    ls.offer({ key: 'P', kind: SRC_BITMAP, bitmap: { id: 'p', closed: false }, scale: 2 });
    expect(ls.queued.scale).toBe(2);
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    expect([ls.liveStack.scale, ls.armedStack.key, ls.armedStack.scale]).toEqual([1, 'P', 2]);
    ls.requestFlip('P', 20, 0, 20);
    ls.tick(20, F);
    expect(ls.liveStack.scale).toBe(2);
    ls.requestFlip('', 40, 0, 40);
    ls.tick(40, F);
    expect(ls.liveStack.scale).toBe(1);
  });

  it('a scaled opaque full-frame bitmap hides the layers under it (opaqueLive)', () => {
    const ls = new LayerStack<ImageBitmap>();
    const b = { width: 960, height: 540, close: () => undefined } as unknown as ImageBitmap;
    ls.offer({ key: 'P', kind: SRC_BITMAP, bitmap: b, opaque: true, scale: 2 });
    ls.requestFlip('P', 0, 0, 0);
    ls.tick(0, F);
    expect(opaqueLive(ls, 1920, 1080)).toBe(true);
    expect(opaqueLive(ls, 3840, 2160)).toBe(false);
  });
});

describe('drawn size, fit and aspect of a B1 picture', () => {
  it('drawnPx: identity at scale 1, whole pixels otherwise', () => {
    expect(drawnPx(1920, 1)).toBe(1920);
    expect(drawnPx(801, 1)).toBe(801);
    expect(drawnPx(1920, 1923 / 1920)).toBe(1923);
    expect(drawnPx(1080, 1923 / 1920)).toBe(1082);
    expect(drawnPx(1080, 2)).toBe(2160);
  });

  it('a scaled opaque picture covers a float-edge frame (opaqueLive in whole pixels)', () => {
    for (const W of [1923, 1930, 1931, 1938, 2560, 3840]) {
      const ls = new LayerStack<ImageBitmap>();
      ls.offer({
        key: 'P',
        kind: SRC_BITMAP,
        bitmap: { width: 1920, height: 1080, close: () => undefined } as unknown as ImageBitmap,
        opaque: true,
        scale: W / 1920,
      });
      ls.requestFlip('P', 0, 0, 0);
      ls.tick(0, F);
      expect(drawnPx(1920, ls.liveStack.scale), `${W}`).toBe(W);
      expect(opaqueLive(ls, W, Math.round((W * 9) / 16)), `${W}`).toBe(true);
    }
  });

  it('every window the aspect check accepts for a 1920x1080 picture also fits it, picture and stand-in (review performance-1, -2)', () => {
    const refused: string[] = [];
    let accepted = 0;
    for (let W = 320; W <= 7680; W += 2)
      for (const H of [
        Math.floor((W * 9) / 16 / 2) * 2,
        Math.floor((W * 9) / 16 / 2) * 2 + 2,
        Math.round((W * 9) / 16),
      ]) {
        if (!pictureAspectOk(1920, 1080, W, H)) continue;
        accepted++;
        const d = pictureDecodeSize(1920, 1080, W, H) ?? { w: 1920, h: 1080 };
        const s = pictureScale(d.w, d.h, W, H);
        // the picture is drawn whole inside the frame (opaque only where it also covers it, as the sender marks it)
        const opaque = pictureFits(d.w, d.h, 0, 0, s, true, W, H);
        if (!pictureFits(d.w, d.h, 0, 0, s, opaque, W, H)) refused.push(`${W}x${H}`);
      }
    // every narrower window, and the standard wider ones, are covered (opaque) too
    for (const [W, H] of [
      [1680, 944],
      [1360, 764],
      [1366, 768],
      [1280, 720],
      [2048, 1152],
      [2560, 1440],
      [3840, 2160],
      [7680, 4320],
    ] as const) {
      const d = pictureDecodeSize(1920, 1080, W, H) ?? { w: 1920, h: 1080 };
      expect(pictureFits(d.w, d.h, 0, 0, pictureScale(d.w, d.h, W, H), true, W, H), `${W}x${H}`).toBe(true);
    }
    expect(accepted).toBeGreaterThan(3000);
    // two laptop sizes outputResolution gives (1680x1050 -> 1680x944, 1360x768 -> 1360x764) among them
    expect(pictureAspectOk(1920, 1080, 1680, 944)).toBe(true);
    expect(pictureAspectOk(1920, 1080, 1360, 764)).toBe(true);
    expect(refused).toEqual([]);
  });

  it('pictureFits: inside the frame; an opaque one covers it; a scale below 1 counts as 1', () => {
    expect(pictureFits(1920, 1080, 0, 0, 1, false, 1280, 720)).toBe(false);
    expect(pictureFits(1280, 720, 0, 0, 1, true, 1280, 720)).toBe(true);
    expect(pictureFits(1920, 1080, 0, 0, 2, true, 3840, 2160)).toBe(true);
    expect(pictureFits(1920, 1080, 0, 0, 0.5, false, 960, 540)).toBe(false);
    expect(pictureFits(1920, 1080, 0, 0, 1923 / 1920, true, 1923, 1082)).toBe(true);
    // A short opaque picture (2560x1600 window at 4/3: 1440 rows) would show the clear colour under it.
    expect(pictureFits(1920, 1080, 0, 0, 4 / 3, true, 2560, 1600)).toBe(false);
    expect(pictureFits(1920, 1080, 0, 0, 4 / 3, false, 2560, 1600)).toBe(true);
  });

  it('pictureAspectOk: the window has the picture aspect (one pixel of slack)', () => {
    expect(pictureAspectOk(1920, 1080, 3840, 2160)).toBe(true);
    expect(pictureAspectOk(1920, 1080, 1366, 768)).toBe(true);
    expect(pictureAspectOk(1920, 1080, 2560, 1600)).toBe(false);
    expect(pictureAspectOk(1920, 1080, 1280, 1024)).toBe(false);
    expect(pictureAspectOk(0, 1080, 1920, 1080)).toBe(false);
  });
});

describe('LayerStack: B1 stand-in slot (Q129 a; contract D2, D3)', () => {
  function slotSetup() {
    const { ls, released, offer } = setup();
    const double: string[] = [];
    const ls2 = new LayerStack<B>((b) => {
      if (b.closed) double.push(b.id);
      b.closed = true;
      released.push(b.id);
    });
    const si = (l: LayerStack<B>, key: string, cue: number) =>
      l.putStandIn({ key, kind: SRC_BITMAP, bitmap: { id: key, closed: false } }, cue);
    return { ls, ls2, released, offer, double, si };
  }

  it('the stand-in flip moves the slot into live: the slot is empty, the moved bitmap is closed once later', () => {
    const { ls2: ls, released, double, si } = slotSetup();
    expect(si(ls, 'si:a', 1)).toBe(true);
    expect(ls.standInKey).toBe('si:a');
    expect(ls.holds('si:a')).toBe(false); // the slot is not a stack
    ls.flipStandIn(100);
    expect(ls.tick(50, F)).toBe(false);
    expect(ls.tick(100, F)).toBe(true);
    expect(ls.liveStack.key).toBe('si:a');
    expect(ls.standInKey).toBe('');
    expect(ls.standIn.bitmap).toBe(null);
    ls.offer({ key: 'a', kind: SRC_BITMAP, bitmap: { id: 'a', closed: false } });
    ls.requestFlip('a', 200, 0, 150);
    ls.tick(200, F);
    ls.offer({ key: 'b', kind: SRC_BITMAP, bitmap: { id: 'b', closed: false } }); // evicts si:a from armed
    expect(released.filter((x) => x === 'si:a')).toHaveLength(1);
    expect(double).toEqual([]);
    expect(ls.liveStack.bitmap?.closed).toBe(false);
  });

  it('a stand-in flip leaves the armed stack, the queue and a pending real flip as they are', () => {
    const { ls, released, offer } = setup();
    offer('A');
    ls.holdFlip('A');
    ls.requestFlip('A', 1000, 0, 0); // the real flip, waiting for its time
    offer('N'); // queued behind the held A
    ls.putStandIn({ key: 'si:A', kind: SRC_BITMAP, bitmap: { id: 'si:A', closed: false } }, 1);
    ls.flipStandIn(0);
    ls.tick(10, F);
    expect(ls.heldKeys()).toEqual({ live: 'si:A', armed: 'A', queued: 'N' });
    expect(ls.flipPending).toBe(true);
    expect(released).toEqual([]);
    ls.tick(1000, F);
    expect(ls.liveStack.key).toBe('A');
  });

  it('during a fade the stand-in flip ends the fade first, then replaces the live content', () => {
    const { ls, released, offer } = setup();
    offer('x');
    ls.requestFlip('x', 0, 0, 0);
    ls.tick(0, F);
    offer('y');
    ls.requestFlip('y', 10, 500, 0);
    ls.tick(10, F); // fading x -> y
    expect(ls.fading).toBe(true);
    ls.putStandIn({ key: 'si:z', kind: SRC_BITMAP, bitmap: { id: 'si:z', closed: false } }, 1);
    ls.flipStandIn(20);
    ls.tick(20, F);
    expect(ls.fading).toBe(false);
    expect(ls.liveStack.key).toBe('si:z');
    expect(released).toEqual(['y']); // the live copy it replaced
    expect(ls.armedStack.key).toBe('x');
  });

  it('a real flip on the frame its stand-in flips is a cut: no fade from a stand-in never on screen (GateFix16)', () => {
    // Gate epoch 16 tier 5 (arm L's hooked window): the picture came 12 ms after the give-up's stand-in, before a frame
    // showed it; that frame faded from the unseen stand-in to the picture (Canvas 2D: a full-frame mix in the frame) and
    // ended after the next GO. The stand-in flip is a cut (D3), so the picture shown in its place is one too.
    const { ls, released, offer } = setup();
    offer('x');
    ls.requestFlip('x', 0, 0, 0);
    ls.tick(0, F);
    ls.putStandIn({ key: 'si:p', kind: SRC_BITMAP, bitmap: { id: 'si:p', closed: false } }, 1);
    ls.flipStandIn(0);
    offer('p');
    ls.requestFlip('p', 0, 300, 5); // the refresh fade the link asks for over a stand-in it flipped
    expect(ls.tick(16, F)).toBe(true);
    expect(ls.liveStack.key).toBe('p');
    expect(ls.fading).toBe(false);
    expect(ls.weight(16)).toBe(1);
    expect(ls.flipPending || ls.standInPending).toBe(false);
    expect(ls.standInKey).toBe('');
    expect(released).toEqual(['x']); // the live content the stand-in replaced; the stand-in waits in the armed stack
    expect(ls.armedStack.key).toBe('si:p');
    // A stand-in that was on screen (an earlier frame): its picture fades in over it, as before.
    ls.putStandIn({ key: 'si:q', kind: SRC_BITMAP, bitmap: { id: 'si:q', closed: false } }, 2);
    ls.flipStandIn(0);
    expect(ls.tick(33, F)).toBe(true);
    expect(ls.liveStack.key).toBe('si:q');
    offer('q');
    ls.requestFlip('q', 0, 300, 40);
    expect(ls.tick(50, F)).toBe(true);
    expect(ls.liveStack.key).toBe('q');
    expect(ls.fading).toBe(true);
    expect(ls.armedStack.key).toBe('si:q');
  });

  it('a gated stand-in moved into live is not ready until uploaded; resetUploads keeps the slot, reset closes it', () => {
    const { ls, released, si } = slotSetup();
    si(ls, 'si:a', 1);
    ls.resetUploads(true);
    expect(ls.standInKey).toBe('si:a');
    expect(released).toEqual([]);
    ls.flipStandIn(0);
    ls.tick(0, F);
    expect(ls.liveStack.key).toBe('si:a');
    expect(ls.liveStack.ready).toBe(false); // the pre-draw upload takes the live copy whole
    si(ls, 'si:b', 2);
    ls.reset();
    expect(released).toContain('si:b');
    expect(ls.standInKey).toBe('');
    expect(ls.standInCue).toBe(-1);
  });

  it('a newer stand-in replaces the older one (closed once); refused content is closed', () => {
    const { ls, released, si } = slotSetup();
    si(ls, 'si:a@1', 1);
    si(ls, 'si:a@2', 1);
    expect(released).toEqual(['si:a@1']);
    expect(ls.standInKey).toBe('si:a@2');
    expect(ls.putStandIn({ key: 'si:v', kind: SRC_VIDEO, bitmap: { id: 'si:v', closed: false } }, 1)).toBe(
      false,
    );
    expect(ls.putStandIn({ key: 'si:c', kind: SRC_BITMAP, bitmap: { id: 'si:c', closed: false } }, -1)).toBe(
      false,
    );
    expect(released).toEqual(['si:a@1', 'si:v', 'si:c']);
    ls.dropStandIn();
    expect(released).toEqual(['si:a@1', 'si:v', 'si:c', 'si:a@2']);
  });

  it('slot traffic alone flips nothing; a cancelled stand-in flip never shows', () => {
    const { ls, si } = slotSetup();
    si(ls, 'si:a', 1);
    ls.flipStandIn(100);
    ls.cancelStandInFlip();
    ls.tick(200, F);
    ls.dropStandIn();
    expect(ls.flips).toBe(0);
    expect(ls.lateFlips).toBe(0);
    expect(ls.liveStack.key).toBe('');
  });
});

describe('LayerStack.addBitmaps (B1 test mode: the render worker walks its stacks)', () => {
  it('finds exactly the bitmaps not released: live, armed, queued, the incoming copy and the stand-in slot', () => {
    const made: B[] = [];
    const ls = new LayerStack<B>((b) => {
      b.closed = true;
    });
    const bmp = (id: string): B => {
      const b = { id, closed: false };
      made.push(b);
      return b;
    };
    const check = () => {
      const held = new Set<B>();
      ls.addBitmaps(held);
      expect([...held].map((b) => b.id).sort()).toEqual(
        made
          .filter((b) => !b.closed)
          .map((b) => b.id)
          .sort(),
      );
      return held.size;
    };
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bmp('a1') });
    ls.requestFlip('A', 0, 300, 0);
    ls.tick(0, F);
    // Fading: an offer waits in the queue.
    ls.offer({ key: 'B', kind: SRC_BITMAP, bitmap: bmp('b1') });
    expect(ls.hasQueued).toBe(true);
    expect(check()).toBe(2);
    ls.tick(400, F);
    expect(check()).toBe(2);
    // A refresh of the live copy fades in over it (incoming).
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bmp('a2'), refresh: true, refreshFadeMs: 300 });
    ls.tick(500, F);
    expect(check()).toBe(3);
    ls.putStandIn({ key: 'si:C', kind: SRC_BITMAP, bitmap: bmp('si:C') }, 3);
    expect(check()).toBe(4);
    ls.tick(900, F);
    expect(check()).toBe(3);
    ls.dropStandIn();
    expect(check()).toBe(2);
  });
});

describe("d/svc 4b: a jump's stand-in, then its full copy fading in", () => {
  it('the full copy before the flip replaces the stand-in in the armed stack (the stand-in let go)', () => {
    const { ls, released } = setup();
    const bmp = (id: string): B => ({ id, closed: false });
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bmp('a') });
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    // The GO to J: the stand-in (live role) comes first, its flip is due, then the full copy as a refresh.
    ls.offer({ key: 'J', kind: SRC_BITMAP, bitmap: bmp('j-standin'), role: 'live' });
    ls.requestFlip('J', 100, 0, 0);
    ls.offer({
      key: 'J',
      kind: SRC_BITMAP,
      bitmap: bmp('j-full'),
      refresh: true,
      refreshFadeMs: 300,
      role: 'live',
    });
    expect(released).toContain('j-standin');
    expect(ls.armedStack.key).toBe('J');
    expect(ls.armedStack.bitmap?.id).toBe('j-full');
    ls.tick(100, F);
    expect(ls.liveStack.key).toBe('J');
    expect(ls.liveStack.bitmap?.id).toBe('j-full');
  });

  it('the full copy after the flip fades in over the stand-in, and an armed newcomer never evicts the stand-in first', () => {
    const { ls } = setup();
    const bmp = (id: string): B => ({ id, closed: false });
    ls.offer({ key: 'A', kind: SRC_BITMAP, bitmap: bmp('a') });
    ls.requestFlip('A', 0, 0, 0);
    ls.tick(0, F);
    ls.offer({ key: 'J', kind: SRC_BITMAP, bitmap: bmp('j-standin'), role: 'live' });
    ls.requestFlip('J', 100, 0, 0);
    // The next cue's arm before the flip: J's stand-in stays the flip's target.
    ls.offer({ key: 'N', kind: SRC_BITMAP, bitmap: bmp('n'), role: 'armed' });
    ls.tick(100, F);
    expect(ls.liveStack.key).toBe('J');
    expect(ls.liveStack.bitmap?.id).toBe('j-standin');
    ls.offer({
      key: 'J',
      kind: SRC_BITMAP,
      bitmap: bmp('j-full'),
      refresh: true,
      refreshFadeMs: 300,
      role: 'live',
    });
    expect(ls.hasIncoming).toBe(true);
    expect(ls.incoming.bitmap?.id).toBe('j-full');
  });
});
