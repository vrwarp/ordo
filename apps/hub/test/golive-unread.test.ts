/**
 * A goLive leaves the decks of its copy unread (`DECKS_UNREAD_ON`, domain unreadDecks.ts): what the service does, sends,
 * writes and hands to the library is to the byte what it is when the whole copy is parsed, and only the decks something
 * was done to are read.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type Cue,
  isUnread,
  type LiveCommand,
  type LiveEvent,
  type LiveState,
  type Media,
  newId,
  type Presentation,
  type ResolvedPlaylist,
  type Slide,
  type TextObject,
} from '@ordo/domain';
import pino from 'pino';
import { afterEach, describe, expect, it } from 'vitest';
import { copyJson, partedCues, readCopy, readCues, spannedCopy } from '../src/copybytes.ts';
import { openLiveDb } from '../src/db.ts';
import { LiveService } from '../src/live.ts';
import { bundleBytes, bundleSource } from './byref-helpers.ts';
import { song } from './helpers.ts';

const OP = { role: 'operate' as const };
const log = pino({ level: 'silent' });
const file = { hash: 'c'.repeat(64), bytes: 10, mime: 'video/mp4', path: 'media/cc/c.mp4' };
const media = (id: string, kind: Media['kind']): Media =>
  ({
    id,
    rev: 1,
    name: `“${id}” é 🎵`,
    tags: [],
    kind,
    original: file,
    delivery: file,
    state: 'ready',
    loop: false,
    isBackground: false,
    durationMs: 4000,
  }) as Media;

/** Every kind of item: songs (one twice, one with a title slide), a loop of decks and a clip with music, a video, a header, a timer. */
function bundle(name = 'Sunday') {
  const songs = Array.from({ length: 6 }, (_, i) => song(`Song ${i} – “ünï” 🎶\u2028`));
  songs[1]!.meta = { ...songs[1]!.meta, titleSlide: true } as Presentation['meta'];
  songs[2]!.sections[0]!.slides[0]!.hidden = true;
  const deck = (i: number, over: object = {}) => ({
    id: `i${i}`,
    kind: 'presentation',
    presentationId: songs[i]!.id,
    ...over,
  });
  return {
    playlist: {
      id: 'pl',
      rev: 3,
      name,
      items: [
        { id: 'h', kind: 'header', title: 'Welcome' },
        {
          id: 'loop',
          kind: 'loop',
          title: 'Before',
          defaultSlideMs: 5000,
          audioMediaId: 'music',
          entries: [
            { id: 'e1', kind: 'presentation', presentationId: songs[4]!.id },
            { id: 'e2', kind: 'media', mediaId: 'clip' },
            { id: 'e3', kind: 'presentation', presentationId: songs[5]!.id },
          ],
        },
        deck(0),
        deck(1, { audioMediaId: 'music' }),
        { id: 'clip', kind: 'media', mediaId: 'clip' },
        deck(2, { skipped: true }),
        { ...deck(0), id: 'again' },
        deck(3, { hiddenSlides: [songs[3]!.sections[0]!.slides[0]!.id] }),
      ],
    },
    presentations: Object.fromEntries(songs.map((s) => [s.id, s])),
    media: { clip: media('clip', 'video'), music: media('music', 'audio') },
    fonts: [],
    looks: [],
    general: {},
  };
}

const stops: (() => void)[] = [];
afterEach(() => {
  for (const s of stops.splice(0)) s();
});

let clock = 1_000_000;
function service(bytes: Uint8Array, decksUnread: boolean, dir = mkdtempSync(join(tmpdir(), 'ordo-unread-'))) {
  const db = openLiveDb(join(dir, 'live.db'));
  const live = new LiveService(db, bundleSource({ pl: bytes }), log, {
    snapshotIntervalMs: 3_600_000,
    now: () => clock,
    decksUnread,
  });
  stops.push(() => {
    live.stop();
    rmSync(dir, { recursive: true, force: true });
  });
  return { live, db, dir };
}

const decks = (s: LiveState) => s.resolved!.presentations;
const unread = (s: LiveState) => Object.keys(decks(s)).filter((id) => isUnread(decks(s), id));
/** The state as JSON, its decks not read for it. */
const text = (s: LiveState) => {
  const { resolved, ...rest } = s;
  return `${JSON.stringify(rest)}\n${resolved ? copyJson(resolved).toString() : ''}`;
};
const rows = (db: ReturnType<typeof openLiveDb>) => ({
  snapshot: db.prepare('SELECT seq, json FROM live_snapshot').all(),
  journal: db.prepare('SELECT seq, kind, event_json FROM live_journal ORDER BY seq').all(),
  copies: db.prepare('SELECT resolved_id, copy, bytes, json FROM live_resolved ORDER BY 1, 2').all(),
  cues: db.prepare('SELECT cues_id, bytes, json FROM live_cues ORDER BY 1').all(),
  // What the service changed; its record's own lines, and its id, differ by themselves.
  aside: (
    db.prepare("SELECT json FROM live_aside WHERE key LIKE 'fixes%' ORDER BY at, rowid").all() as {
      json: string;
    }[]
  )
    .map((r) => JSON.parse(r.json) as { t?: string; service?: string })
    .filter((j) => !j.t)
    .map(({ service: _, ...job }) => job),
});

