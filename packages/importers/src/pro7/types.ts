import type { Playlist, Presentation } from '@ordo/domain';
import type { ImportLogEntry } from '../pro7-context.ts';
import type { Pro7FontUse } from '../font-usage.ts';
import type { Pro7Config, Pro7MacroUse, Pro7MidiUse, Pro7TimerUse } from '../pro7-config.ts';
import type { Pro7Music, Pro7MusicUse } from '../pro7-music.ts';

/*
 * What a ProPresenter import is asked for and gives back.
 */

export type Pro7PlaylistFolder = { id: string; name: string; parentId?: string };

export type Pro7ImportResult = {
  presentations: Presentation[];
  playlists: Playlist[];
  /** The folders these playlists are in (`Playlist.folderId`), an outer one before what is in it. */
  playlistFolders: Pro7PlaylistFolder[];
  /** Media files referenced by the imported entities, keyed by the placeholder id used inside them. */
  media: { key: string; path: string; background?: boolean }[];
  log: ImportLogEntry[];
  protoVersion: string;
  /**
   * Every `.pro` document seen so far (`opts.refs` plus this call's): what a later batch needs to skip a
   * copy of a document already imported and what the playlist pass needs to resolve its items.
   */
  refs: Pro7PresRef[];
  /**
   * The font families the text of this call's documents uses, most used first, at most 200. The importer does
   * not know which of them the library has. Batches are summed with `mergePro7Fonts`.
   */
  fonts: Pro7FontUse[];
  /** The slides of this call's documents that fire a macro. */
  macroUses: Pro7MacroUse[];
  /** Those that start or stop music without one. */
  musicUses: Pro7MusicUse[];
  /** Those that start a timer without one. */
  timerUses: Pro7TimerUse[];
  /** Those that send MIDI without one. */
  midiUses: Pro7MidiUse[];
  /** The playlists of the audio bin, when the import has it. */
  music?: Pro7Music[];
  /** The Configuration files of the import, when it has any. */
  config?: Pro7Config;
};

/**
 * A decoded document as later batches and the playlist pass see it: structured-cloneable (a worker
 * message), without the presentation itself.
 */
export type Pro7PresRef = {
  /** File path inside the import (playlists reference documents by path or name). */
  path: string;
  /** The ordo presentation id. */
  id: string;
  title: string;
  pro7Uuid?: string;
  /** Document name and cue count as stored, for telling a copy from a second reference to one document. */
  name: string;
  cueCount: number;
  /** ProPresenter arrangement name (lower case) to ordo arrangement id. */
  arrangementNames: Map<string, string>;
  /** ProPresenter arrangement UUID to ordo arrangement id. */
  arrangementIds: Map<string, string>;
  /** Each of its slides has a background or clears it, so none ever shows the one that was running. */
  coversRunning?: true;
};

/**
 * A large library is decoded in batches of `.pro` documents, each a separate call (the hub runs each on a
 * worker with a bounded heap): `phase: 'documents'` decodes the `.pro` files in `files` against the
 * documents of earlier batches (`refs`), `phase: 'playlists'` reads only the playlist documents against
 * every document decoded before. The media placeholders of all batches are keyed by path, so their union
 * is the library's media list. Without options one call does everything.
 */
export type Pro7ImportOptions = {
  refs?: Pro7PresRef[];
  phase?: 'all' | 'documents' | 'playlists';
  exportCompat?: boolean;
  /** 0.16.0 SO-3: keep slide labels, hot keys and group colours. Absent: `PRO7_KEEP_ON`. */
  keep?: boolean;
  /** 0.16.0 SO-1/SO-3: a playlist header becomes a header item (with `keep`). Absent: `PLAYLIST_HEADERS_ON`. */
  headers?: boolean;
};
