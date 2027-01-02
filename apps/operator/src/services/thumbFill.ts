import { ApiFailure, api } from '@ordo/client';
import {
  decksOf,
  dressedSlide,
  expandCues,
  type Media,
  type Playlist,
  type Presentation,
  runningBackgrounds,
  shownBackground,
  shownDeck,
  type Slide,
} from '@ordo/domain';
import { THUMB_SIZE } from '@ordo/domain/thumbSize.ts';
import { venueToday } from '../lib/planWords.ts';
import { sortPlaylistsUpcoming } from '../lib/playlists.ts';
import { useBake } from '../state/bake.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import type { ThumbJob } from '../workers/thumb.worker.ts';
import { realGate } from './bakeGate.ts';
import { goLivePressedAt } from './bakeHold.ts';
import { bakeTestMode } from './bakeTest.ts';
import { log } from './log.ts';
import { fillOn } from './thumbFillSwitch.ts';
import { give, isHere, keepHere, keyOfJob, mayGive, serviceOn } from './thumbStore.ts';
import { slideImages, stillHash, thumbs } from './thumbs.ts';

/**
 * Booth makes the thumbnails the hub lacks (design/52 §4): whenever no service is on, one slide at a time, until every slide
 * of every deck it may change has one. What somebody looks at is drawn first (services/thumbs.ts `fill`). Each step asks
 * again whether it may go on, so a service that starts waits for nothing but the slide in hand, which is then not sent.
 */
export const FILL = {
  startMs: 20_000,
  /** Between two slides. */
  gapMs: 250,
  /** After End service, and after Go live was pressed. */
  resumeMs: 120_000,
  /** How often it looks whether it may go on. */
  lookMs: 5_000,
  /** After the library changed. */
  settleMs: 10_000,
  /** A slide that cannot be drawn whole is left after this many tries, until it changes. */
  tries: 3,
  /** Keys of one question to the hub. */
  ask: 200,
  /** How long keys are computed before the page gets its turn. */
  sliceMs: 8,
} as const;

/** One thumbnail to be there. `here`: on this computer too, for a service without the hub. */
type Wanted = { of: string; job: ThumbJob; here?: true };
type Lib = Pick<
  ReturnType<typeof useLibrary.getState>['data'],
  'presentations' | 'playlists' | 'media' | 'fonts' | 'settings' | 'access'
>;

/** What is wanted, the most useful first: the next plan, a cover for each deck, then the rest, the newest deck first. */
export function* wantedThumbs(
  lib: Lib,
  next: Playlist | undefined,
  skip: (p: Presentation) => boolean = () => false,
): Generator<Wanted> {
  const media = new Map(lib.media.map((m) => [m.id, m]));
  const job = (p: Presentation, slide: Slide, bg: string | undefined): ThumbJob => ({
    slide,
    isSong: p.kind === 'song',
    bg: bg ? stillHash(media.get(bg)) : undefined,
    images: slideImages(slide, (id) => media.get(id)),
    ...THUMB_SIZE,
    of: p.id,
    ...(thumbs.scopeOf(p.id) ? { fontScope: p.id } : {}),
  });
  const own = (p: Presentation, s: Slide): Wanted => ({
    of: p.id,
    job: job(p, dressedSlide(p, s), shownBackground(p, s)),
  });
  if (next) for (const w of planThumbs(lib, next, media, job)) yield w;
  const decks = lib.presentations
    .filter((p) => !skip(p))
    .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
  for (const p of decks) {
    const all = p.sections.flatMap((s) => s.slides);
    const cover = all.find((s) => !s.hidden) ?? all[0];
    if (cover) yield own(p, cover);
  }
  for (const p of decks) for (const sec of p.sections) for (const s of sec.slides) yield own(p, s);
}

