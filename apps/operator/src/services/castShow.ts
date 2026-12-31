import { api, ApiFailure, fileUrl, hubNow } from '@ordo/client';
import type { Media, Slide } from '@ordo/domain';
import {
  CAST_GLIMPSE,
  CAST_NAMESPACE,
  type CastPass,
  type CastPicture,
  type CastShot,
  type FromTv,
  HEADER_CAST,
  type ToTv,
} from '@ordo/protocol/cast.ts';
import { castDrawings, type CastDrawing, type CastPlan, castPlan, photoSizes } from '../lib/castFrame.ts';
import { NoPhoto, photoSize, screenPhoto } from '../lib/castPhoto.ts';
import { canCast, castContext, type CastSession } from '../lib/castSender.ts';
import { useLibrary } from '../state/library.ts';
import { useLive } from '../state/live.ts';
import { useSession } from '../state/session.ts';
import { toast } from '../state/toasts.ts';
import { dropLoops, keepLoops, loopFailed, loopOf } from './castLoops.ts';
import type { Controller } from './controller.ts';
import { onFontsChanged } from './fonts.ts';
import { presentOn, setTvConnected, setTvPlainer, setTvSilent, useShow } from './show.ts';
import { wholeSlide } from './slidePictures.ts';
import { slideImages, stillHash, thumbs } from './thumbs.ts';

/**
 * A show on a TV over Google Cast (design/46). The show runs in this page's core as any other; in place of a window
 * there is a TV, whose page is told which slide and step it is and draws that itself. This page makes the photos the size
 * of the screen, and draws what the TV cannot. Both go by way of the hub: a Cast message holds 64 kB.
 */

/** Pictures known to be at the hub, by what they show; it keeps a few more. */
const SENT_MAX = 200;
/** A slide with more photos than this goes to the TV as one picture. */
const PHOTOS_MAX = 100;
/** Slides the TV said it cannot draw, as they were. */
const CANNOT_MAX = 200;
/** A TV that has said nothing for this long may have frozen (design/46 §10). */
const SILENT_MS = 15_000;
/** One that was just chosen has its page to load first. */
const LOADING_MS = 45_000;
/** How long a TV gets to close the last show before another begins: the click that chose it counts for 5 s. */
const CLOSING_MS = 4000;
/** A slide is not kept back longer than this for a glimpse of it. */
const GLIMPSE_MS = 120;
/** After this many answers that something is missing in a row the TV is left as it is. */
const TRIES = 4;

let session: CastSession | undefined;
/** The session of a show that was ended: Google's library calls it the present one until the TV has closed its page. */
let closing: CastSession | undefined;
let pass: { deckId: string; got: Promise<CastPass> } | undefined;
const sent = new Map<string, Promise<CastPicture>>();
const cannot = new Map<string, string>();
let heardUntil = 0;
/** From the time, so that it is another one after a reload. */
let fonts = Date.now();
let n = 0;
let shownKey = '';
/** The countdown that the TV was last told of. */
let counting: string | undefined;
let glimpsed: { key: string; got: Promise<string | undefined> } | undefined;
let tries = 0;
let told = 0;
let stop: (() => void) | undefined;

const appId = () => useSession.getState().me?.cast;
/** Whether this hub and this browser can show a deck on a TV. A deck of Guest Decks is not on the hub: the caller knows. */
export const tvOffered = (): boolean => !!appId() && canCast();

/** Loads Google's library ahead: a browser opens the list of TVs only right after a click. */
export function warmTv(): void {
  const id = appId();
  if (id && tvOffered()) void context(id).catch(() => undefined);
}

let heard = false;
async function context(id: string) {
  const c = await castContext(id);
  if (!heard) {
    heard = true;
    c.addEventListener('sessionstatechanged', (e) => {
      if (e.sessionState === 'SESSION_STARTED' || e.sessionState === 'SESSION_RESUMED')
        take(c.getCurrentSession());
      else if (e.sessionState === 'SESSION_ENDED') {
        const which = c.getCurrentSession();
        if (!which || which === session) take(null);
      }
    });
    take(c.getCurrentSession());
  }
  return c;
}

