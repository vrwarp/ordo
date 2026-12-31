import { describe, expect, it } from 'vitest';
import {
  jsonBytes,
  type LiveEvent,
  type LiveState,
  parseLyrics,
  type ResolvedPlaylist,
  SIZE_BUDGETS,
  songFromParsed,
} from '@ordo/domain';
import { initialState, reduce } from '@ordo/live-state';
import type { LiveDeltaMsg } from '@ordo/protocol';
import {
  GO_LIVE_LOST_MS,
  type HubOut,
  LiveCore,
  type LiveCoreDeps,
  type LiveNotice,
} from '../src/lib/liveCore.ts';
import { TriggerLights } from '../src/lib/midiOut.ts';

function resolved(id = 'pl', name = 'Sunday'): ResolvedPlaylist {
  const a = songFromParsed(parseLyrics('Verse 1\na\nb\n\nChorus\nc\nd'), { linesPerSlide: 1 });
  return {
    playlist: { id, rev: 1, name, items: [{ id: 'i0', kind: 'presentation', presentationId: a.id }] },
    presentations: { [a.id]: a },
    media: {},
    fonts: [],
    looks: [],
    files: [],
    manifestId: 'm',
  };
}

/** A fake hub running the real reducer, plus fake fallback bus and timers. */
function harness(seed?: LiveState, extra: Partial<LiveCoreDeps> = {}) {
  const sent: HubOut[] = [];
  const notices: LiveNotice[] = [];
  const deltas: LiveDeltaMsg[] = [];
  const timers: { fn: () => void; ms: number; id: number; cleared: boolean }[] = [];
  let tid = 0;
  let nid = 0;
  const fb = {
    active: false,
    activated: 0,
    deactivated: 0,
    hold: false,
    used: false,
    /** `used`, at each change sent to the windows. */
    usedAt: [] as boolean[],
    last: undefined as LiveState | undefined,
  };
  let clockFallback = false;
  let hubUp = true;
  const core = new LiveCore(
    {
      sendHub: (m) => {
        if (!hubUp) return false;
        sent.push(m);
        return true;
      },
      fallback: {
        activate: (s, o) => {
          fb.active = true;
          fb.activated++;
          fb.hold = !!o?.hold;
          fb.used = !!o?.used;
          fb.last = s;
        },
        setHold: (on) => {
          fb.hold = on;
        },
        setUsed: (on) => {
          fb.used = on;
        },
        deactivate: () => {
          fb.active = false;
          fb.used = false;
          fb.hold = false;
          fb.deactivated++;
        },
        broadcastDelta: (d, s) => {
          deltas.push(d);
          fb.usedAt.push(fb.used);
          fb.last = s;
        },
      },
      setClockFallback: (on) => {
        clockFallback = on;
      },
      newId: () => `id${++nid}`,
      setTimer: (fn, ms) => {
        const t = { fn, ms, id: ++tid, cleared: false };
        timers.push(t);
        return t;
      },
      clearTimer: (t) => {
        (t as { cleared: boolean }).cleared = true;
      },
      onChange: () => undefined,
      onNotice: (n) => notices.push(n),
      ...extra,
    },
    seed,
  );
  const fire = (ms: number) => {
    for (const t of timers)
      if (!t.cleared && t.ms === ms) {
        t.cleared = true;
        t.fn();
      }
  };
  return {
    core,
    sent,
    notices,
    deltas,
    fb,
    fire,
    timers,
    setHub: (up: boolean) => {
      hubUp = up;
    },
    get clockFallback() {
      return clockFallback;
    },
  };
}

function liveHub(): LiveState {
  return reduce(initialState(), { k: 'goLive', resolved: resolved() });
}
/** A service of three items with a slide each, and each with a light of its own: 60, 61 and 62. */
function liveHubWithLights(): LiveState {
  const r = resolved();
  const [p] = Object.values(r.presentations);
  const slide = p!.sections[0]!.slides[0]!;
  const one = { ...p!, sections: [{ ...p!.sections[0]!, slides: [slide] }], arrangements: [] };
  const of = [0, 1, 2];
  return reduce(initialState(), {
    k: 'goLive',
    resolved: {
      ...r,
      presentations: { [one.id]: one },
      midiPresets: of.map((i) => ({
        id: `m${i}`,
        name: `Light ${i}`,
        step: 'next' as const,
        cues: [{ id: `m${i}`, type: 'noteOn' as const, channel: 1, number: 60 + i, value: 127 }],
      })),
      playlist: {
        ...r.playlist,
        items: of.map((i) => ({
          id: `i${i}`,
          kind: 'presentation' as const,
          presentationId: one.id,
          trigger: [{ do: 'lights' as const, presetId: `m${i}` }],
        })),
      },
    },
  });
}