/** The slides of a plan as Booth's grid shows them, each over what runs behind it. */
function* planThumbs(
  lib: Lib,
  playlist: Playlist,
  media: ReadonlyMap<string, Media>,
  job: (p: Presentation, s: Slide, bg: string | undefined) => ThumbJob,
): Generator<Wanted> {
  const ids = new Set(playlist.items.flatMap(decksOf).map((d) => d.presentationId));
  const presentations = Object.fromEntries(
    lib.presentations.filter((p) => ids.has(p.id)).map((p) => [p.id, shownDeck(p)]),
  );
  const cues = expandCues({ playlist, presentations, media: Object.fromEntries(media) });
  const behind = runningBackgrounds(cues, (id) => media.get(id), playlist.items);
  const slides = new Map(
    Object.values(presentations).flatMap((p) =>
      p.sections.flatMap((s) => s.slides.map((sl) => [`${p.id} ${sl.id}`, { p, sl }] as const)),
    ),
  );
  for (const c of cues) {
    const at = c.kind === 'slide' ? slides.get(`${c.presentationId} ${c.slideId}`) : undefined;
    if (at) yield { of: at.p.id, job: job(at.p, at.sl, behind[c.index]), here: true };
  }
}

export type FillDeps = {
  lib(): Lib;
  next(): Playlist | undefined;
  /** Why it must wait now; undefined: it may go on. */
  hold(): string | undefined;
  may(of: string): boolean;
  keyOf(job: ThumbJob): string;
  missing(of: { id: string; keys: string[] }[]): Promise<{ id: string; keys: string[] }[]>;
  draw(job: ThumbJob): Promise<Blob | undefined>;
  give(of: string, key: string, blob: Blob): Promise<void>;
  isHere(key: string): Promise<boolean>;
  keepHere(key: string, blob: Blob): Promise<void>;
  fetch(of: string, key: string): Promise<Blob | undefined>;
  sleep(ms: number): Promise<void>;
  now(): number;
};

/** One way through all that is wanted. `held`: it had to stop; `made`: how many it drew. */
export function createFill(d: FillDeps) {
  /** Known to be on the hub, or not to be had: not asked about again while this page is open. */
  const done = new Set<string>();
  const failed = new Map<string, number>();
  /** The decks that were gone through, with what else they were drawn from: a save of one costs no look at the others. */
  const through = new WeakMap<Presentation, Pick<Lib, 'media' | 'fonts' | 'access'>>();

  async function make(w: Wanted, key: string): Promise<boolean> {
    const blob = await d.draw(w.job);
    if (d.hold()) return false;
    if (!blob) {
      const n = (failed.get(key) ?? 0) + 1;
      failed.set(key, n);
      if (n >= FILL.tries) {
        done.add(key);
        failed.delete(key);
      }
      return true;
    }
    try {
      await d.give(w.of, key, blob);
    } catch (e) {
      // The deck went meanwhile, or is not theirs to change any more.
      if (!(e instanceof ApiFailure) || (e.status !== 404 && e.status !== 403)) throw e;
    }
    done.add(key);
    if (w.here) await d.keepHere(key, blob);
    return true;
  }

  async function batch(part: Map<string, Wanted>): Promise<{ held: boolean; made: number }> {
    const by = new Map<string, string[]>();
    for (const [key, w] of part) {
      const keys = by.get(w.of);
      if (keys) keys.push(key);
      else by.set(w.of, [key]);
    }
    const lacks = new Set(
      (await d.missing([...by].map(([id, keys]) => ({ id, keys })))).flatMap((m) => m.keys),
    );
    let made = 0;
    for (const [key, w] of part) {
      if (d.hold()) return { held: true, made };
      if (!lacks.has(key)) {
        done.add(key);
        if (!w.here || (await d.isHere(key))) continue;
        const blob = await d.fetch(w.of, key);
        if (blob) await d.keepHere(key, blob);
        continue;
      }
      if (!(await make(w, key))) return { held: true, made };
      made++;
      await d.sleep(FILL.gapMs);
    }
    return { held: false, made };
  }

  return async function pass(): Promise<{ held: boolean; made: number }> {
    let part = new Map<string, Wanted>();
    let made = 0;
    let since = d.now();
    const lib = d.lib();
    const { media, fonts, access } = lib;
    const skip = (p: Presentation) => {
      const t = through.get(p);
      return !!t && t.media === media && t.fonts === fonts && t.access === access;
    };
    for (const w of wantedThumbs(lib, d.next(), skip)) {
      if (d.now() - since > FILL.sliceMs) {
        await d.sleep(0);
        since = d.now();
        if (d.hold()) return { held: true, made };
      }
      if (!d.may(w.of)) continue;
      const key = d.keyOf(w.job);
      if (done.has(key) || part.has(key)) continue;
      part.set(key, w);
      if (part.size < FILL.ask) continue;
      const r = await batch(part);
      made += r.made;
      if (r.held) return { held: true, made };
      part = new Map();
      since = d.now();
    }
    const r = part.size ? await batch(part) : { held: false, made: 0 };
    if (!r.held && !failed.size) for (const p of lib.presentations) through.set(p, { media, fonts, access });
    return { held: r.held, made: made + r.made };
  };
}

