import type { Pro7PlaylistFolder, Pro7PresRef } from './types.ts';
import type { ImportLogEntry } from '../pro7-context.ts';
import type { MediaResolver } from './media.ts';
import type { Playlist, PlaylistItem } from '@ordo/domain';
import type { Msg } from '../proto.ts';
import { basename, dirname, pro7UrlPath, pro7UrlPaths } from './paths.ts';
import { pro7PlaylistId, stableId, UUID_MAX, uuidOf } from './ids.ts';
import { sha256Hex } from '../sha256.ts';
import { clipText, IMPORT_LIMITS } from '../sanitize.ts';
import { mediaElementKind, playbackOf } from './objects.ts';
import { colorOf } from '../pro7-paint.ts';

/*
 * Playlists, their folders and their items.
 */

/** Playlist folders nest at most this deep (deeper nodes are logged and skipped). */
const PLAYLIST_MAX_DEPTH = 32;

/**
 * The day a playlist is for, from a name that begins with it: "20240107", "2024-01-07 Joint service". Only a year first
 * and a day that exists: 1/7/24 is January in one church and July in another.
 */
export function serviceDateOf(name: string): string | undefined {
  const m = /^\s*(\d{4})(-?)(\d{2})\2(\d{2})(?!\d)/.exec(name);
  if (!m) return undefined;
  const iso = `${m[1]}-${m[3]}-${m[4]}`;
  const d = new Date(`${iso}T00:00:00Z`);
  // Some engines read February 30 as March 1.
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(iso) ? iso : undefined;
}

export type PresRef = Pro7PresRef;

/** Playlist items lost although they held something; an empty slot or a hidden item is no loss (see `LOST`). */
const LOST_ITEMS = new Set(['cues without media', 'unknown items']);

interface PlCtx {
  item: string;
  /** The ids of the presentations its items name, hidden ones too. */
  named: Set<string>;
  /** The playlist document's path inside the import (its `.proPlaylist` bundle directory, if any). */
  path: string;
  log: ImportLogEntry[];
  media: MediaResolver;
  refs: PresRef[];
  out: Playlist[];
  /** The folders of `out`, by id. */
  folders: Map<string, Pro7PlaylistFolder>;
  /** The ids of the playlists of the whole import (`stableId`). */
  ids: Map<string, number>;
  /** 0.16.0 SO-1/SO-3: a playlist header becomes a header item. */
  headers?: boolean;
}

/**
 * The imported document a playlist item points at. Matches are ranked: the exact path, a path suffix,
 * a document shipped inside the same `.proPlaylist` bundle as this playlist, any document with the same
 * file name, and finally the item's name. The best rank wins, so a library's "Archive/Amazing Grace.pro"
 * never beats the "Songs/Amazing Grace.pro" the playlist names.
 */
function findPresentation(item: Msg, refs: PresRef[], bundleDir: string): PresRef | undefined {
  const pres = item.presentation as Msg | undefined;
  const docPath = pro7UrlPath(pres?.documentPath);
  let best: { rank: number; ref: PresRef } | undefined;
  const consider = (rank: number, ref: PresRef) => {
    if (!best || rank < best.rank) best = { rank, ref };
  };
  if (docPath) {
    const lower = docPath.toLowerCase().replace(/^\/+/, '');
    const base = basename(lower);
    const dir = bundleDir.toLowerCase();
    for (const r of refs) {
      const rp = r.path.toLowerCase();
      if (lower === rp || lower.endsWith('/' + rp)) consider(0, r);
      else if (rp.endsWith('/' + lower)) consider(1, r);
      else if (basename(rp) === base) consider(dir && dirname(rp) === dir ? 2 : 3, r);
    }
  }
  if (!best) {
    const name = (typeof item.name === 'string' ? item.name : '').trim().toLowerCase();
    if (name) {
      const byName = refs.find((r) => r.title.trim().toLowerCase() === name);
      if (byName) consider(4, byName);
    }
  }
  return best?.ref;
}

/**
 * What a playlist item shows. A playlist made from a template (or a Planning Center plan) wraps the
 * presentation, media cue or header the operator put in a slot ("Worship Song #1") as the slot's
 * `linked_data`; a slot nothing was put in stays as it is. A slot hidden in the playlist hides its content.
 */
