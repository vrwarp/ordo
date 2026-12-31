import { decodeAs, type Msg, PRO7_PROTO_VERSION } from '../proto.ts';
import { basename, dirname, MEDIA_EXT, pro7UrlPaths } from './paths.ts';
import { isPro7AudioFile, type Pro7Music, type Pro7MusicUse, readPro7Music } from '../pro7-music.ts';
import type { Pro7ImportOptions, Pro7ImportResult, Pro7PlaylistFolder } from './types.ts';
import type { ImportLogEntry } from '../pro7-context.ts';
import { MediaResolver } from './media.ts';
import type { Playlist, Presentation } from '@ordo/domain';
import { collectPlaylists, type PresRef } from './playlists.ts';
import { FontUsage } from '../font-usage.ts';
import { type Pro7MacroUse, type Pro7MidiUse, type Pro7TimerUse, readPro7Config } from '../pro7-config.ts';
import { pro7PresentationId, uuidOf } from './ids.ts';
import { mapPresentation } from './presentation.ts';
import { PLAYLIST_HEADERS_ON, PRO7_KEEP_ON } from '@ordo/domain/serviceOrder.ts';

const coversRunning = (p: Presentation): boolean =>
  !!p.backgroundMediaId ||
  p.sections.every((s) => s.slides.every((x) => !!x.backgroundMediaId || !!x.clearBackground));

function looksLikePresentation(doc: Msg): boolean {
  return Array.isArray(doc.cues) || Array.isArray(doc.cueGroups) || typeof doc.name === 'string';
}

/** Is this file (by path) a playlist document candidate, as `importPro7` decides it? */
export function isPlaylistCandidate(path: string): boolean {
  const lower = path.toLowerCase();
  const base = basename(lower);
  if (lower.endsWith('.pro') || MEDIA_EXT.test(lower)) return false;
  if (base === 'data' || lower.endsWith('.proplaylist')) return true;
  if (isPro7AudioFile(lower)) return true;
  // Library playlist documents live in ProPresenter/Playlists/<name> without an extension.
  return /(^|\/)playlists\/[^/]+$/.test(lower) && !base.includes('.');
}

/**
 * Import a ProPresenter 7 library or export from its files: `.pro` documents, playlist documents (library
 * `Playlists/*` files or the `data` file inside a `.proPlaylist` bundle) and the media they reference.
 * With `opts` one batch of a larger import (see `Pro7ImportOptions`).
 */
