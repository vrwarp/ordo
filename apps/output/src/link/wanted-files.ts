import {
  type Font,
  type LiveState,
  type Look,
  type ManifestFile,
  type Media,
  fontRowKey,
  manifestFiles,
  playableFile,
  screenFiles,
  visibleFonts,
} from '@ordo/domain';
import type { OutputConfigRes } from '@ordo/protocol';
import { PICTURE_MAX_WIDTH, type PictureSwitch } from '../picture-contract.ts';
import { picturesOn } from '../picture-gate.ts';

/**
 * Which files and fonts this screen needs in its service cache (file-cache.ts), from what it shows: the service's
 * manifest, the pictures baked since, the preview, the fonts, the logo and the look's holding image.
 */

export type WantedFrom = {
  config: OutputConfigRes | undefined;
  look: Look;
  preview: { media?: Media[] } | undefined;
  /** The picture switch and the hub's answer (picture-gate.ts). */
  picture: PictureSwitch;
  hubPrerender: unknown;
  /** Arm H's `nofill` (test mode). */
  nofill: boolean;
};

/** The files by hash, and the fonts by `fontRowKey`. */
export function wantedFiles(
  state: LiveState,
  from: WantedFrom,
): { files: Map<string, ManifestFile>; fonts: Map<string, Font> } {
  const files = new Map<string, ManifestFile>();
  // A screen never decodes a picture wider than PICTURE_MAX_WIDTH: the files only 3840 rows name are not fetched
  // (design/29 b1:chain item 1). The manifest and its id stay the hub's.
  // Arm H's `nofill` (test mode): the picture files are left out (each is read when its job runs).
  // O14 (plan 1.7): with the picture capability off or not known (the switch or the hub's answer) no picture file
  // is requested at all; a file a media item or font also names stays.
  const picturesWanted = picturesOn(from.picture, from.hubPrerender);
  let pictureFiles: Set<string> | undefined;
  if (from.nofill) pictureFiles = new Set((state.resolved?.prerenders ?? []).map((r) => r.file));
  else if (!picturesWanted) {
    const kept = new Set(
      manifestFiles(Object.values(state.resolved?.media ?? {}), state.resolved?.fonts ?? []).map(
        (f) => f.hash,
      ),
    );
    pictureFiles = new Set(
      [...(state.resolved?.prerenders ?? []), ...(state.prerendered ?? [])]
        .map((r) => r.file)
        .filter((h) => !kept.has(h)),
    );
  }
  for (const f of state.resolved ? screenFiles(state.resolved, PICTURE_MAX_WIDTH) : [])
    if (!pictureFiles?.has(f.hash)) files.set(f.hash, f);
  // Pictures baked during the service (`prerender.add`) are in no manifest (frozen at goLive): fetched like it,
  // else each first show is a network read of the asset worker. Their size is not known
  // (`bytes` 0: any non-empty body is taken, and the cache check skips it); the hub bakes WebP by default, the
  // decoder reads the bytes either way. Only those a screen decodes.
  for (const r of state.prerendered ?? [])
    if (r.size <= PICTURE_MAX_WIDTH && !files.has(r.file) && !from.nofill && picturesWanted)
      files.set(r.file, { hash: r.file, bytes: 0, mime: 'image/webp' });
  for (const m of from.preview?.media ?? [])
    for (const f of [playableFile(m), m.poster])
      if (f) files.set(f.hash, { hash: f.hash, bytes: f.bytes, mime: f.mime });
  // By file and scope (B3): two decks' embedded rows on one file (a duplicated deck shares its source's files, and one
  // face decodes to one file) each keep their scope; the library's rows are one per file and family (one file can be
  // uploaded under two names). A font match's rows are by weight too (`fontRowKey`), and only those of a family
  // without a real face: an upload during a service beats the matches its frozen list still names.
  const fonts = new Map<string, Font>();
  for (const f of visibleFonts([...(from.config?.fonts ?? []), ...(state.resolved?.fonts ?? [])]))
    fonts.set(fontRowKey(f, f.scope ? `${f.file.hash}|${f.scope}` : undefined), f);
  for (const f of fonts.values())
    files.set(f.file.hash, { hash: f.file.hash, bytes: f.file.bytes, mime: f.file.mime });
  const extra = [
    from.config?.logo,
    from.look.holdingMediaId ? state.resolved?.media[from.look.holdingMediaId] : undefined,
  ];
  for (const m of extra) {
    const f = m ? playableFile(m) : undefined;
    if (f) files.set(f.hash, { hash: f.hash, bytes: f.bytes, mime: f.mime });
  }
  return { files, fonts };
}