describe('LiveCore hub mode', () => {
  it('applies optimistically, rebases on deltas and acks', () => {
    const h = harness();
    h.core.onStatus(true);
    let hub = liveHub();
    h.core.onState(hub);
    h.core.submit({ k: 'next', at: 10 });
    expect(h.core.view.live).toBe(0);
    expect(h.core.pendingCount).toBe(1);
    const ev = h.sent[0] as { t: 'live.event'; id: string; event: LiveEvent };
    expect(ev.t).toBe('live.event');
    const from = hub.seq;
    hub = reduce(hub, ev.event);
    h.core.onDelta({ seq: hub.seq, fromSeq: from, event: ev.event, id: ev.id });
    expect(h.core.pendingCount).toBe(0);
    expect(JSON.stringify(h.core.view)).toBe(JSON.stringify(hub));
  });

  it('rolls back a rejected event and reports it', () => {
    const h = harness();
    h.core.onStatus(true);
    h.core.onState(liveHub());
    const id = h.core.submit({ k: 'next', at: 1 });
    h.core.onAck({ id, rejected: 'nope' });
    expect(h.core.view.live).toBeUndefined();
    expect(h.notices[0]).toMatchObject({ kind: 'rejected', reason: 'nope' });
  });

  it('refuses a command the hub could not parse before it is applied here or sent (bug 6)', () => {
    const h = harness();
    h.core.onStatus(true);
    h.core.onState(liveHub());
    // the Service Countdown started with its time field empty: the hub dropped it, this PC kept it applied
    const bad = {
      k: 'timer.start',
      timerId: 'service-countdown',
      spec: { kind: 'countdownTo', timeOfDay: '', label: 'Service starts in' },
      at: 10,
    } as const;
    h.core.submit(bad);
    expect(h.core.pendingCount).toBe(0);
    expect(h.core.view.timers).toEqual({});
    expect(h.sent).toEqual([]);
    expect(h.notices).toHaveLength(1);
    expect(h.notices[0]).toMatchObject({ kind: 'rejected', command: bad });
    expect((h.notices[0] as { reason: string }).reason).toMatch(/timeOfDay/);
    // a banner past the 2,000 characters the hub takes
    h.core.submit({ k: 'lowerThird', text: 'x'.repeat(2001), at: 11 });
    expect(h.core.pendingCount).toBe(0);
    expect(h.core.view.layers.lowerThird.content).toBeNull();
    // one that was kept from an older build's session is not restored either
    h.core.restorePending([{ id: 'old', event: bad, at: Date.now() }]);
    expect(h.core.pendingCount).toBe(0);
    expect(h.core.view.timers).toEqual({});
  });

  it('refuses such a command while this PC runs the service too', () => {
    const h = harness();
    h.core.onStatus(true);
    h.core.onState(liveHub());
    h.core.activateFallback();
    h.core.submit({
      k: 'timer.start',
      timerId: 'service-countdown',
      spec: { kind: 'countdownTo', timeOfDay: '', label: 'Service starts in' },
      at: 10,
    });
    expect(h.core.view.timers).toEqual({});
    expect(h.deltas).toEqual([]);
    expect(h.notices.some((n) => n.kind === 'rejected')).toBe(true);
  });

  it('resyncs on a sequence gap and ignores deltas until the state arrives', () => {
    const h = harness();
    h.core.onStatus(true);
    const hub = liveHub();
    h.core.onState(hub);
    h.core.onDelta({ seq: hub.seq + 5, fromSeq: hub.seq + 4, event: { k: 'next', at: 1 } });
    expect(h.sent.at(-1)).toEqual({ t: 'live.resync' });
    h.core.onDelta({ seq: hub.seq + 6, fromSeq: hub.seq + 5, event: { k: 'next', at: 1 } });
    expect(h.core.view.seq).toBe(hub.seq);
    const later = reduce(hub, { k: 'next', at: 2 });
    h.core.onState(later);
    expect(h.core.view.live).toBe(0);
  });

  it('sends goLive without applying it locally', () => {
    const h = harness();
    h.core.onStatus(true);
    h.core.submit({ k: 'goLive', playlistId: 'pl' });
    expect(h.core.view.mode).toBe('idle');
    expect(h.sent[0]).toMatchObject({ t: 'live.event', event: { k: 'goLive' } });
  });

  describe('a Go live whose connection is lost before the hub answers', () => {
    const sentGoLives = (h: ReturnType<typeof harness>) =>
      h.sent.flatMap((m) => (m.t === 'live.event' && m.event.k === 'goLive' ? [m.id] : []));
    const pressed = () => {
      const h = harness();
      h.core.onStatus(true);
      h.core.onState(initialState());
      h.core.submit({ k: 'goLive', playlistId: 'pl' });
      return h;
    };
    const drop = (h: ReturnType<typeof harness>) => {
      h.setHub(false);
      h.core.onStatus(false);
    };
    const back = (h: ReturnType<typeof harness>, s: LiveState) => {
      h.setHub(true);
      h.core.onStatus(true);
      h.core.onWelcome();
      h.core.onState(s);
    };

    it('is sent once more with its id when the connection is back', () => {
      const h = pressed();
      drop(h);
      back(h, initialState());
      expect(sentGoLives(h)).toEqual(['id1', 'id1']);
      h.fire(GO_LIVE_LOST_MS);
      h.core.onState(liveHub());
      expect(sentGoLives(h)).toHaveLength(2);
      expect(h.notices).toEqual([]);
    });

    it('is refused, and not sent later, when the connection stays away', () => {
      const h = pressed();
      drop(h);
      h.fire(GO_LIVE_LOST_MS);
      expect(h.notices).toMatchObject([{ kind: 'unavailable', command: { k: 'goLive', playlistId: 'pl' } }]);
      back(h, initialState());
      expect(sentGoLives(h)).toHaveLength(1);
    });

    it('is not sent again once End service was pressed', () => {
      const h = pressed();
      drop(h);
      h.core.submit({ k: 'endService', at: 1 });
      back(h, initialState());
      expect(sentGoLives(h)).toHaveLength(1);
      h.fire(GO_LIVE_LOST_MS);
      expect(h.notices).toEqual([]);
    });

    it.each([
      ['answered', (h: ReturnType<typeof harness>) => h.core.onAck({ id: 'id1', seq: 1 })],
      ['refused', (h: ReturnType<typeof harness>) => h.core.onAck({ id: 'id1', rejected: 'no' })],
    ])('is not sent again when the hub had %s it', (_what, answer) => {
      const h = pressed();
      answer(h);
      drop(h);
      back(h, initialState());
      expect(sentGoLives(h)).toHaveLength(1);
    });

    it('is refused when this computer takes over a service that was running', () => {
      const h = harness();
      h.core.onStatus(true);
      h.core.onState(liveHub());
      h.core.submit({ k: 'goLive', playlistId: 'other', replaces: 'pl' });
      drop(h);
      h.core.activateFallback();
      expect(h.notices.map((n) => n.kind)).toEqual(['unavailable', 'fallback-on']);
    });
  });

  it('re-submits a command whose ack was lost in a socket blip with its original id (item 13)', () => {
    const h = harness();
    h.core.onStatus(true);
    const hub = liveHub();
    h.core.onState(hub);
    const id = h.core.submit({ k: 'next', at: 5 });
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.event', id });
    expect(h.core.view.live).toBe(0);
    // The socket drops before any ack or delta arrives; the hub may or may not have applied it.
    h.core.onStatus(false);
    h.core.onStatus(true);
    h.sent.length = 0;
    h.core.onState(hub); // the hub's state on reconnect does not show the command
    expect(h.sent).toEqual([{ t: 'live.event', id, event: { k: 'next', at: 5 } }]);
    expect(h.core.view.live).toBe(0); // no snap back
    expect(h.core.pendingCount).toBe(1);
    // The hub had journalled it: it acks the id with the seq it got, and the delta (or state) confirms it.
    const applied = reduce(hub, { k: 'next', at: 5 });
    h.core.onDelta({ seq: applied.seq, fromSeq: hub.seq, event: { k: 'next', at: 5 }, id });
    h.core.onAck({ id, seq: applied.seq });
    expect(h.core.pendingCount).toBe(0);
    expect(h.core.view.live).toBe(0);
    // Confirmed commands are not re-sent on the next full state.
    h.sent.length = 0;
    h.core.onState(applied);
    expect(h.sent).toEqual([]);
  });

  it('does not re-submit commands the hub rejected or confirmed, and drops stale ones', () => {
    let now = 1000;
    const h = harness();
    (h.core as unknown as { deps: { now: () => number } }).deps.now = () => now;
    h.core.onStatus(true);
    const hub = liveHub();
    h.core.onState(hub);
    const a = h.core.submit({ k: 'next', at: 1 });
    const b = h.core.submit({ k: 'next', at: 2 });
    const c = h.core.submit({ k: 'next', at: 3 });
    h.core.onAck({ id: a, rejected: 'no' });
    h.core.onAck({ id: b, seq: hub.seq + 1 });
    h.sent.length = 0;
    h.core.onState(hub);
    expect(h.sent.map((m) => (m as { id?: string }).id)).toEqual([c]);
    now += 61_000;
    h.sent.length = 0;
    h.core.onState(hub);
    expect(h.sent).toEqual([]);
  });

  it('re-sends commands made during a short disconnect', () => {
    const h = harness();
    h.core.onStatus(true);
    const hub = liveHub();
    h.core.onState(hub);
    h.core.onStatus(false);
    h.setHub(false);
    h.core.submit({ k: 'next', at: 5 });
    expect(h.core.view.live).toBe(0);
    h.setHub(true);
    h.core.onStatus(true);
    h.core.onState(hub);
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.event', event: { k: 'next' } });
    expect(h.core.view.live).toBe(0);
    expect(h.fb.activated).toBe(0);
  });
});