function take(s: CastSession | null): void {
  if (s && s === closing) return;
  if (s && s !== session) {
    heardUntil = Date.now() + LOADING_MS;
    s.addMessageListener(CAST_NAMESPACE, (_ns, m) => {
      if (session === s) hear(JSON.parse(m) as FromTv);
    });
  }
  session = s ?? undefined;
  setTvConnected(!!session);
  if (session) push(true);
}

/** The list of TVs, and one chosen. False: none was. Must run in a click. */
export async function chooseTv(): Promise<boolean> {
  const id = appId();
  if (!id) return false;
  const c = await context(id);
  // A show begun right after another: the TV that is closing the last one is no TV yet.
  for (const by = Date.now() + CLOSING_MS; closing && c.getCurrentSession() === closing && Date.now() < by; )
    await new Promise((r) => setTimeout(r, 50));
  const now = c.getCurrentSession();
  if (!now || now === closing)
    try {
      await c.requestSession();
    } catch (e) {
      // Closed without a choice: no news.
      if (e !== 'cancel' && (e as { code?: string } | undefined)?.code !== 'cancel')
        toast('The TV could not be reached. Check that it is on and on the same Wi-Fi.', 'error', 10_000);
      return false;
    }
  take(c.getCurrentSession());
  return !!session;
}

export function presentOnTv(ctl: Controller, deckId: string, slideId?: string, repeat = false): boolean {
  if (!presentOn(ctl, { connected: () => !!session, end: endTv }, deckId, slideId, repeat)) return false;
  follow(ctl);
  push(true);
  return true;
}

/** After a reload of Decks: the show goes on in the core, and Google's library finds the TV again. */
export function resumeTv(ctl: Controller): void {
  if (useShow.getState().where !== 'tv') return;
  presentOn(ctl, { connected: () => !!session, end: endTv });
  follow(ctl);
  // Who is signed in, and so whether there is a Cast application, may be known only later.
  const off = useSession.subscribe(() => {
    if (!appId()) return;
    off();
    warmTv();
  });
  if (appId()) {
    off();
    warmTv();
  }
}

let ctl: Controller | undefined;
function follow(c: Controller): void {
  stop?.();
  ctl = c;
  shownKey = '';
  tries = 0;
  const offs = [
    useLive.subscribe((s, was) => {
      if (s.state !== was.state) push();
    }),
    onFontsChanged(() => {
      fonts++;
      push(true);
    }),
  ];
  const watch = setInterval(() => setTvSilent(!!session && Date.now() > heardUntil), 1000);
  stop = () => {
    clearInterval(watch);
    for (const off of offs) off();
    stop = undefined;
  };
}

function endTv(): void {
  stop?.();
  const p = pass?.got;
  pass = undefined;
  sent.clear();
  cannot.clear();
  dropLoops();
  const s = session;
  session = undefined;
  if (s) closing = s;
  // The page on the TV goes with its session, and the pictures with the pass.
  s?.endSession(true);
  void p
    ?.then((x) =>
      api(`/casting/${encodeURIComponent(x.id)}`, { method: 'DELETE', headers: { [HEADER_CAST]: x.key } }),
    )
    .catch(() => undefined);
}

function media(id: string): Media | undefined {
  return (
    useLive.getState().state.resolved?.media[id] ?? useLibrary.getState().data.media.find((m) => m.id === id)
  );
}

const zone = () => useLibrary.getState().data.settings.general.timeZone;
/** The picture under all of a slide. Under a countdown the one without numerals: they would show a time that is not true. */
function groundHash(id: string): string | undefined {
  const m = media(id);
  return (m?.countdown && m.delivery?.hash) || stillHash(m);
}

/** What the TV is to show, as far as this page knows it now. */
const planOf = (state = useLive.getState().state) => castPlan(state, media, hubNow(), zone(), loopOf);

/** The generated backgrounds of the show, those that come next first. */
function backgrounds(): Media[] {
  const { cues, live = 0 } = useLive.getState().state;
  const ids = new Set([...cues.slice(live), ...cues.slice(0, live)].map((c) => c.backgroundMediaId));
  return [...ids].flatMap((id) => (id && media(id)?.generated ? [media(id)!] : []));
}

