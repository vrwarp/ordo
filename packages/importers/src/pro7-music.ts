import type { ImportLogEntry } from './pro7-context.ts';
import type { Msg } from './proto.ts';

/** A music playlist as a macro or a slide names it. */
export type Pro7MusicRef = { uuid: string; name: string };
/** A slide that starts a music playlist or stops the music by itself, without a macro. */
export type Pro7MusicUse = { presentationId: string; slideId: string; plays?: Pro7MusicRef; clears?: true };

/** An audio playlist of ProPresenter: the songs in their order, with the file of those the import brought. */
export type Pro7Music = {
  uuid: string;
  name: string;
  /** `file`: the file's name as ProPresenter has it. `key`: its media (`Pro7ImportResult.media`), when it is here. */
  songs: { uuid: string; file: string; key?: string }[];
};

/** ProPresenter keeps its audio bin in the file `Audio` of its Playlists folder, without an extension. */
export const isPro7AudioFile = (path: string): boolean => /(?:^|\/)audio$/i.test(path);

const DEPTH_MAX = 32;
const textOf = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const uuidOf = (v: unknown): string => textOf((v as Msg | undefined)?.string, 100).toLowerCase();

/** The audio playlist an action starts. */
export function musicOf(action: Msg): Pro7MusicRef | undefined {
  const p = action.playlistItem as Msg | undefined;
  const uuid = uuidOf(p?.playlistUuid);
  const name = textOf(p?.playlistName, 200);
  return uuid || name ? { uuid, name } : undefined;
}

/** Whether a clear action stops the music: it clears the audio, or everything (no layer written). */
export function clearsMusic(action: Msg): boolean {
  const layer = (action.clear as Msg | undefined)?.targetLayer ?? 'CLEAR_TARGET_LAYER_ALL';
  return layer === 'CLEAR_TARGET_LAYER_ALL' || layer === 'CLEAR_TARGET_LAYER_AUDIO';
}

/** The playlists of ProPresenter's audio bin. One in a folder has the folder in its name, as ordo has no folders here. */
export function readPro7Music(
  root: Msg,
  of: {
    /** The candidates of a file's path. */
    paths: (url: unknown) => string[];
    /** Its media, when the import has the file. */
    resolve: (paths: string[]) => string | undefined;
    item: string;
    log: ImportLogEntry[];
  },
): Pro7Music[] {
  const out: Pro7Music[] = [];
  const walk = (node: Msg, trail: string[], depth: number) => {
    if (depth > DEPTH_MAX) return;
    const name = textOf(node.name, 200);
    const children = [
      ...(((node.playlists as Msg | undefined)?.playlists ?? []) as Msg[]),
      ...((node.children ?? []) as Msg[]),
    ];
    const inside = depth === 0 || !name ? trail : [...trail, name];
    for (const c of children) walk(c, inside, depth + 1);
    const items = (node.items as Msg | undefined)?.items as Msg[] | undefined;
    // A folder, or a playlist with nothing in it yet.
    if (!items?.length) return;
    const songs: Pro7Music['songs'] = [];
    let silent = 0;
    for (const it of items) {
      const paths = ((it.cue?.actions ?? []) as Msg[])
        .map((a) => of.paths(((a.media as Msg | undefined)?.element as Msg | undefined)?.url))
        .find((p) => p.length > 0);
      const file = textOf(paths?.[0]?.split('/').pop(), 200) || textOf(it.name, 200);
      if (!file) {
        silent++;
        continue;
      }
      const key = paths && of.resolve(paths);
      songs.push({ uuid: uuidOf(it.uuid), file, ...(key ? { key } : {}) });
    }
    const title = [...trail, name || 'Music'].join(' / ').slice(0, 200);
    if (silent)
      of.log.push({
        level: 'warn',
        item: of.item,
        message: `music playlist "${title}": ${silent} song(s) without a file or a name not imported`,
      });
    if (songs.length) out.push({ uuid: uuidOf(node.uuid), name: title, songs });
  };
  walk(root, [], 0);
  return out;
}