describe('LiveCore fallback authority', () => {
  it('activates after the grace period only while live', () => {
    const idle = harness();
    idle.core.onStatus(true);
    idle.core.onStatus(false);
    expect(idle.timers).toHaveLength(0);

    const h = harness();
    h.core.onStatus(true);
    h.core.onState(liveHub());
    h.core.onStatus(false);
    h.core.onStatus(true); // back within the grace period
    h.fire(5000);
    expect(h.fb.activated).toBe(0);
    h.core.onStatus(false);
    h.fire(5000);
    expect(h.fb.activated).toBe(1);
    expect(h.core.authority).toBe('fallback');
    expect(h.clockFallback).toBe(true);
    expect(h.notices.some((n) => n.kind === 'fallback-on')).toBe(true);
  });

  it('applies events with the reducer and broadcasts deltas continuing the sequence', () => {
    const h = harness();
    h.core.onStatus(true);
    const hub = liveHub();
    h.core.onState(hub);
    h.core.onStatus(false);
    h.setHub(false);
    h.core.submit({ k: 'next', at: 100 }); // pending, unsent
    h.fire(5000);
    expect(h.fb.last?.live).toBe(0); // the unsent optimistic event is part of the fallback state
    h.core.submit({ k: 'next', at: 200 });
    expect(h.deltas).toHaveLength(1);
    expect(h.deltas[0]).toMatchObject({ fromSeq: hub.seq + 1, seq: hub.seq + 2 });
    expect(h.core.view.live).toBe(1);
    h.core.submit({ k: 'goLive', playlistId: 'x' });
    expect(h.notices.at(-1)?.kind).toBe('unavailable');
    // No clip plays, so nothing has ended: refused as the hub refuses it (live-core `refuseReport`).
    h.core.externalEvent({ k: 'media.ended', cueIndex: 0, at: 1 });
    expect(h.deltas).toHaveLength(1);
  });

  function inFallback() {
    const h = harness();
    h.core.onStatus(true);
    const hub = liveHub();
    h.core.onState(hub);
    h.core.onStatus(false);
    h.setHub(false);
    h.fire(5000);
    h.core.submit({ k: 'next', at: 100 });
    h.core.submit({ k: 'next', at: 200 });
    h.setHub(true);
    return { h, hub };
  }

  it('adopts when the hub returns with the same playlist and a lower seq', () => {
    const { h, hub } = inFallback();
    const local = h.core.view;
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(hub);
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.adopt', state: local });
    expect(h.core.authority).toBe('fallback');
    // Hub adopts and broadcasts the full state.
    h.core.onState({ ...local });
    expect(h.core.authority).toBe('hub');
    expect(h.fb.deactivated).toBe(1);
    expect(h.clockFallback).toBe(false);
    expect(h.core.view.live).toBe(1);
  });

  it('adopts into an idle (restarted) hub', () => {
    const { h } = inFallback();
    h.core.onWelcome();
    h.core.onState(initialState());
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.adopt' });
  });

  it('takes the hub state when it is newer for the same playlist', () => {
    const { h, hub } = inFallback();
    const newer = { ...hub, seq: hub.seq + 10 };
    h.core.onWelcome();
    h.core.onState(newer);
    expect(h.core.authority).toBe('hub');
    expect(h.notices.some((n) => n.kind === 'hub-newer')).toBe(true);
  });

  it('hands back silently when the hub state has the same seq (nothing changed, item 43)', () => {
    const { h, hub } = inFallback();
    const local = h.core.view;
    h.core.onWelcome();
    h.core.onState({ ...local, seq: local.seq });
    expect(h.core.authority).toBe('hub');
    expect(h.notices.some((n) => n.kind === 'hub-newer')).toBe(false);
    expect(hub.seq).toBeLessThan(local.seq);
  });

  it('asks the operator on a playlist conflict, and keep-local adopts with force', () => {
    const { h } = inFallback();
    const other = reduce(initialState(), { k: 'goLive', resolved: resolved('other', 'Other') });
    h.core.onWelcome();
    h.core.onState(other);
    expect(h.core.reconcile).toBe('conflict');
    expect(h.notices.at(-1)).toMatchObject({ kind: 'conflict', hubPlaylist: 'Other' });
    h.core.resolveConflict('local');
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.adopt', force: true });
  });

  it('take-hub on conflict hands authority back with the hub state', () => {
    const { h } = inFallback();
    const other = reduce(initialState(), { k: 'goLive', resolved: resolved('other', 'Other') });
    h.core.onWelcome();
    h.core.onState(other);
    h.core.resolveConflict('hub');
    expect(h.core.authority).toBe('hub');
    expect(h.core.view.resolved?.playlist.id).toBe('other');
  });

  it('replays commands made while the adoption was in flight', () => {
    const { h, hub } = inFallback();
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(hub);
    const adopted = (h.sent.at(-1) as { state: LiveState }).state;
    h.core.submit({ k: 'prev', at: 300 });
    h.core.onState(adopted);
    expect(h.core.authority).toBe('hub');
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.event', event: { k: 'prev' } });
    expect(h.core.view.live).toBe(0);
  });

  it('activates from a cached live state when the hub never answers after a reload', () => {
    const h = harness(liveHub());
    h.fire(5000);
    expect(h.core.authority).toBe('fallback');
  });
});

describe('LiveCore pending persistence (core restart, design/25)', () => {
  it('exports unconfirmed commands and a restarted core re-sends them with the same ids once', () => {
    const a = harness();
    a.core.onStatus(true);
    const hub = liveHub();
    a.core.onState(hub);
    a.setHub(false);
    const id = a.core.submit({ k: 'next', at: 5 }, 'aid-1');
    expect(id).toBe('aid-1');
    // A second submit with the same id (a re-sent action) is ignored.
    expect(a.core.submit({ k: 'next', at: 5 }, 'aid-1')).toBe('aid-1');
    expect(a.core.pendingCount).toBe(1);
    const saved = a.core.pendingCommands();
    expect(saved.map((p) => p.id)).toEqual(['aid-1']);

    // The core dies; a new one is seeded with the confirmed hub state and the saved commands.
    const b = harness(hub);
    b.core.restorePending(saved);
    expect(b.core.view.live).toBe(0); // proposed at once
    expect(b.sent).toEqual([]); // not connected yet
    b.core.onStatus(true);
    b.core.onState(hub);
    const sent = b.sent.filter((m) => m.t === 'live.event') as { id: string }[];
    expect(sent.map((m) => m.id)).toEqual(['aid-1']);
    expect(b.core.view.live).toBe(0); // applied once, not twice
  });

  it('drops expired, malformed and goLive commands on restore', () => {
    const b = harness(liveHub());
    b.core.restorePending([
      { id: 'old', event: { k: 'next', at: 1 }, at: Date.now() - 120_000 },
      { id: 'gl', event: { k: 'goLive', playlistId: 'x' } as never, at: Date.now() },
      null as never,
      { id: 'ok', event: { k: 'next', at: 1 }, at: Date.now() },
    ]);
    expect(b.core.pendingCommands().map((p) => p.id)).toEqual(['ok']);
  });
});