function push(again = false): void {
  if (!session || !stop || useShow.getState().where !== 'tv') return;
  const plan = planOf();
  if (!plan || (!again && plan.key === shownKey)) return;
  shownKey = plan.key;
  setTvPlainer(plan.plainer);
  // From the time, so that a page that was reloaded is not older than itself.
  n = Math.max(n + 1, Date.now());
  const mine = n;
  void (async () => {
    try {
      const p = await passFor(plan);
      keepLoops(
        p,
        backgrounds(),
        () => push(),
        () => lost('pass'),
      );
      // A new pass has none of the videos yet: this slide is sent without its own.
      if (mine === n && plan.clip?.made && planOf()?.key !== plan.key) return push();
      const shot = await shotOf(p, plan);
      if (mine !== n || !session) return;
      // The clip's place as it is now: the photos took their time.
      const now = planOf();
      if (now?.key === plan.key && now.clip) shot.clip = now.clip;
      if (now?.key === plan.key && now.timer) shot.timer = now.timer;
      counting = shot.timer?.key;
      await say({ t: 'show', n: mine, pass: { id: p.id, secret: p.secret }, shot });
    } catch (e) {
      if (mine !== n) return;
      // The next change tries again.
      shownKey = '';
      if (e instanceof ApiFailure && e.status === 404) return lost('pass');
      trouble();
    }
  })();
}

/** What the TV is told of a plan, with the pictures it needs left at the hub. */
async function shotOf(p: CastPass, plan: CastPlan): Promise<CastShot> {
  const { step } = plan;
  const shot: CastShot = {
    rev: plan.rev,
    fonts,
    slide: plan.slide.id,
    ...(plan.bare ? { bare: true } : {}),
    ...(plan.bg ? { bg: plan.bg } : {}),
    photos: {},
    ...(plan.clip ? { clip: plan.clip } : {}),
    ...(plan.clipOf ? { clipOf: plan.clipOf } : {}),
    ...(plan.timer ? { timer: plan.timer } : {}),
    black: plan.black,
    move: plan.move,
  };
  const photos = plan.bare ? {} : slideImages(plan.slide, media);
  const still = plan.bg && groundHash(plan.bg);
  if (plan.bg && still) photos[plan.bg] = still;
  if (
    // A slide so heavy that it is kept in a file of its own is too heavy for a TV.
    plan.slide.prerender?.file ||
    cannot.get(plan.slide.id) === JSON.stringify(plan.slide) ||
    Object.keys(photos).length > PHOTOS_MAX
  ) {
    const { under, over } = castDrawings(plan, await wholeSlide(plan.slide));
    const [a, b] = await Promise.all([drawing(p, plan.deckId, under), over && drawing(p, plan.deckId, over)]);
    shot.drawn = { under: a, ...(b ? { over: b } : {}) };
  } else {
    const own = await sizesOf(photos);
    const to = photoSizes(plan.bare ? undefined : plan.slide, plan.bg, own);
    await Promise.all(
      Object.entries(to).map(async ([id, size]) => {
        try {
          shot.photos[id] = await photo(p, photos[id]!, size);
        } catch (e) {
          if (!(e instanceof NoPhoto)) throw e;
        }
      }),
    );
  }
  if (counting !== undefined && counting !== plan.timer?.key) {
    const late = new Promise<undefined>((r) => setTimeout(r, GLIMPSE_MS));
    const glimpse = await Promise.race([glimpseOf(plan), late]);
    if (glimpse) shot.glimpse = glimpse;
  }
  // Counted from when it is sent: the two clocks have nothing to do with each other.
  if (step)
    shot.step = { n: step.n, ...(step.at === undefined ? {} : { ago: Math.max(0, hubNow() - step.at) }) };
  return shot;
}

const say = async (m: ToTv): Promise<void> => void (await session?.sendMessage(CAST_NAMESPACE, m));

function trouble(): void {
  if (Date.now() - told < 20_000) return;
  told = Date.now();
  toast('The slide could not be sent to the TV, which stays as it was. Check the network.', 'error', 10_000);
}