/** Runs for as long as Booth is open. Returns how to stop. */
export function startThumbFill(): () => void {
  const test = bakeTestMode();
  // The tests of everything else measure a Booth with nothing of its own to do.
  if (test && new URLSearchParams(location.search).get('thumbFill') !== '1') return () => undefined;
  let stopped = false;
  let wake: (() => void) | undefined;
  let changedAt = 0;
  let serviceAt = Number.NEGATIVE_INFINITY;
  const resumeMs = test ? 1000 : FILL.resumeMs;
  const sleep = (ms: number) =>
    new Promise<void>((resolve) => {
      const t = setTimeout(resolve, ms);
      wake = () => {
        clearTimeout(t);
        resolve();
      };
    });
  const hold = (): string | undefined => {
    if (stopped) return 'stopped';
    if (!fillOn()) return 'off';
    if (!realGate().ok) return 'gate';
    const live = useLive.getState();
    const lib = useLibrary.getState();
    if (!live.hubConnected || !lib.loaded || lib.error) return 'hub';
    if (serviceOn() || live.goLivePrepare) {
      serviceAt = Date.now();
      return 'service';
    }
    if (Date.now() - Math.max(serviceAt, goLivePressedAt()) < resumeMs) return 'resume';
    // The pictures the screens use come first (services/bake.ts).
    if (useBake.getState().running) return 'bake';
    return undefined;
  };
  const pass = createFill({
    lib: () => useLibrary.getState().data,
    next() {
      const { data } = useLibrary.getState();
      return sortPlaylistsUpcoming(data.playlists, venueToday(data.settings.general.timeZone))[0];
    },
    hold,
    may: mayGive,
    keyOf: keyOfJob,
    missing: async (of) =>
      (
        await api<{ missing: { id: string; keys: string[] }[] }>('/thumbs/missing', {
          method: 'POST',
          json: { of },
        })
      ).missing,
    draw: (job) => thumbs.fill(job),
    give,
    isHere,
    keepHere,
    fetch: (of, key) =>
      api<Blob | undefined>(`/presentations/${encodeURIComponent(of)}/thumbs/${key}`).catch(() => undefined),
    sleep,
    now: () => performance.now(),
  });
  const offLib = useLibrary.subscribe((s, was) => {
    const a = s.data;
    const b = was.data;
    if (
      a.presentations === b.presentations &&
      a.playlists === b.playlists &&
      a.media === b.media &&
      a.fonts === b.fonts &&
      a.access === b.access
    )
      return;
    changedAt++;
  });
  // A service is noticed when it starts, however long the slide in hand takes.
  const offLive = useLive.subscribe(() => {
    if (serviceOn()) serviceAt = Date.now();
  });

  void (async () => {
    await sleep(test ? 0 : FILL.startMs);
    let seen = -1;
    while (!stopped) {
      if (hold() || seen === changedAt) {
        await sleep(test ? 200 : FILL.lookMs);
        continue;
      }
      if (seen >= 0) await sleep(test ? 200 : FILL.settleMs);
      const at = changedAt;
      try {
        const r = await pass();
        if (!r.held) seen = at;
        if (r.made) log('info', `thumbnails made for everyone: ${r.made}`);
      } catch (e) {
        // An older hub knows no thumbnails; any other answer may be better later.
        if (e instanceof ApiFailure && e.status === 404) return;
        await sleep(FILL.resumeMs);
      }
    }
  })();
  return () => {
    stopped = true;
    wake?.();
    offLib();
    offLive();
  };
}