describe('LiveCore going live without the hub (held service, design/17)', () => {
  const offline = () => {
    const h = harness(undefined, { resolveLocal: (id) => resolved(id, 'Sunday from cache') });
    h.setHub(false);
    h.core.onStatus(false);
    return h;
  };

  it('goes live from this PC only when asked, resolving the playlist locally', () => {
    const h = offline();
    // A plain goLive with the hub away is refused, as before: never automatic.
    h.core.submit({ k: 'goLive', playlistId: 'pl' });
    expect(h.core.view.mode).toBe('idle');
    expect(h.notices.at(-1)).toMatchObject({ kind: 'unavailable' });
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    expect(h.core.view.mode).toBe('live');
    expect(h.core.view.resolved?.playlist.name).toBe('Sunday from cache');
    expect(h.core.authority).toBe('fallback');
    expect(h.core.held).toBe(true);
    expect(h.fb.hold).toBe(true);
    expect(h.deltas.at(-1)?.event.k).toBe('goLive');
    expect(h.notices.at(-1)).toMatchObject({ kind: 'local-live', playlist: 'Sunday from cache' });
    // Every command now applies on this PC.
    h.core.submit({ k: 'go', cueIndex: 1, at: 1 });
    expect(h.core.view.live).toBe(1);
  });

  it('a local goLive while the hub is connected goes through the hub; a resolve failure is reported', () => {
    // The socket came back between the dialog and its confirm: the hub resolves it, nothing is held.
    const h = harness(undefined, { resolveLocal: () => resolved() });
    h.core.onStatus(true);
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    expect(h.core.view.mode).toBe('idle');
    expect(h.core.held).toBe(false);
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.event', event: { k: 'goLive', playlistId: 'pl' } });
    const bad = harness(undefined, {
      resolveLocal: () => {
        throw new Error('Cannot go live: "Intro video" is still processing');
      },
    });
    bad.core.onStatus(false);
    bad.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    expect(bad.core.view.mode).toBe('idle');
    expect(bad.core.held).toBe(false);
    expect(bad.notices.at(-1)).toMatchObject({
      kind: 'rejected',
      reason: expect.stringMatching(/processing/),
    });
  });

  it('does not hand a held service to a hub that comes back, whatever the hub holds', () => {
    const h = offline();
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    h.core.submit({ k: 'go', cueIndex: 1, at: 1 });
    h.setHub(true);
    h.core.onStatus(true);
    h.core.onWelcome();
    // An idle hub, and a hub that is itself live with another service: neither is adopted or followed.
    h.core.onState(initialState());
    h.core.onState(reduce(initialState(), { k: 'goLive', resolved: resolved('other', 'Other') }));
    expect(h.sent.some((m) => m.t === 'live.adopt')).toBe(false);
    expect(h.core.authority).toBe('fallback');
    expect(h.core.view.resolved?.playlist.name).toBe('Sunday from cache');
    expect(h.core.view.live).toBe(1);
    expect(h.fb.hold).toBe(true);
    expect(h.notices.filter((n) => n.kind === 'hub-back-held')).toHaveLength(1);
    expect(h.notices.some((n) => n.kind === 'conflict')).toBe(false);
  });

  it('after End service hands the authority back once the hub answers', () => {
    const h = offline();
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    h.setHub(true);
    h.core.onStatus(true);
    h.core.submit({ k: 'endService', at: 2 });
    expect(h.core.held).toBe(false);
    expect(h.fb.hold).toBe(false);
    expect(h.notices.at(-1)).toMatchObject({ kind: 'held-ended', hubConnected: true });
    expect(h.sent.at(-1)).toEqual({ t: 'live.resync' });
    h.core.onState(initialState());
    expect(h.core.authority).toBe('hub');
    expect(h.fb.deactivated).toBe(1);
    expect(h.sent.some((m) => m.t === 'live.adopt')).toBe(false);
  });

  it('after End service, a hub that is live with another service is followed, never overridden', () => {
    const h = offline();
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    h.setHub(true);
    h.core.onStatus(true);
    h.core.submit({ k: 'endService', at: 2 });
    // Another operator went live through the hub meanwhile: no conflict dialog, no adopt; follow it.
    const other = reduce(initialState(), { k: 'goLive', resolved: resolved('other', 'Other service') });
    h.core.onState(other);
    expect(h.core.authority).toBe('hub');
    expect(h.core.view.resolved?.playlist.name).toBe('Other service');
    expect(h.sent.some((m) => m.t === 'live.adopt')).toBe(false);
    expect(h.notices.some((n) => n.kind === 'conflict')).toBe(false);
  });

  it('after End service with the hub still away, stays in charge and may go live locally again', () => {
    const h = offline();
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    h.core.submit({ k: 'endService', at: 2 });
    expect(h.notices.at(-1)).toMatchObject({ kind: 'held-ended', hubConnected: false });
    expect(h.core.authority).toBe('fallback');
    h.core.submit({ k: 'goLive', playlistId: 'pl2' }, undefined, { local: true });
    expect(h.core.held).toBe(true);
    expect(h.fb.hold).toBe(true);
    // When the hub finally returns idle after that second service ended, nothing is transferred.
    h.core.submit({ k: 'endService', at: 3 });
    h.setHub(true);
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(initialState());
    expect(h.core.authority).toBe('hub');
    expect(h.sent.some((m) => m.t === 'live.adopt')).toBe(false);
  });

  it('a goLive asked for during the hand-back after End service waits for the hub to take over', () => {
    const h = offline();
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    h.setHub(true);
    h.core.onStatus(true);
    h.core.submit({ k: 'endService', at: 2 });
    expect(h.core.reconcile).toBe('awaitState');
    h.sent.length = 0;
    h.core.submit({ k: 'goLive', playlistId: 'pl2' });
    // Not refused as "hub unreachable", not sent yet either: the hub has not got the authority back.
    expect(h.notices.some((n) => n.kind === 'unavailable')).toBe(false);
    expect(h.sent.some((m) => m.t === 'live.event')).toBe(false);
    h.core.onState(initialState());
    expect(h.core.authority).toBe('hub');
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.event', event: { k: 'goLive', playlistId: 'pl2' } });
    // The hub going away again during the hand-back refuses it instead, so the operator is told.
    const g = offline();
    g.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    g.setHub(true);
    g.core.onStatus(true);
    g.core.submit({ k: 'endService', at: 2 });
    g.core.submit({ k: 'goLive', playlistId: 'pl2' });
    g.setHub(false);
    g.core.onStatus(false);
    expect(g.notices.at(-1)).toMatchObject({ kind: 'unavailable', command: { k: 'goLive' } });
    g.setHub(true);
    g.core.onStatus(true);
    g.core.onWelcome();
    g.sent.length = 0;
    g.core.onState(initialState());
    expect(g.sent.some((m) => m.t === 'live.event')).toBe(false);
  });

  it('End service while the hub adopts the fallback service ends it on the hub, with no conflict', () => {
    const h = harness(reduce(initialState(), { k: 'goLive', resolved: resolved() }));
    h.core.onStatus(true);
    h.core.onStatus(false);
    h.timers.find((t) => !t.cleared)!.fn(); // grace: fallback authority
    h.core.submit({ k: 'go', cueIndex: 1, at: 1 });
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(initialState()); // the hub restarted idle: adopt this PC's service
    expect(h.core.reconcile).toBe('adopting');
    h.core.submit({ k: 'endService', at: 2 });
    // The hub answers with the adopted (live) state: the end is replayed to it, no dialog.
    const adopted = (h.sent.at(-1) as { t: 'live.adopt'; state: LiveState }).state;
    h.sent.length = 0;
    h.core.onState(adopted);
    expect(h.core.authority).toBe('hub');
    expect(h.notices.some((n) => n.kind === 'conflict')).toBe(false);
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.event', event: { k: 'endService' } });
  });

  it('resumes a held service after a core restart, telling the windows to keep holding', () => {
    const seed = reduce(initialState(), { k: 'goLive', resolved: resolved('pl', 'Held') });
    const h = harness(seed);
    h.core.resumeHeld();
    expect(h.core.authority).toBe('fallback');
    expect(h.core.held).toBe(true);
    expect(h.fb.hold).toBe(true);
    expect(h.notices.some((n) => n.kind === 'fallback-on')).toBe(false);
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(initialState());
    expect(h.core.authority).toBe('fallback');
  });
});