function linkedItem(item: Msg): Msg {
  let it = item;
  let hidden = it.isHidden === true;
  for (let depth = 0; depth < PLAYLIST_MAX_DEPTH; depth++) {
    const slot = (it.placeholder ?? it.planningCenter) as Msg | undefined;
    const linked = slot?.linkedData as Msg | undefined;
    // `ItemType` is the oneof that is set: without one the link is empty.
    if (!linked?.ItemType) break;
    it = linked;
    hidden ||= it.isHidden === true;
  }
  return hidden && it.isHidden !== true ? { ...it, isHidden: true } : it;
}

/**
 * A folder of playlists, with an id that is the same in every export. One without a UUID is known by where it is: the
 * names of the folders down to it.
 */
function folderOf(node: Msg, name: string, trail: readonly Pro7PlaylistFolder[]): Pro7PlaylistFolder {
  const uuid = uuidOf(node.uuid as Msg | undefined);
  const parent = trail.at(-1);
  return {
    id:
      uuid && uuid.length <= UUID_MAX
        ? `pro7-folder-${uuid.toLowerCase()}`
        : `pro7-folder-${sha256Hex(JSON.stringify([...trail.map((f) => f.name), name])).slice(0, 32)}`,
    name,
    ...(parent ? { parentId: parent.id } : {}),
  };
}