function lost(why: 'pass' | 'file'): void {
  if (++tries > TRIES) {
    trouble();
    return;
  }
  // The hub was started again, or let pictures go for newer ones: everything anew.
  if (why === 'pass') pass = undefined;
  sent.clear();
  setTimeout(() => push(true), 300 * tries);
}

function hear(m: FromTv): void {
  const silent = Date.now() > heardUntil;
  heardUntil = Date.now() + SILENT_MS;
  if (m.t === 'ready' || silent) {
    // It is there (again): with what is shown now.
    setTvSilent(false);
    push(true);
    return;
  }
  if (m.t === 'alive') return;
  if (m.t === 'shown') {
    if (m.n !== n) return;
    tries = 0;
    void ahead();
    return;
  }
  if (m.t === 'ended') {
    const plan = planOf();
    if (plan?.ends && plan.clip?.key === m.key) ctl?.core.call('reportEnded', plan.ends);
    return;
  }
  if (m.t === 'cannot') {
    void drawFor(m);
    return;
  }
  if (m.n !== n) return;
  const made = m.why === 'clip' && planOf()?.clip;
  if (made && made.made) {
    // Its still is under it.
    loopFailed(made.hash);
    push();
  } else if (m.why === 'clip')
    toast('This TV cannot play this video. It shows its picture instead.', 'warn', 8000);
  else if (m.why === 'timer')
    toast('This TV cannot draw this countdown. It shows its picture without the time.', 'warn', 8000);
  else if (m.why === 'browser')
    toast('This TV is too old to show slides from ordo. Nothing is shown on it.', 'error', 15_000);
  else lost(m.why);
}

let asks = 0;
/** What one Next would show. The core answers it: the reducer would be a large part of what this page loads first. */
function nextPlan(): Promise<CastPlan | undefined> {
  const core = ctl?.core;
  if (!core) return Promise.resolve(undefined);
  return new Promise((done) => {
    const ask = ++asks;
    const { state } = useLive.getState();
    const answer = (plan?: CastPlan) => {
      clearTimeout(timer);
      off();
      done(plan);
    };
    // A core that restarts just now says nothing: the slide is made when it is shown.
    const timer = setTimeout(answer, 3000);
    const off = core.on('ui', (e) => {
      if (e.k === 'afterNext' && e.ask === ask) answer(planOf({ ...state, ...e.changed }));
    });
    core.call('afterNext', ask);
  });
}

/** The TV cannot draw a slide: it gets pictures of it, from now on and until the slide is changed. */
async function drawFor(m: { slide: string; rev: number }): Promise<void> {
  const is = (x?: CastPlan) => x?.slide.id === m.slide && x.rev === m.rev;
  let now = planOf();
  let of = is(now) ? now : undefined;
  if (!of) {
    const next = await nextPlan();
    // It may have come up meanwhile.
    now = planOf();
    of = is(now) ? now : is(next) ? next : undefined;
  }
  if (!of) return;
  cannot.set(of.slide.id, JSON.stringify(of.slide));
  while (cannot.size > CANNOT_MAX) cannot.delete(cannot.keys().next().value!);
  if (of === now) push(true);
  else void ahead();
}

/** The slide after this one, on the TV before it is asked for. */
async function ahead(): Promise<void> {
  const mine = n;
  const next = await nextPlan();
  if (mine !== n || !next || next.key === shownKey) return;
  try {
    const p = await passFor(next);
    const shot = await shotOf(p, next);
    if (mine === n) await say({ t: 'soon', pass: { id: p.id, secret: p.secret }, shot });
  } catch {
    /* made when it is shown */
  }
}

function passFor({ deckId, rev }: CastPlan): Promise<CastPass> {
  if (pass?.deckId !== deckId) {
    sent.clear();
    const got = api<CastPass>(`/presentations/${encodeURIComponent(deckId)}/cast`, {
      method: 'POST',
      json: { rev },
    });
    const mine = { deckId, got };
    pass = mine;
    got.catch(() => {
      if (pass === mine) pass = undefined;
    });
  }
  return pass!.got;
}