describe('LiveCore hand-back size (design/27 §3.4)', () => {
  const MiB = 1024 * 1024;
  /** A live service of one imported presentation: `slides` slides of `chars` characters each. */
  function bigResolved(slides: number, chars: number): ResolvedPlaylist {
    const text = 'y'.repeat(chars);
    const style = {
      fontFamily: 'Calibri',
      fontWeight: 400,
      fontStyle: 'normal' as const,
      fontSizePx: 40,
      color: { r: 255, g: 255, b: 255, a: 1 },
      align: 'left' as const,
      valign: 'top' as const,
      lineHeight: 1.2,
      letterSpacing: 0,
      padding: 0,
      transform: 'none' as const,
    };
    return {
      playlist: {
        id: 'pl',
        rev: 1,
        name: 'Big',
        items: [{ id: 'i0', kind: 'presentation', presentationId: 'big' }],
      },
      presentations: {
        big: {
          id: 'big',
          rev: 1,
          title: 'Imported deck',
          kind: 'slides',
          meta: { tags: [] },
          sections: [
            {
              id: 'sec',
              label: 'Deck',
              short: '',
              slides: Array.from({ length: slides }, (_, i) => ({
                id: `sl${i}`,
                objects: [
                  {
                    id: `t${i}`,
                    type: 'text',
                    box: { x: 0, y: 0, w: 1920, h: 1080, rotation: 0 },
                    text,
                    style,
                    opacity: 1,
                  },
                ],
              })),
            },
          ],
          arrangements: [],
          archived: false,
        },
      },
      media: {},
      fonts: [],
      looks: [],
      files: [],
      manifestId: 'm',
    };
  }
  /** The hub went away during the service; this PC took over and moved on; the hub is back. */
  function tookOver(r: ResolvedPlaylist, extra: Partial<LiveCoreDeps> = {}) {
    const h = harness(undefined, extra);
    h.core.onStatus(true);
    const hub = reduce(initialState(), { k: 'goLive', resolved: r });
    h.core.onState(hub);
    h.core.onStatus(false);
    h.setHub(false);
    h.fire(5000);
    h.core.submit({ k: 'next', at: 100 });
    h.setHub(true);
    h.core.onStatus(true);
    h.core.onWelcome();
    return { h, hub };
  }

  it('hands a 13 MiB service back to the hub as usual', () => {
    const r = bigResolved(700, 19_500);
    expect(jsonBytes(r)).toBeGreaterThan(13 * MiB);
    expect(jsonBytes(r)).toBeLessThan(14 * MiB);
    const { h, hub } = tookOver(r);
    h.core.onState(hub);
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.adopt' });
    expect(h.notices.some((n) => n.kind === 'adopt-too-large')).toBe(false);
  });

  it('refuses a hand-back over 15 MiB locally, holds the service, and ends the hub copy after End service', () => {
    const r = bigResolved(820, 19_500);
    const { h, hub } = tookOver(r);
    h.core.onState(hub);
    // Never sent: the hub would close the socket, and the operator would reconnect and try again.
    expect(h.sent.some((m) => m.t === 'live.adopt')).toBe(false);
    const n = h.notices.at(-1) as Extract<LiveNotice, { kind: 'adopt-too-large' }>;
    expect(n).toMatchObject({ kind: 'adopt-too-large', max: SIZE_BUDGETS.adoptMax });
    expect(n.bytes).toBeGreaterThan(SIZE_BUDGETS.adoptMax);
    expect(n.bytes).toBeLessThan(SIZE_BUDGETS.socketMax);
    expect(h.core.authority).toBe('fallback');
    expect(h.core.held).toBe(true);
    expect(h.core.reconcile).toBeNull();
    expect(h.core.staleOnHub).toBe('pl');
    expect(h.fb.hold).toBe(true);
    // Meanwhile the hub's states change nothing: no dialog, no second notice, the service runs here.
    h.core.onState(hub);
    expect(h.notices.filter((x) => x.kind === 'adopt-too-large')).toHaveLength(1);
    expect(h.notices.some((x) => x.kind === 'conflict' || x.kind === 'hub-back-held')).toBe(false);
    h.core.submit({ k: 'next', at: 300 });
    expect(h.core.view.live).toBe(1);
    // End service: the hub still shows its old copy, so it is ended there with this PC's idle state.
    h.core.submit({ k: 'endService', at: 400 });
    expect(h.sent.at(-1)).toEqual({ t: 'live.resync' });
    h.core.onState(hub);
    const adopt = h.sent.at(-1) as Extract<HubOut, { t: 'live.adopt' }>;
    expect(adopt).toMatchObject({ t: 'live.adopt', force: true });
    expect(adopt.state.mode).toBe('idle');
    expect(jsonBytes(adopt)).toBeLessThan(64 * 1024);
    expect(h.core.staleOnHub).toBeUndefined();
    h.core.onState({ ...adopt.state, seq: hub.seq + 10 });
    expect(h.core.authority).toBe('hub');
    expect(h.fb.hold).toBe(false);
  });

  it('after End service follows a hub that went on to another playlist, and resumes the marker after a restart', () => {
    // A small limit stands in for a large service.
    const { h } = tookOver(resolved(), { adoptMaxBytes: 1000 });
    h.core.onState(liveHub());
    expect(h.core.held).toBe(true);
    h.core.submit({ k: 'endService', at: 400 });
    const other = reduce(initialState(), { k: 'goLive', resolved: resolved('other', 'Other service') });
    h.core.onState(other);
    expect(h.core.authority).toBe('hub');
    expect(h.core.view.resolved?.playlist.name).toBe('Other service');
    expect(h.sent.some((m) => m.t === 'live.adopt')).toBe(false);
    // A core restart during such a hold keeps the marker, so End service still ends the hub's copy.
    const seed = reduce(initialState(), { k: 'goLive', resolved: resolved() });
    const g = harness(seed);
    g.core.resumeHeld('pl');
    expect(g.core.staleOnHub).toBe('pl');
    g.core.onStatus(true);
    g.core.onWelcome();
    g.core.submit({ k: 'endService', at: 5 });
    g.core.onState(liveHub());
    expect(g.sent.at(-1)).toMatchObject({ t: 'live.adopt', force: true, state: { mode: 'idle' } });
  });
});