function random(seed: number) {
  let x = seed;
  return (n: number) => {
    x = (Math.imul(x, 1_103_515_245) + 12_345) >>> 0;
    return (x >>> 8) % n;
  };
}

/** Something an operator does, chosen by `r` from what `s` (read whole) has. */
function command(s: LiveState, r: (n: number) => number): LiveCommand | LiveEvent {
  const at = clock;
  const items = s.resolved!.playlist.items;
  const all = Object.values(s.resolved!.presentations);
  const p = all[r(all.length)]!;
  const slides = p.sections.flatMap((x) => x.slides);
  const slide = slides[r(slides.length)]!;
  const item = items[r(items.length)]!;
  const deckItems = s.cues.filter((c) => c.presentationId).map((c) => c.entryId ?? c.itemId);
  const itemId = deckItems[r(deckItems.length)]!;
  switch (r(12)) {
    case 0:
    case 1:
      return { k: 'go', cueIndex: r(s.cues.length), at };
    case 2:
      return { k: 'next', at };
    case 3:
      return { k: 'prev', at };
    case 4:
      return { k: 'item.skip', itemId: item.id, skipped: r(2) === 0 };
    case 5: {
      const of =
        s.resolved!.presentations[s.cues.find((c) => (c.entryId ?? c.itemId) === itemId)!.presentationId!]!;
      const ids = of.sections.map((x) => x.id);
      return {
        k: 'item.arrange',
        itemId,
        sections: r(3) ? Array.from({ length: 1 + r(4) }, () => ids[r(ids.length)]!) : null,
      };
    }
    case 6:
      return { k: 'item.hideSlides', itemId, hiddenSlides: r(3) ? [slide.id] : [] };
    case 7:
    case 8:
      return {
        k: 'slide.editText',
        presentationId: p.id,
        slideId: slide.id,
        objectId: slide.objects.find((o) => o.type === 'text')?.id ?? 'none',
        text: `Fixed ${r(1000)} “é” 🎵`,
      };
    case 9:
      return { k: 'clear', layer: 'slide', at };
    case 10:
      return { k: 'select', cueIndex: r(s.cues.length) };
    default:
      return { k: 'nextItem', at };
  }
}

