import type { Msg } from '../proto.ts';

/*
 * The paths and addresses of files in a ProPresenter library.
 */

export const MEDIA_EXT =
  /\.(mp4|m4v|mov|webm|mkv|avi|mpg|mpeg|jpe?g|png|gif|bmp|tiff?|heic|webp|wav|mp3|aac|m4a|flac|ogg|aiff?)$/i;

/** The directory part of an import path ('' at the root). */
export function dirname(p: string): string {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

export function basename(p: string): string {
  const i = p.lastIndexOf('/');
  return i >= 0 ? p.slice(i + 1) : p;
}

export function stripExt(p: string): string {
  return p.replace(/\.[^./]+$/, '');
}

function normalizeUrlPath(raw: string): string {
  let p = raw.replace(/^file:\/\/(localhost)?/i, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    // keep as-is
  }
  // Windows: `C:\Users\...` and `file:///C:/Users/...` both become `/Users/...`.
  return p.replace(/\\/g, '/').replace(/^\/?[a-zA-Z]:\//, '/');
}

/**
 * Every path a ProPresenter URL may point at, best first: the absolute path of the exporting machine,
 * then `local.path` (relative to a well-known root: the bundle itself for ROOT_CURRENT_RESOURCE, the user's
 * home or Downloads otherwise; what ProPresenter itself resolves by), then a relative path. A bundle
 * exported on another Mac keeps an absolute path that no longer exists while `local.path` still does.
 */
export function pro7UrlPaths(url: Msg | undefined): string[] {
  if (!url) return [];
  const local = url.local as Msg | undefined;
  const out: string[] = [];
  for (const raw of [url.absoluteString, local?.path, url.relativePath]) {
    if (typeof raw !== 'string' || !raw) continue;
    const p = normalizeUrlPath(raw);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}

/** The file path a ProPresenter URL points at (the first of `pro7UrlPaths`). */
export function pro7UrlPath(url: Msg | undefined): string | undefined {
  return pro7UrlPaths(url)[0];
}
