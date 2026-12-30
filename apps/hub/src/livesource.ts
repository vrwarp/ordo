import {
  type GoLiveInputs as DomainGoLiveInputs,
  type Output,
  type SurfaceSettings,
  type Playlist,
  withMusic,
} from '@ordo/domain';
import type { Library } from './library.ts';
import type { FixJob, SavedFixes } from './liveaside.ts';
import {
  type WhyLeftOut,
  playlistPresentationIds,
  servicePlaylist,
  boothRows,
  type ServicePlaylist,
} from './liveview.ts';

export class LiveRejection extends Error {}

/** What the live service needs from the library for one goLive (see @ordo/domain goLive.ts). */
export type GoLiveInputs = DomainGoLiveInputs;

/** Settings the live service reads outside goLive (audio master, message presets). */
export type LiveSettings = { outputs: Output[]; surfaces: Pick<SurfaceSettings, 'messagePresets'> };

/**
 * Where the live service reads library data. In one process it is the Library itself; in the live process
 * it is a cached copy fetched from the library process (librarylink.ts), so a library outage blocks
 * nothing that was fetched before it.
 */
export interface LiveSource {
  /**
   * A remote source (the live process): the playlist's goLive bundle as the JSON bytes the library sent,
   * fetched beside the running service (design/29 §2.3 M8), or a cached copy with the reason the goLive
   * carries. Undefined: the playlist does not exist. Throws LiveRejection when there is nothing to go live
   * from. With it, a goLive is checked in golive-worker.ts and enters the queue only once prepared.
   */
  bundle?(playlistId: string, opts: BundleOptions): Promise<RawBundle | undefined>;
  /** A goLive of this playlist was applied: the source may persist its copy now. */
  applied?(playlistId: string): void;
  /** When the source's saved copy of a playlist was taken (W41's "Go live from the copy saved ..."). */
  savedAt?(playlistId: string): number | undefined;
  /**
   * Which of these decks a service must go without as things are now, and why (design/34 §4.4): asked at the moment of
   * Go live, whenever and from whichever copy the goLive was prepared. Never throws; none when it cannot be told.
   */
  leftSince?(decks: readonly string[], playlistId: string): ReadonlyMap<string, WhyLeftOut>;
  /** A remote source: the bundle of a few rows, for a running service that takes them (design/42 step 7). */
  part?(playlist: Playlist): Promise<RawBundle>;
  /** The in-process source: the same as inputs. */
  partInputs?(playlist: Playlist): GoLiveInputs;
  /** The in-process source: the inputs, resolved on the loop (`resolve`). */
  goLiveInputs(playlistId: string): GoLiveInputs | undefined;
  /**
   * The in-process source: bring the playlist's presentations' picture key rows up to date before a goLive resolves
   * (`PrerenderKeys.fillNow`); a presentation still dirty after it lists no picture rows.
   */
  ready?(playlistId: string): Promise<void> | undefined;
  settings(): LiveSettings;
  /** Puts changes into the library while the service runs on; the versions it made. Rejects when it cannot. */
  saveFixes?(job: FixJob): Promise<SavedFixes>;
}

/**
 * A goLive bundle's JSON bytes (without `takenAt`), when the copy was taken, and why it is a cached copy. `dataDir`: the
 * hub's data folder, given with a cached copy (`PrepareInput.dataDir`).
 */
export type RawBundle = { bytes: Uint8Array; takenAt: number; cachedCopy?: string; dataDir?: string };

export type BundleOptions = {
  /** Bytes received so far, and the announced total. */
  onProgress?: (received: number, total: number | undefined) => void;
  /** Go live from the saved copy without asking the library (the operator chose it, W41). */
  saved?: boolean;
  /** Abandons the fetch (the operator chose the saved copy meanwhile). */
  signal?: AbortSignal;
};

/** What the in-process source asks of the picture keys job (`PrerenderKeys`). */
export type KeysState = {
  dirty(id: string): boolean;
  fillNow(ids: readonly string[]): Promise<string[]>;
};

/** The in-process source: reads straight from the Library. */
export function librarySource(lib: Library, keys?: () => KeysState | undefined): LiveSource {
  const dirty = (id: string) => keys?.()?.dirty(id) ?? false;
  return {
    // undefined (no wait at all, the goLive applies in order on this turn) when nothing of the playlist is dirty
    ready(playlistId) {
      const k = keys?.();
      const ids = k ? playlistPresentationIds(servicePlaylist(lib, playlistId)?.playlist) : [];
      if (!k || !ids.some((id) => k.dirty(id))) return undefined;
      return k.fillNow(ids).then(() => undefined);
    },
    partInputs: (playlist) => inputsOf(boothRows(lib, withMusic(playlist, lib.getSetting('music')))),
    goLiveInputs(playlistId) {
      const service = servicePlaylist(lib, playlistId);
      return service && inputsOf(service);
    },
    settings: () => ({ outputs: lib.getSetting('outputs'), surfaces: lib.getSetting('surfaces') }),
  };
  function inputsOf(service: ServicePlaylist): GoLiveInputs {
    const s = lib.getSettings();
    return {
      playlist: service.playlist,
      ...(service.leftOut.length ? { leftOut: service.leftOut } : {}),
      presentation: (id) => lib.presentations.get(id),
      media: (id) => lib.media.get(id),
      file: (hash) => lib.files.getFile(hash),
      // Pre-rendered slides, from the library's DB-only indexes, as the bundle route sends them to the live process.
      slideHead: (ref) => {
        const h = lib.slideFiles.head(ref);
        return h ? { pages: h.pages } : undefined;
      },
      // a presentation whose key rows may be stale lists none: an old picture never serves as its own (W33)
      prerenders: (id) => (dirty(id) ? [] : lib.prerenderIndex.goLive(id, (h) => lib.files.getFile(h)).rows),
      prerenderKeys: (id) => (dirty(id) ? [] : lib.prerenderIndex.keySet(id)),
      fonts: () => lib.fonts.listFonts(),
      looks: s.looks,
      general: s.general,
      themes: lib.themes.list(),
      midiPresets: s.surfaces.midiPresets,
    };
  }
}