describe('decks unread until something needs them', () => {
  it('does, sends, writes and saves what the whole copy does, whatever is done to it', async () => {
    let stayed = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const r = random(seed);
      const bytes = bundleBytes(bundle());
      const [a, b] = [service(bytes, true), service(bytes, false)];
      const events: string[][] = [[], []];
      for (const [i, x] of [a, b].entries())
        x.live.onDelta((d) =>
          events[i]!.push(
            d.copy
              ? `${d.seq} ${d.copy.id} ${Buffer.from(d.copy.json).toString()}`
              : JSON.stringify({ seq: d.seq, event: d.event }),
          ),
        );
      const both = async (cmd: LiveCommand | LiveEvent) => {
        const out = await Promise.all(
          [a, b].map((x) => x.live.submitQueued(cmd, OP).catch((e: Error) => e.message)),
        );
        expect(out[0]).toEqual(out[1]);
      };
      await both({ k: 'goLive', playlistId: 'pl' });
      expect(unread(a.live.state)).toHaveLength(6);
      expect(unread(b.live.state)).toHaveLength(0);
      for (let i = 0; i < 25; i++) {
        clock += r(3000);
        await both(command(b.live.state, r));
        expect(text(a.live.state)).toBe(text(b.live.state));
        expect(copyJson(b.live.state.resolved!).toString()).toBe(JSON.stringify(b.live.state.resolved));
        expect(a.live.rows.cuesJson()).toBe(b.live.rows.cuesJson());
        if (r(6) === 0) for (const x of [a, b]) x.live.snapshot(true);
        expect(a.live.rows.resolvedCopy()!.id).toBe(b.live.rows.resolvedCopy()!.id);
      }
      stayed += unread(a.live.state).length;
      for (const x of [a, b]) x.live.snapshot(true);
      await new Promise((ok) => setTimeout(ok, 5));
      // The second row of a copy may still be on its way (`afterPoll`).
      for (const x of [a, b]) x.live.snapshot(true);
      expect(rows(a.db)).toEqual(rows(b.db));
      // A hub started again on what the first wrote has the same service.
      const again = service(bytes, true, a.dir);
      again.live.restore();
      expect(again.live.restoreWarnings).toEqual([]);
      expect(JSON.parse(JSON.stringify(again.live.state))).toEqual(JSON.parse(JSON.stringify(b.live.state)));
      await both({ k: 'endService', at: clock });
      expect(rows(a.db).aside).toEqual(rows(b.db).aside);
      expect(events[0]).toEqual(events[1]);
    }
    expect(stayed).toBeGreaterThan(10);
  });

  it('reads only the deck something is done to, and none at a take-over or End service', async () => {
    const { live, db } = service(bundleBytes(bundle()), true);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl' }, OP);
    const ids = Object.keys(decks(live.state));
    const cue = (item: string) => live.state.cues.find((c) => c.itemId === item)!;
    const readNow = () => ids.filter((id) => !unread(live.state).includes(id));
    live.submit({ k: 'go', cueIndex: cue('i1').index, at: clock }, OP);
    live.snapshot(true);
    live.locks();
    expect(readNow()).toEqual([]);
    await live.submitQueued({ k: 'goLive', playlistId: 'pl' }, OP);
    expect(readNow()).toEqual([]);

    live.submit({ k: 'item.skip', itemId: 'i3', skipped: true }, OP);
    expect(readNow()).toEqual([cue('i3').presentationId]);
    const first = decks(live.state)[cue('i0').presentationId!]!.sections[0]!.slides[0]!;
    live.submit(
      {
        k: 'slide.editText',
        presentationId: cue('i0').presentationId!,
        slideId: first.id,
        objectId: first.objects[0]!.id,
        text: 'Fixed',
      },
      OP,
    );
    live.snapshot(true);
    expect(new Set(readNow())).toEqual(new Set([cue('i3').presentationId, cue('i0').presentationId]));
    const before = live.state;
    live.submit({ k: 'endService', at: clock }, OP);
    expect(unread(before)).toHaveLength(4);
    const [job] = rows(db).aside as { fixes?: unknown }[];
    expect(job!.fixes).toMatchObject({
      playlist: { id: 'pl' },
      decks: [
        {
          id: cue === undefined ? '' : before.cues.find((c) => c.itemId === 'i0')!.presentationId,
          texts: [{ text: 'Fixed' }],
        },
      ],
    });
  });

  it('puts a copy together to the byte and finds its decks in it', () => {
    const slide = {
      id: 's',
      objects: [{ type: 'text', text: '“{}”\\ \u2028 🎶' } as unknown as TextObject],
    } as Slide;
    const deck = (id: string) =>
      ({ id, title: 'é', sections: [{ id: 'x', slides: [slide] }] }) as unknown as Presentation;
    for (const ids of [[], ['a'], ['b', '10', '9', 'a"\\é', '__proto__']]) {
      const presentations: ResolvedPlaylist['presentations'] = {};
      for (const id of ids)
        Object.defineProperty(presentations, id, { value: deck(id), enumerable: true, configurable: true });
      const r = {
        manifestId: 'm',
        presentations,
        themes: undefined,
        media: { presentations: { a: 1 } },
        playlist: { id: 'p', items: [] },
      } as unknown as ResolvedPlaylist;
      const { buffer, deckSpans } = spannedCopy(r);
      const whole = JSON.stringify(r);
      expect(Buffer.from(buffer).toString()).toBe(whole);
      const back = readCopy(buffer, deckSpans);
      expect(Object.keys(back)).toEqual(Object.keys(JSON.parse(whole) as object));
      expect(copyJson(back).toString()).toBe(whole);
      expect(Object.keys(back.presentations).every((id) => isUnread(back.presentations, id))).toBe(true);
      expect(JSON.stringify(back)).toBe(whole);
      expect(copyJson(back).toString()).toBe(whole);
    }
  });

  it('reads a cue list in parts', async () => {
    for (const n of [0, 1, 249, 250, 251, 1000]) {
      const cues = Array.from(
        { length: n },
        (_, index) => ({ index, label: `é ${newId()}`, x: undefined }) as unknown as Cue,
      );
      const { json, ends } = partedCues(cues);
      expect(Buffer.from(json).toString()).toBe(JSON.stringify(cues));
      expect(await readCues(json, ends)).toEqual(JSON.parse(JSON.stringify(cues)));
    }
  });
});