/** The files' own sizes, by media id: known of a photo, looked up for the still of anything else. */
async function sizesOf(files: Record<string, string>): Promise<Record<string, { w: number; h: number }>> {
  const out: Record<string, { w: number; h: number }> = {};
  await Promise.all(
    Object.entries(files).map(async ([id, hash]) => {
      const m = media(id);
      if (m?.kind === 'image' && m.width && m.height) out[id] = { w: m.width, h: m.height };
      else {
        const size = await photoSize(fileUrl(hash)).catch(() => undefined);
        // One that cannot be read is left out, as on every screen.
        if (size) out[id] = size;
      }
    }),
  );
  return out;
}

/** Leaves a picture at the hub, once for what `key` says it shows. */
function leave(
  p: CastPass,
  key: string,
  make: () => Promise<{ blob: Blob; w: number; h: number }>,
): Promise<CastPicture> {
  const of = `${p.id}|${key}`;
  const had = sent.get(of);
  if (had) {
    sent.delete(of);
    sent.set(of, had);
    return had;
  }
  const name = crypto.randomUUID().replace(/-/g, '');
  const got = make().then(async ({ blob, w, h }) => {
    await api(`/casting/${encodeURIComponent(p.id)}/pictures/${name}`, {
      method: 'PUT',
      headers: { 'content-type': blob.type, [HEADER_CAST]: p.key },
      body: blob,
    });
    return [name, w, h] as const;
  });
  sent.set(of, got);
  got.catch(() => {
    if (sent.get(of) === got) sent.delete(of);
  });
  while (sent.size > SENT_MAX) sent.delete(sent.keys().next().value!);
  return got;
}

const photo = (p: CastPass, hash: string, { w, h }: { w: number; h: number }): Promise<CastPicture> =>
  leave(p, `${hash}|${w}x${h}`, async () => ({ blob: await screenPhoto(fileUrl(hash), w, h), w, h }));

/** What this page draws a slide from. */
function jobOf(deckId: string, of: CastDrawing, width: number, height: number) {
  const bg = of.bg ? groundHash(of.bg) : undefined;
  const fontScope = thumbs.scopeOf(deckId);
  const slide: Slide = of.slide;
  return {
    slide,
    isSong: false,
    images: slideImages(slide, media),
    width,
    height,
    ...(bg ? { bg } : {}),
    ...(of.clear ? { clear: { r: 0, g: 0, b: 0, a: 0 } } : {}),
    ...(fontScope ? { fontScope } : {}),
  };
}

/** The colours of a slide, a few dots of them: made with the slide before it, and sent when it is shown. */
function glimpseOf(plan: CastPlan): Promise<string | undefined> {
  const job = jobOf(plan.deckId, castDrawings(plan).under, 320, 180);
  const key = JSON.stringify([thumbs.keyOf(job), job.images]);
  if (glimpsed?.key === key) return glimpsed.got;
  const got = (async () => {
    const blob = await thumbs.draw(job);
    if (!blob) return undefined;
    const { w, h } = CAST_GLIMPSE;
    const small = await createImageBitmap(blob, { resizeWidth: w, resizeHeight: h, resizeQuality: 'high' });
    const c = new OffscreenCanvas(w, h).getContext('2d')!;
    c.fillRect(0, 0, w, h);
    c.drawImage(small, 0, 0);
    small.close();
    const rgb = c.getImageData(0, 0, w, h).data.filter((_, i) => i % 4 !== 3);
    return btoa(String.fromCharCode(...rgb));
  })().catch(() => undefined);
  glimpsed = { key, got };
  return got;
}

/** A slide as this page draws it, for a TV that cannot. */
function drawing(p: CastPass, deckId: string, of: CastDrawing): Promise<CastPicture> {
  const [width, height] = [1920, 1080];
  const job = jobOf(deckId, of, width, height);
  return leave(p, JSON.stringify([thumbs.keyOf(job), job.images]), async () => {
    const blob = await thumbs.draw(job);
    if (!blob) throw new Error('A slide could not be drawn.');
    return { blob, w: width, h: height };
  });
}
