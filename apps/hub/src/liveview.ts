import {
  deckIdsOf,
  type GoLiveInputs,
  type Media,
  type Plan,
  type ResolvedPlan,
  withoutDecks,
  withCarried,
} from '@ordo/domain';
import type { Library } from './library.ts';
import type { LiveContext } from './librarylink.ts';

/**
 * The live service as the library side sees it: edit locks and the mode (from IPC in the library process). A file of
 * its own so that the modules the library imports (the picture store) need not import the routes, which pull the
 * whole web framework into every program that reads them.
 */
export type LiveView = {
  locks(): {
    planId?: string;
    /** Every live plan, where there may be several (ipc.ts `mergeLocks`); else `planId` is the one. */
    plans?: Set<string>;
    presentations: Set<string>;
    media: Set<string>;
    fonts: Set<string>;
  };
  mode(): 'idle' | 'live';
  /** Whether the service's state has been told yet: false in a library process until the supervisor's first word. */
  known(): boolean;
  /**
   * Is this a file the running service draws? Booth may have it whatever became of its deck since (design/34 §6). Only the
   * one-process hub answers it: in two processes the live process serves these files before the library is asked.
   */
  serves?(hash: string): boolean;
};

export type FileEntry = { path: string; mime: string };

/**
 * Content-store files the live process serves itself: the live plan's media, geometry files
 * (`ResolvedPlan.geoms`) and fonts, fonts, logo.
 */
export function liveFiles(
  resolved: ResolvedPlan | undefined,
  ctx: LiveContext | undefined,
): Map<string, FileEntry> {
  const out = new Map<string, FileEntry>();
  const add = (f: { hash: string; path: string; mime: string } | undefined) => {
    if (f?.hash && f.path) out.set(f.hash, { path: f.path, mime: f.mime });
  };
  const addMedia = (m: Media | undefined) => {
    if (!m) return;
    add(m.original);
    add(m.delivery);
    add(m.poster);
  };
  for (const m of Object.values(resolved?.media ?? {})) addMedia(m);
  for (const f of resolved?.geoms ?? []) add(f);
  for (const f of resolved?.fonts ?? []) add(f.file);
  for (const f of ctx?.fonts ?? []) add(f.file);
  addMedia(ctx?.logo);
  return out;
}

/** What Go live reads of a plan: the plan without the decks this service goes without, and which rows those were. */
export type ServicePlan = { plan: Plan; leftOut: NonNullable<GoLiveInputs['leftOut']> };
export type WhyLeftOut = NonNullable<GoLiveInputs['leftOut']>[number]['why'];

/**
 * The plan as a service takes it (design/34 §4.4), the one place that decides it, for both process modes. On a hub
 * that checks access a deck that is not shared with Booth is left out, and one that is gone too, since whoever deletes a
 * deck of theirs may not even know Booth: neither stops Go live. Everything after this (the picture keys filled, media,
 * fonts, files, the bundle saved for a library that is down) follows from the plan it answers. Without accounts the
 * plan is as stored, and a deck that is gone refuses the service, as ever.
 */
export function servicePlan(
  lib: Pick<Library, 'plans' | 'presentations' | 'access' | 'getSetting'>,
  planId: string,
): ServicePlan | undefined {
  const stored = lib.plans.get(planId);
  return stored && boothRows(lib, carried(stored, lib));
}

/** `plan` as a service runs from it (`withCarried`), with the settings of now. */
export const carried = <T>(plan: T, lib: Pick<Library, 'getSetting'>): T =>
  withCarried(plan, {
    music: lib.getSetting('music'),
    serviceParts: lib.getSetting('serviceParts'),
  });

/** The rows of a plan that Booth may show. */
export function boothRows(lib: Pick<Library, 'presentations' | 'access'>, plan: Plan): ServicePlan {
  return withoutDecks(plan, (id) => whyLeftOut(lib.access, (deck) => lib.presentations.has(deck), id));
}

/** Why a service goes without a deck: undefined, it may have it. */
export function whyLeftOut(
  access: Pick<Library['access'], 'inBooth'>,
  stored: (deck: string) => boolean,
  deck: string,
): WhyLeftOut | undefined {
  if (access.inBooth(deck)) return undefined;
  return stored(deck) ? 'not_shared' : 'gone';
}

export { withoutDecks };

/** The presentations a stored (unvalidated) plan names, once each, in order. */
export function planPresentationIds(plan: unknown): string[] {
  return deckIdsOf(plan as { items?: unknown } | undefined);
}

/** Every string value under a key ending in `mediaId` (any case), anywhere in a value. Never throws. */
export function mediaIdsIn(value: unknown, out = new Set<string>(), depth = 0): Set<string> {
  if (depth > 64 || value === null || typeof value !== 'object') return out;
  if (Array.isArray(value)) {
    for (const v of value) mediaIdsIn(v, out, depth + 1);
    return out;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' && v && /mediaid$/i.test(k)) out.add(v);
    else if (typeof v === 'object') mediaIdsIn(v, out, depth + 1);
  }
  return out;
}
