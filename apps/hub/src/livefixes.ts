import { adjustedPlaylist, fixedTexts, playedSongs, type Playlist, type Presentation } from '@ordo/domain';
import { staleStandIns } from '@ordo/domain/slidefile.ts';
import { atLeast } from './access.ts';
import type { Change } from './library.ts';
import { type AsideJob, type FixJob, isRecord, type SavedFixes } from './liveaside.ts';
import type { LeftOutFix } from './services.ts';
import { mediaMotion, movingOn } from './pptx/shared.ts';
import type { LeftOutTexts } from '@ordo/protocol';
import { replanOnSave } from './prerenderplan.ts';
import type { LibraryApiCtx } from './routeKit.ts';

const TRIES = 5;

/**
 * What was changed in a service goes into the library (ADR 0015, design/39 §6): against the version it went live with, so
 * what somebody else changed since stays. Asked again with the same job it does nothing more. A deck that is gone, that
 * whoever ended the service may only view, or whose version is no longer kept, is left as it is and logged.
 */
export async function saveLiveFixes(ctx: LibraryApiCtx, job: FixJob): Promise<SavedFixes> {
  const left: LeftOutFix[] = [];
  const told: LeftOutTexts[] = [];
  const done: SavedFixes = {};
  const { lib, log } = ctx;
  const { fixes, savedBy } = job;
  const viewer = lib.access.on ? job.viewer : ({ kind: 'all' } as const);
  const version = <T extends { rev: number }>(now: T, rev: number, old: () => T): T | undefined => {
    if (now.rev === rev) return now;
    try {
      return old();
    } catch {
      return undefined;
    }
  };

  for (const [at, deck] of fixes.decks.entries()) {
    for (let n = 0; n < TRIES; n++) {
      const now = lib.presentations.get(deck.id);
      delete left[at];
      delete told[at];
      if (!now) {
        told[at] = { deckId: deck.id, title: '', why: 'gone', texts: [] };
        break;
      }
      const base = version<Presentation>(now, deck.rev, () => lib.revision(deck.id, deck.rev));
      const { sections, kept, clashes } = base
        ? fixedTexts(now, deck.texts, base)
        : { sections: undefined, kept: [], clashes: [] };
      const leave = (texts: string[]) => {
        left[at] = {
          deckId: deck.id,
          title: now.title.slice(0, 500),
          texts: texts.slice(0, 200).map((t) => t.slice(0, 2000)),
        };
      };
      if (!base || kept.length) {
        leave(kept);
        told[at] = { deckId: deck.id, title: now.title, why: 'changed', rev: now.rev, texts: clashes };
        log.warn(
          { deck: deck.id, boxes: kept.length, version: deck.rev },
          'live text fixes left out: changed since',
        );
      }
      if (!sections) break;
      if (!atLeast(lib.access.level(viewer, 'presentation', deck.id), 'edit')) {
        log.warn({ deck: deck.id }, 'live text fixes left out: the deck may only be viewed');
        leave(deck.texts.map((t) => t.text));
        told[at] = { deckId: deck.id, title: now.title, why: 'view', texts: [] };
        break;
      }
      // A slide kept as a file is drawn from the file: its words here are only a copy (routes-decks.ts, refuseStaleStandIns).
      const next = { ...now, sections };
      const stale = new Set(staleStandIns(now, next).map((s) => s.slideId));
      if (stale.size) {
        const was = new Map(now.sections.flatMap((s) => s.slides).map((s) => [s.id, s]));
        next.sections = sections.map((s) => ({
          ...s,
          slides: s.slides.map((sl) => (stale.has(sl.id) ? was.get(sl.id)! : sl)),
        }));
      }
      const planned = replanOnSave(next, { moving: movingOn(ctx.cfg), isMotion: mediaMotion(lib) });
      const keys = await ctx.prerenderKeys.keysFor(planned);
      // Somebody saved while the keys were made: once more, on top of theirs.
      if (lib.presentations.rev(deck.id) !== now.rev) continue;
      const saved = lib.savePresentation(planned, { expectedRev: now.rev, by: savedBy, keys });
      lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
      done.decks = { ...done.decks, [saved.id]: saved.rev };
      ctx.imports.pptx.followUp(saved);
      break;
    }
  }

  const { playlist } = fixes;
  const leftOut = left.filter(Boolean);
  if (job.service) lib.services.leftOut(job.service, leftOut);
  const said = told.filter(Boolean);
  if (said.length) done.left = said;
  const now = playlist && lib.playlists.get(playlist.id);
  if (!now) return done;
  const base = version<Playlist>(now, playlist.rev, () =>
    lib.playlistHistory.revision(playlist.id, playlist.rev),
  );
  const next = base && adjustedPlaylist(now, playlist.items, base, playlist.was);
  if (!base)
    log.warn({ playlist: playlist.id }, 'live changes of the playlist left out: its version is gone');
  if (!next) return done;
  const saved = lib.playlists.update(now.id, next, now.rev, savedBy);
  lib.emit([{ kind: 'playlist', id: saved.id, rev: saved.rev, entity: saved } satisfies Change]);
  return { ...done, playlist: saved.rev };
}

/** What the live process has to tell of a service (liveaside.ts), as the library keeps it. */
export async function saveAside(ctx: LibraryApiCtx, job: AsideJob): Promise<SavedFixes> {
  if (!isRecord(job)) return saveLiveFixes(ctx, job);
  if (job.t === 'start') ctx.lib.services.start(job);
  else if (job.t === 'more') ctx.lib.services.more(job);
  else {
    ctx.lib.services.end(job);
    if (job.band) {
      const played = playedSongs(job.band.played, (id) => ctx.lib.presentations.get(id));
      ctx.lib.band.record(job.id, job.at, { ...job.band, played });
    }
  }
  return {};
}