export function importPro7(files: Map<string, Uint8Array>, opts: Pro7ImportOptions = {}): Pro7ImportResult {
  const phase = opts.phase ?? 'all';
  const log: ImportLogEntry[] = [{ level: 'info', message: `ProPresenter 7 proto ${PRO7_PROTO_VERSION}` }];
  const media = new MediaResolver(files);
  const presentations: Presentation[] = [];
  const refs: PresRef[] = [...(opts.refs ?? [])];
  const fonts = new FontUsage();
  const macroUses: Pro7MacroUse[] = [];
  const musicUses: Pro7MusicUse[] = [];
  const timerUses: Pro7TimerUse[] = [];
  const midiUses: Pro7MidiUse[] = [];
  const music: Pro7Music[] = [];
  const paths = [...files.keys()].sort();

  for (const path of paths) {
    if (phase === 'playlists' || !/\.pro$/i.test(path)) continue;
    const item = basename(path);
    try {
      const doc = decodeAs('rv.data.Presentation', files.get(path)!);
      if (!looksLikePresentation(doc)) {
        log.push({ level: 'error', item, message: 'not a ProPresenter 7 presentation' });
        continue;
      }
      // The same document can appear twice (library folder and a .proPlaylist bundle): import it once.
      // A copied document keeps its UUID in ProPresenter, so the name and cue count must match too.
      const docUuid = uuidOf(doc.uuid as Msg | undefined);
      const sameUuid = docUuid ? refs.filter((r) => r.pro7Uuid === docUuid) : [];
      const cueCount = Array.isArray(doc.cues) ? doc.cues.length : 0;
      const name = typeof doc.name === 'string' ? doc.name.trim() : '';
      const dup = sameUuid.find((r) => r.name === name && r.cueCount === cueCount);
      if (dup) {
        log.push({ level: 'info', item, message: `same document as ${basename(dup.path)}; imported once` });
        refs.push({ ...dup, path });
        continue;
      }
      if (sameUuid.length > 0) {
        const other = sameUuid.find((r) => r.name === name) ?? sameUuid[0]!;
        log.push({
          level: 'warn',
          item,
          message:
            `same ProPresenter UUID as ${basename(other.path)} but a different ` +
            `${other.name !== name ? 'name' : 'slide count'}; imported both`,
        });
      }
      // A stable ordo id from the ProPresenter UUID, so importing the library again updates the earlier
      // copy instead of adding a second one; a copy with the same UUID but other content gets a suffix.
      let id: string | undefined;
      if (docUuid) {
        id = pro7PresentationId(docUuid);
        for (let n = 2; refs.some((r) => r.id === id) || presentations.some((p) => p.id === id); n++)
          id = `${pro7PresentationId(docUuid)}-${n}`;
      }
      const result = mapPresentation(doc, {
        item,
        log,
        media,
        fileName: path,
        id,
        exportCompat: opts.exportCompat,
        keep: opts.keep,
      });
      presentations.push(result.presentation);
      fonts.merge(result.fonts);
      macroUses.push(...result.macroUses);
      musicUses.push(...result.musicUses);
      timerUses.push(...result.timerUses);
      midiUses.push(...result.midiUses);
      refs.push({
        path,
        id: result.presentation.id,
        title: result.presentation.title,
        pro7Uuid: result.pro7Uuid,
        name: result.name,
        cueCount: result.cueCount,
        arrangementIds: result.arrangementIds,
        arrangementNames: result.arrangementNames,
        ...(coversRunning(result.presentation) ? { coversRunning: true as const } : {}),
      });
    } catch (e) {
      log.push({ level: 'error', item, message: `could not decode: ${(e as Error).message}` });
    }
  }

  const playlists: Playlist[] = [];
  const playlistIds = new Map<string, number>();
  const folders = new Map<string, Pro7PlaylistFolder>();
  for (const path of paths) {
    if (phase === 'documents' || !isPlaylistCandidate(path)) continue;
    const item = basename(path) === 'data' ? basename(path.replace(/\/data$/, '')) : basename(path);
    let doc: Msg;
    try {
      doc = decodeAs('rv.data.PlaylistDocument', files.get(path)!);
    } catch (e) {
      log.push({ level: 'warn', item, message: `not a playlist document: ${(e as Error).message}` });
      continue;
    }
    if (!doc.rootNode) {
      log.push({ level: 'warn', item, message: 'not a playlist document' });
      continue;
    }
    if (doc.type === 'TYPE_AUDIO' || isPro7AudioFile(path)) {
      music.push(
        ...readPro7Music(doc.rootNode as Msg, {
          paths: (url) => pro7UrlPaths(url as Msg | undefined),
          // The hub names the songs that are missing, all of them in one line.
          resolve: (paths) => media.resolve(paths, () => {}, path),
          item,
          log,
        }),
      );
      continue;
    }
    if (doc.type === 'TYPE_MEDIA') {
      log.push({ level: 'info', item, message: 'skipped media bin document' });
      continue;
    }
    const before = playlists.length;
    const named = new Set<string>();
    try {
      collectPlaylists(doc.rootNode as Msg, [], {
        item,
        named,
        path,
        log,
        media,
        refs,
        out: playlists,
        folders,
        ids: playlistIds,
        headers: (opts.keep ?? PRO7_KEEP_ON) && (opts.headers ?? PLAYLIST_HEADERS_ON),
      });
    } catch (e) {
      log.push({ level: 'error', item, message: `playlist could not be read: ${(e as Error).message}` });
    }
    logUnplaced(path, item, refs, named, log);
    log.push({ level: 'info', item, message: `imported ${playlists.length - before} playlist(s)` });
  }

  const config = phase !== 'documents' ? readPro7Config(files, log) : undefined;

  const usedMedia = new Map<string, string>(media.found);
  // Media a slide or presentation uses as its background is marked so the hub files it as a background.
  const backgrounds = new Set<string>();
  for (const p of presentations) {
    if (p.backgroundMediaId) backgrounds.add(p.backgroundMediaId);
    for (const sec of p.sections)
      for (const sl of sec.slides) if (sl.backgroundMediaId) backgrounds.add(sl.backgroundMediaId);
  }
  return {
    presentations,
    playlists,
    playlistFolders: [...folders.values()],
    media: [...usedMedia].map(([key, path]) => ({ key, path, background: backgrounds.has(key) })),
    log,
    protoVersion: PRO7_PROTO_VERSION,
    refs,
    fonts: fonts.list(),
    macroUses,
    musicUses,
    timerUses,
    midiUses,
    ...(music.length ? { music } : {}),
    ...(config ? { config } : {}),
  };
}

/**
 * The presentations an exported playlist brought that none of its playlists names. ProPresenter exports exactly
 * what the playlist uses, so each one is an item this importer did not understand, whatever the reason.
 */
function logUnplaced(path: string, item: string, refs: PresRef[], named: Set<string>, log: ImportLogEntry[]) {
  if (basename(path) !== 'data') return;
  const dir = dirname(path);
  const titles = refs.filter((r) => dirname(r.path) === dir && !named.has(r.id)).map((r) => `"${r.title}"`);
  if (!titles.length) return;
  const more = titles.length > 20 ? ` and ${titles.length - 20} more` : '';
  log.push({
    level: 'warn',
    item,
    message: `imported, but missing from the playlist: ${titles.slice(0, 20).join(', ')}${more}`,
  });
}