describe('LiveCore after a hand-back, then a silent hub (run 76, design/17)', () => {
  /**
   * CI run 76's order on the operator: the hub dies, the operator takes over and GO moves to cue 1; the
   * restarted hub (which kept cue 0) is handed the service; one GO through the hub, which then falls silent
   * (no delta, no ack, no pong) until the liveness drop and the grace; the operator takes over again, then the
   * hub answers once more. `hubApplied`: whether the silent hub had journalled that GO before it fell silent.
   */
  function run76(hubApplied: boolean) {
    const h = harness();
    const views: LiveState[] = [];
    const sample = () => views.push(h.core.view);
    // A live service whose items have lights, at cue 0 on the hub (seq 2).
    const hub0 = reduce(liveHubWithLights(), { k: 'next', at: 10 });
    expect(hub0.live).toBe(0);
    h.core.onStatus(true);
    h.core.onState(hub0);
    sample();
    // The hub dies; after the grace the operator is the authority; GO to cue 1 over the fallback bus.
    h.core.onStatus(false);
    h.setHub(false);
    h.fire(5000);
    sample();
    h.core.submit({ k: 'next', at: 20 });
    sample();
    expect(h.core.view.live).toBe(1);
    // The hub restarts with its own copy (cue 0, seq 2): welcome, its state, the adopt, its adopted state.
    h.setHub(true);
    h.core.onStatus(true);
    sample();
    h.core.onWelcome();
    h.core.onState(hub0);
    sample();
    const adopt = h.sent.at(-1) as Extract<HubOut, { t: 'live.adopt' }>;
    expect(adopt).toMatchObject({ t: 'live.adopt' });
    expect(adopt.state.live).toBe(1);
    const hub1 = adopt.state;
    h.core.onState(hub1);
    h.core.onAck({ id: 'adopt', seq: hub1.seq });
    sample();
    expect(h.core.authority).toBe('hub');
    // One GO through the hub, then the hub is silent: the liveness drop, the grace, the second fallback.
    h.core.submit({ k: 'next', at: 30 });
    sample();
    const go = h.sent.at(-1) as Extract<HubOut, { t: 'live.event' }>;
    expect(go).toMatchObject({ t: 'live.event', event: { k: 'next' } });
    h.core.onStatus(false);
    h.setHub(false);
    sample();
    h.fire(5000);
    sample();
    expect(h.core.authority).toBe('fallback');
    // The hub answers again, with or without the GO in its journal.
    const hub2 = hubApplied ? reduce(hub1, go.event as LiveEvent) : hub1;
    h.setHub(true);
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(hub2);
    sample();
    const last = h.sent.at(-1);
    if (last?.t === 'live.adopt') {
      h.core.onState(last.state);
      h.core.onAck({ id: 'adopt', seq: last.state.seq });
    }
    sample();
    return { h, views, hub0, hub2, last };
  }

  for (const hubApplied of [false, true]) {
    it(`never shows an older cue, lands the GO once, sends no MIDI twice (hub ${hubApplied ? 'had' : 'lost'} the GO)`, () => {
      const { h, views, last } = run76(hubApplied);
      expect(h.core.authority).toBe('hub');
      expect(h.core.view.live).toBe(2);
      expect(h.core.pendingCount).toBe(0);
      expect(h.notices.filter((n) => n.kind === 'conflict')).toEqual([]);
      // The second hand-back: the hub that lost the GO is handed cue 2; one that had it is followed.
      if (hubApplied) expect(last?.t).not.toBe('live.adopt');
      else expect(last).toMatchObject({ t: 'live.adopt', state: { live: 2 } });
      // The operator's view from the fallback GO on: never below cue 1, its seq never going back.
      const from = views.findIndex((v) => v.live === 1);
      const after = views.slice(from);
      expect(after.map((v) => v.live).every((l) => l !== undefined && l >= 1)).toBe(true);
      for (let i = 1; i < after.length; i++) expect(after[i]!.seq).toBeGreaterThanOrEqual(after[i - 1]!.seq);
      // MIDI out (services/surfaces.ts) fed the same views: cue 1's and cue 2's lights once each, never cue 0's again.
      const lights = new TriggerLights();
      const sent: number[] = [];
      for (let i = 1; i < views.length; i++)
        for (const c of lights.onChange(views[i - 1]!, views[i]!)) sent.push(c.cue.number);
      expect(sent).toEqual([61, 62]);
    });
  }
});