export function collectPlaylists(node: Msg, trail: Pro7PlaylistFolder[], ctx: PlCtx, depth = 0): void {
  const name = clipText((typeof node.name === 'string' && node.name) || 'Playlist', IMPORT_LIMITS.name);
  if (depth > PLAYLIST_MAX_DEPTH) {
    ctx.log.push({ level: 'warn', item: ctx.item, message: `skipped playlist "${name}": nested too deep` });
    return;
  }
  const children: Msg[] = [
    ...(((node.playlists as Msg | undefined)?.playlists ?? []) as Msg[]),
    ...((node.children ?? []) as Msg[]),
  ];
  const isRoot = node.type === 'TYPE_ROOT' || (depth === 0 && !node.items && children.length > 0);
  if (node.type === 'TYPE_SMART') {
    ctx.log.push({ level: 'warn', item: ctx.item, message: `skipped smart playlist "${name}"` });
    return;
  }
  if (children.length > 0) {
    const nextTrail = isRoot ? trail : [...trail, folderOf(node, name, trail)];
    for (const c of children) collectPlaylists(c, nextTrail, ctx, depth + 1);
  }
  const items = ((node.items as Msg | undefined)?.items ?? []) as Msg[];
  if (isRoot || (node.type === 'TYPE_GROUP' && items.length === 0)) return;
  if (!node.items && children.length > 0) return;
  const plName = clipText([...trail.map((f) => f.name), name].join(' / '), IMPORT_LIMITS.name);
  const out: PlaylistItem[] = [];
  // The items keep their ids too: open pages and a running service merge their changes by them.
  const itemIds = new Map<string, number>();
  const itemId = (raw: Msg): string =>
    stableId(uuidOf(raw.uuid as Msg | undefined), (u) => `pro7-item-${u.toLowerCase()}`, itemIds);
  const skipped = new Map<string, number>();
  let audioAsMedia = 0;
  const bump = (k: string) => skipped.set(k, (skipped.get(k) ?? 0) + 1);
  for (const raw of items) {
    const it = linkedItem(raw);
    if (it.presentation) {
      const ref = findPresentation(it, ctx.refs, dirname(ctx.path));
      if (ref) ctx.named.add(ref.id);
      if (it.isHidden === true) {
        bump('hidden items');
        continue;
      }
      if (!ref) {
        ctx.log.push({
          level: 'warn',
          item: ctx.item,
          message: `playlist "${plName}": presentation "${it.name ?? '?'}" was not in the import`,
        });
        continue;
      }
      // The arrangement by UUID, else by its name (ProPresenter writes `arrangement_name` alongside, and
      // in exported playlists the UUID can belong to an arrangement the document no longer carries).
      const presItem = it.presentation as Msg;
      const arrUuid = uuidOf(presItem.arrangement);
      const arrName = typeof presItem.arrangementName === 'string' ? presItem.arrangementName.trim() : '';
      let arrangementId = arrUuid ? ref.arrangementIds.get(arrUuid) : undefined;
      if (!arrangementId && arrName) arrangementId = ref.arrangementNames.get(arrName.toLowerCase());
      if (!arrangementId && (arrUuid || arrName) && ref.arrangementIds.size > 0)
        ctx.log.push({
          level: 'warn',
          item: ctx.item,
          message: `playlist "${plName}": arrangement ${arrName ? `"${arrName}"` : arrUuid} of "${ref.title}" was not found; the default is used`,
        });
      const pi: PlaylistItem = {
        id: itemId(raw),
        kind: 'presentation',
        presentationId: ref.id,
      };
      if (arrangementId) pi.arrangementId = arrangementId;
      // In ProPresenter a slide without a background leaves the running one on; only a clear takes it away.
      if (!ref.coversRunning) pi.keepBackground = true;
      out.push(pi);
      continue;
    }
    if (it.cue) {
      const cue = it.cue as Msg;
      let added = false;
      let unresolved = false;
      for (const a of (cue.actions ?? []) as Msg[]) {
        const m = a.media as Msg | undefined;
        if (!m || mediaElementKind(m) === 'liveVideo' || mediaElementKind(m) === 'webContent') continue;
        const paths = pro7UrlPaths((m.element as Msg | undefined)?.url);
        if (paths.length === 0) continue;
        const key = ctx.media.resolve(
          paths,
          (msg) => ctx.log.push({ level: 'warn', item: ctx.item, message: `playlist "${plName}": ${msg}` }),
          ctx.path,
        );
        if (!key) {
          unresolved = true;
          break;
        }
        const { loop, onEnd } = playbackOf(m);
        const mi: PlaylistItem = { id: itemId(raw), kind: 'media', mediaId: key };
        if (loop) mi.loop = true;
        if (onEnd) mi.onEnd = onEnd;
        // By the element: ProPresenter puts an empty `audio` block on picture actions.
        if (mediaElementKind(m) === 'audio') audioAsMedia++;
        out.push(mi);
        added = true;
        break;
      }
      if (!added && !unresolved) bump('cues without media');
      continue;
    }
    if (it.header?.actions?.length) bump('actions on headers (timers, macros)');
    if (it.header && ctx.headers) {
      const hn = typeof it.name === 'string' ? it.name.trim().slice(0, 200) : '';
      const h: PlaylistItem = { id: itemId(raw), kind: 'header', title: hn };
      const c = colorOf((it.header as Msg).color as Msg | undefined);
      if (c) h.color = c;
      out.push(h);
    } else if (it.header) {
      // ordo playlists have no divider item yet: the header's name is logged so the order of service can
      // be checked against ProPresenter.
      const hn = typeof it.name === 'string' && it.name.trim() ? it.name.trim() : '(unnamed)';
      ctx.log.push({
        level: 'info',
        item: ctx.item,
        message: `playlist "${plName}": header "${hn}" before item ${out.length + 1} not imported`,
      });
    } else if (it.planningCenter) bump('Planning Center items');
    else if (it.placeholder) bump('placeholders');
    else bump('unknown items');
  }
  if (audioAsMedia > 0) {
    ctx.log.push({
      level: 'info',
      item: ctx.item,
      message: `playlist "${plName}": audio cues imported as media (${audioAsMedia})`,
    });
  }
  for (const [what, n] of skipped) {
    ctx.log.push({
      level: LOST_ITEMS.has(what) ? 'warn' : 'info',
      item: ctx.item,
      message: `playlist "${plName}": skipped ${what} (${n})`,
    });
  }
  // Its own name says the day, not the folder's.
  const serviceDate = serviceDateOf(name);
  for (const f of trail) if (!ctx.folders.has(f.id)) ctx.folders.set(f.id, f);
  const folderId = trail.at(-1)?.id;
  ctx.out.push({
    // Two playlists with one UUID are both kept, as presentations are.
    id: stableId(uuidOf(node.uuid as Msg | undefined), pro7PlaylistId, ctx.ids),
    rev: 1,
    name,
    ...(serviceDate ? { serviceDate } : {}),
    ...(folderId ? { folderId } : {}),
    items: out,
  });
}
