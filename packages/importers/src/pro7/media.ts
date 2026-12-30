import { basename, dirname } from './paths.ts';

/*
 * The media files an import refers to.
 */

/** Path suffixes tried when locating a media file (the longest real library paths are far shorter). */
const MEDIA_SUFFIX_SEGMENTS = 12;

/** Prefix of placeholder media ids inside imported entities; see `remapMediaIds`. */
export const PRO7_MEDIA_PREFIX = 'pro7media:';

/** Locates media files in the import file map: exact relative path, then path suffix, then basename. */
export class MediaResolver {
  private byLower = new Map<string, string>();
  private byBase = new Map<string, string[]>();
  readonly found = new Map<string, string>();
  constructor(files: Map<string, Uint8Array>) {
    for (const path of files.keys()) {
      this.byLower.set(path.toLowerCase(), path);
      const b = basename(path).toLowerCase();
      const list = this.byBase.get(b) ?? [];
      list.push(path);
      this.byBase.set(b, list);
    }
  }
  /**
   * Returns a placeholder id for the media, or undefined if the file is not in the import. `paths` are the
   * candidates from `pro7UrlPaths`, tried in order: exact entry, then the longest path suffix, then (for
   * every candidate) the bare file name. A file name that several entries share is taken only when one of
   * them sits next to the referencing document (`near`); otherwise it is left unresolved rather than
   * guessed, since every song folder of a library tends to have its own `background.jpg`.
   */
  resolve(paths: string | string[] | undefined, log: (m: string) => void, near?: string): string | undefined {
    const cands = (Array.isArray(paths) ? paths : paths ? [paths] : [])
      .map((p) => p.replace(/^\/+/, ''))
      .filter(Boolean);
    if (cands.length === 0) return undefined;
    for (const norm of cands) {
      const key = PRO7_MEDIA_PREFIX + norm;
      if (this.found.has(key)) return key;
    }
    let hit: string | undefined;
    let chosen = cands[0]!;
    for (const norm of cands) {
      const lower = norm.toLowerCase();
      hit = this.byLower.get(lower);
      if (!hit) {
        // Longest relative suffix that matches an entry ("Media/Assets/x.mp4" inside "Library/Media/Assets/x.mp4").
        const segs = lower.split('/');
        for (let i = Math.max(1, segs.length - MEDIA_SUFFIX_SEGMENTS); i < segs.length - 1 && !hit; i++) {
          const suffix = segs.slice(i).join('/');
          for (const [k, v] of this.byLower) {
            if (k === suffix || k.endsWith('/' + suffix)) {
              hit = v;
              break;
            }
          }
        }
      }
      if (hit) {
        chosen = norm;
        break;
      }
    }
    if (!hit) {
      const nearDir = near ? dirname(near).toLowerCase() : undefined;
      for (const norm of cands) {
        const list = this.byBase.get(basename(norm.toLowerCase()));
        if (!list || list.length === 0) continue;
        chosen = norm;
        if (list.length === 1) hit = list[0];
        else {
          const sameDir =
            nearDir !== undefined ? list.filter((c) => dirname(c).toLowerCase() === nearDir) : [];
          if (sameDir.length === 1) hit = sameDir[0];
          else {
            log(
              `media "${basename(norm)}" matches ${list.length} files by name and none next to the document; not linked`,
            );
            return undefined;
          }
        }
        break;
      }
    }
    if (!hit) {
      log(`media file not found in import: ${cands[0]}`);
      return undefined;
    }
    const key = PRO7_MEDIA_PREFIX + chosen;
    this.found.set(key, hit);
    return key;
  }
}