describe('a show (design/31): one deck presented from this computer', () => {
  it('starts on a slide with the hub connected, tells the hub nothing, and ends without a hand-back', () => {
    const h = harness();
    h.core.onStatus(true);
    const r = resolved('show:a', 'Deck');
    const second = Object.values(r.presentations)[0]!.sections[0]!.slides[1]!.id;
    expect(h.core.startShow(r, 1000, second)).toBe(true);
    expect(h.core.view.live).toBe(1);
    expect(h.core.view.cues[1]!.slideId).toBe(second);
    expect(h.fb).toMatchObject({ active: true, hold: true });
    // One show at a time; keys act on it.
    expect(h.core.startShow(resolved('show:b'), 1000)).toBe(false);
    h.core.submit({ k: 'next', at: 1001 });
    expect(h.core.view.live).toBe(2);

    h.core.submit({ k: 'endService', at: 1002 });
    expect(h.core.view.mode).toBe('idle');
    expect(h.core.authority).toBe('hub');
    expect(h.fb.active).toBe(false);
    expect(h.sent).toEqual([]);
    expect(h.notices).toEqual([]);
    // And again, from the first slide.
    expect(h.core.startShow(resolved('show:c'), 1003)).toBe(true);
    expect(h.core.view.live).toBe(0);
  });

  it('takes a newer version of its deck, tells its window, and the hub nothing', () => {
    const h = harness();
    h.core.onStatus(true);
    expect(h.core.updateShow(resolved('show:a'), 1)).toBe(false);
    const r = resolved('show:a', 'Deck');
    h.core.startShow(r, 1000);
    h.core.submit({ k: 'next', at: 1001 });
    const id = h.core.view.cues[1]!.slideId;
    const [p] = Object.values(r.presentations);
    const [first, ...rest] = p!.sections[0]!.slides;
    const sections = [{ ...p!.sections[0]!, slides: [first!, { ...first!, id: 'new' }, ...rest] }];
    const newer = { ...r, manifestId: 'newer', presentations: { [p!.id]: { ...p!, sections } } };
    expect(h.core.updateShow(newer, 1002)).toBe(true);
    expect(h.core.view).toMatchObject({ live: 2, held: { cueIndex: 1 } });
    expect(h.core.view.cues[2]!.slideId).toBe(id);
    expect(h.sent).toEqual([]);
  });

  it('the hub going away and coming back during a show changes nothing', () => {
    const h = harness();
    h.core.onStatus(true);
    h.core.startShow(resolved('show:a'), 1000);
    h.core.onStatus(false);
    h.core.submit({ k: 'next', at: 1001 });
    h.core.onStatus(true);
    h.core.onWelcome();
    expect(h.core.view.live).toBe(1);
    expect(h.core.reconcile).toBeNull();
    expect(h.sent).toEqual([]);
  });
});

describe('rooms (design/39 §4): who runs a service', () => {
  const GRACE = 7;
  const screens = (here: boolean) => {
    const at = { here };
    const h = harness(undefined, { graceMs: GRACE, mayTakeOver: () => at.here });
    h.core.onStatus(true);
    h.core.onState(liveHub());
    h.setHub(false);
    h.core.onStatus(false);
    h.fire(GRACE);
    return { h, at };
  };

  it('the computer with the screens takes over when the hub is gone', () => {
    const { h } = screens(true);
    expect([h.core.authority, h.core.waiting]).toEqual(['fallback', false]);
  });

  it('any other waits, and takes over once the screens are its own', () => {
    const { h, at } = screens(false);
    expect([h.core.authority, h.core.waiting, h.fb.activated]).toEqual(['hub', true, 0]);
    at.here = true;
    h.core.screensHere();
    expect([h.core.authority, h.core.waiting, h.fb.activated]).toEqual(['fallback', false, 1]);
  });

  it('one that waits follows the hub again when it is back', () => {
    const { h } = screens(false);
    h.setHub(true);
    h.core.onStatus(true);
    expect([h.core.authority, h.core.waiting]).toEqual(['hub', false]);
  });

  it('this computer only: the hub is there, is told nothing, and gets the screens back at the end', () => {
    const h = harness(undefined, { resolveLocal: () => resolved() });
    h.core.onStatus(true);
    h.core.onState(initialState());
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true, alone: true });
    expect([h.core.held, h.core.alone, h.fb.hold, h.core.view.mode]).toEqual([true, true, true, 'live']);
    expect(h.sent.filter((m) => m.t === 'live.event')).toEqual([]);
    expect(h.notices).toEqual([expect.objectContaining({ kind: 'local-live', alone: true })]);
    // What the hub says meanwhile changes nothing here.
    h.core.onState(liveHub());
    h.core.submit({ k: 'next', at: 1 });
    expect(h.core.view.live).toBe(0);
    h.core.submit({ k: 'endService', at: 2 });
    expect([h.core.held, h.core.alone]).toEqual([false, false]);
    expect(h.sent.at(-1)).toEqual({ t: 'live.resync' });
  });

  it('without that choice a hub that is there runs it', () => {
    const h = harness(undefined, { resolveLocal: () => resolved() });
    h.core.onStatus(true);
    h.core.onState(initialState());
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    expect([h.core.held, h.core.alone]).toEqual([false, false]);
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.event', event: { k: 'goLive' } });
  });
});

describe('what ended here stays ended (design/42 step 1)', () => {
  /** A service of the hub that this computer took over, two slides in. */
  const tookOver = () => {
    const ended: string[] = [];
    const h = harness(undefined, {
      resolveLocal: (id) => resolved(id, 'Next session'),
      onEndedThere: (s) => ended.push(s),
    });
    h.core.onStatus(true);
    const hub = reduce(liveHub(), { k: 'next', at: 1 });
    h.core.onState(hub, 's1');
    h.core.onStatus(false);
    h.setHub(false);
    h.fire(5000);
    expect(h.core.authority).toBe('fallback');
    h.core.submit({ k: 'next', at: 2 });
    return { h, hub, ended };
  };
  const back = (h: ReturnType<typeof harness>, hub: LiveState, service?: string) => {
    h.setHub(true);
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(hub, service);
  };
  const told = (h: ReturnType<typeof harness>) => h.sent.filter((m) => m.t === 'live.endTaken');

  it('T1.3 the hub’s service that ended here is never shown again, whatever ran since', () => {
    const { h, hub, ended } = tookOver();
    h.core.submit({ k: 'endService', at: 3 });
    h.core.submit({ k: 'goLive', playlistId: 'pl2' }, undefined, { local: true });
    h.core.submit({ k: 'endService', at: 4 });
    back(h, hub, 's1');
    expect(told(h).at(-1)).toEqual({ t: 'live.endTaken', service: 's1', seq: hub.seq });
    expect(h.core.view.mode).toBe('idle');
    expect(h.fb.active && h.fb.hold).toBe(true);
    h.core.onEnded('s1', 'ended');
    h.core.onState(reduce(hub, { k: 'endService', at: 5 }));
    expect(h.core.authority).toBe('hub');
    expect(h.core.view.mode).toBe('idle');
    expect(h.fb.active).toBe(false);
    expect(ended).toEqual(['s1']);
    expect(h.notices.some((n) => n.kind === 'conflict' || n.kind === 'ended-used')).toBe(false);
  });

  it('T1.3 the same after a restart in between', () => {
    const { hub } = tookOver();
    const h = harness();
    h.setHub(false);
    h.core.endedBefore([{ service: 's1', seq: hub.seq }]);
    expect(h.fb.active && h.fb.hold).toBe(true);
    back(h, hub, 's1');
    expect(h.core.view.mode).toBe('idle');
    h.core.onEnded('s1', 'other');
    h.core.onState(reduce(hub, { k: 'endService', at: 5 }));
    expect(h.core.authority).toBe('hub');
    expect(h.core.view.mode).toBe('idle');
  });

  it('tells the hub while a later service runs here, and that service goes on', () => {
    const { h, hub } = tookOver();
    h.core.submit({ k: 'endService', at: 3 });
    h.core.submit({ k: 'goLive', playlistId: 'pl2' }, undefined, { local: true });
    back(h, hub, 's1');
    expect(told(h)).toHaveLength(1);
    h.core.onEnded('s1', 'ended');
    expect(h.core.held).toBe(true);
    expect(h.core.view.resolved?.playlist.id).toBe('pl2');
  });

  it('asks when somebody used it since, and does what is answered', () => {
    for (const choice of ['end', 'follow'] as const) {
      const { h, hub } = tookOver();
      h.core.submit({ k: 'endService', at: 3 });
      const used = reduce(hub, { k: 'next', at: 9 });
      back(h, used, 's1');
      h.core.onEnded('s1', 'used');
      expect(h.notices.at(-1)).toEqual({ kind: 'ended-used', service: 's1' });
      expect(h.core.view.mode).toBe('idle');
      h.core.resolveEnded(choice);
      if (choice === 'end') {
        expect(told(h).at(-1)).toMatchObject({ force: true });
        h.core.onEnded('s1', 'ended');
        h.core.onState(reduce(used, { k: 'endService', at: 10 }));
      } else h.core.onState(used, 's1');
      expect(h.core.authority).toBe('hub');
      expect(h.core.view.mode).toBe(choice === 'end' ? 'idle' : 'live');
    }
  });

  it('follows another service that runs at the hub by now, and asks nothing', () => {
    const { h } = tookOver();
    h.core.submit({ k: 'endService', at: 3 });
    const other = reduce(initialState(), { k: 'goLive', resolved: resolved('church', 'English') });
    back(h, other, 's2');
    expect(h.core.authority).toBe('hub');
    expect(h.core.view.resolved?.playlist.id).toBe('church');
    expect(h.notices.some((n) => n.kind === 'conflict')).toBe(false);
  });

  it('says what was there before each fix, and what the service began with', () => {
    const got: unknown[] = [];
    const h = harness(undefined, {
      resolveLocal: (id) => resolved(id),
      onEnded: ({ began, snap }) => got.push([began, snap.playlist.items[0]!.skipped]),
    });
    h.setHub(false);
    h.core.onStatus(false);
    h.core.submit({ k: 'goLive', playlistId: 'pl' }, undefined, { local: true });
    const p = Object.values(h.core.view.resolved!.presentations)[0]!;
    const sl = p.sections[0]!.slides[0]!;
    const o = sl.objects.find((x) => x.type === 'text')!;
    const where = { presentationId: p.id, slideId: sl.id, objectId: o.id };
    for (const text of ['x', 'y', 'y']) h.core.submit({ k: 'slide.editText', ...where, text });
    h.core.submit({ k: 'item.skip', itemId: 'i0', skipped: true });
    h.core.submit({ k: 'endService', at: 3 });
    expect(got).toEqual([
      [
        {
          was: { [`${p.id} ${sl.id} ${o.id}`]: ['a', 'x'] },
          id: expect.any(String),
          at: expect.any(Number),
          items: [expect.objectContaining({ id: 'i0', skipped: false })],
        },
        true,
      ],
    ]);
  });
});

describe('a loop that goes round at the hub and here', () => {
  const HOUR = 1_700_000_000_000;
  const loopLive = () => {
    const r = resolved();
    r.playlist.items = [
      {
        id: 'loop',
        kind: 'loop',
        defaultSlideMs: 1000,
        entries: [{ id: 'e', kind: 'presentation', presentationId: Object.keys(r.presentations)[0]! }],
      },
    ] as never;
    return reduce(reduce(initialState(), { k: 'goLive', resolved: r }), { k: 'go', cueIndex: 0, at: HOUR });
  };
  const away = () => {
    let now = HOUR;
    const h = harness(undefined, { now: () => now });
    h.core.onStatus(true);
    const hub = loopLive();
    h.core.onState(hub, 's1');
    h.setHub(false);
    h.core.onStatus(false);
    now = HOUR + 5200;
    h.fire(5000);
    return { h, hub };
  };
  const back = (h: ReturnType<typeof harness>, hub: LiveState) => {
    h.setHub(true);
    h.core.onStatus(true);
    h.core.onWelcome();
    h.core.onState(hub, 's1');
  };

  it('is where it would have been when this computer takes over', () => {
    const { h, hub } = away();
    expect(h.core.view.seq).toBe(hub.seq + 5);
    expect(h.core.view.layers.slide.content).toMatchObject({ cueIndex: 5 % hub.cues.length });
  });

  it('follows the hub without a word when nobody did anything here', () => {
    const { h, hub } = away();
    back(h, { ...hub, seq: hub.seq + 50 });
    expect(h.core.authority).toBe('hub');
    expect(h.notices.some((n) => n.kind === 'hub-newer')).toBe(false);
  });

  it('tells the windows, before the change itself, that somebody did something here', () => {
    const { h, hub } = away();
    // The loop alone is no reason for a window to stay: it goes on at the hub as well.
    expect(h.fb.used).toBe(false);
    h.fb.usedAt.length = 0;
    h.core.submit({ k: 'clear', layer: 'slide', at: HOUR + 5300 });
    expect(h.fb.usedAt).toEqual([true]);
    // Until the hub has it.
    back(h, { ...hub, seq: hub.seq + 50 });
    expect(h.fb.used).toBe(true);
    h.core.onState({ ...h.core.view, seq: hub.seq + 51 }, 's1');
    expect(h.core.authority).toBe('hub');
    expect(h.fb.used).toBe(false);
  });

  it('tells the windows from the start when something was pressed before this computer took over', () => {
    const h = harness();
    h.core.onStatus(true);
    h.core.onState(loopLive(), 's1');
    h.setHub(false);
    h.core.onStatus(false);
    h.core.submit({ k: 'clear', layer: 'slide', at: HOUR + 100 });
    h.fire(5000);
    expect(h.core.authority).toBe('fallback');
    expect(h.fb.used).toBe(true);
  });

  it('gives the hub what somebody did here, however far the loop got there', () => {
    const { h, hub } = away();
    h.core.submit({ k: 'clear', layer: 'slide', at: HOUR + 5300 });
    back(h, { ...hub, seq: hub.seq + 50 });
    expect(h.sent.at(-1)).toMatchObject({ t: 'live.adopt', taken: { service: 's1', seq: hub.seq } });
    // Somebody did something there as well: the hub says no, and its state follows.
    h.core.onAck({ id: 'adopt', rejected: 'hub state is newer' });
    h.core.onState({ ...hub, seq: hub.seq + 50 }, 's1');
    expect(h.core.authority).toBe('hub');
    expect(h.notices.some((n) => n.kind === 'hub-newer')).toBe(true);
  });
});

it('a hub that went silent has one second to come back: whoever pressed GO has waited already', () => {
  const h = harness();
  h.core.onStatus(true);
  h.core.onState(liveHub(), 's1');
  h.setHub(false);
  h.core.onStatus(false);
  h.core.onSilent();
  h.fire(5000);
  expect(h.core.authority).toBe('hub');
  h.fire(1000);
  expect(h.core.authority).toBe('fallback');
});
