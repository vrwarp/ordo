import { fileUrl } from '@ordo/client';
import { type Font, fontRowKey, realFonts, visibleFonts } from '@ordo/domain';
// The font module itself, not the @ordo/renderer barrel (which brings the preset geometry and the text
// engine into the entry); the barrel re-exports this module, so currentFontEnv sees the same env.
import {
  currentFontEnv,
  type FontFile,
  FontResolver,
  installFontEnv,
  sizeAdjust,
  standInFields,
} from '@ordo/renderer/text/fonts.ts';
import { useEffect, useState } from 'react';
import { currentLayout, type Layout, onLayoutChange } from '../lib/layout.ts';
import { ANY_CHAR, createFontDemand, type DemandFont } from '../lib/fontDemand.ts';
import { createScopedFaces } from '../lib/scopedFaces.ts';
import { thumbs } from './thumbs.ts';

/**
 * The page's font resolver (design/27 §10): the editor canvas and look previews draw text through it, with
 * the same internal family names and fallback order as the outputs and the thumbnail worker, and a face
 * that loads late (a retried failure, a new upload) is used by the next draw.
 */
const resolver =
  typeof document !== 'undefined' && 'fonts' in document
    ? new FontResolver({
        set: document.fonts,
        data: async (f) => fileUrl(f.hash),
        missed: (family, scope) => readMissed(family, scope),
      })
    : undefined;
if (resolver) installFontEnv(resolver);

/** The page reads a family when its canvas first draws text in it (design/52 §7); what was drawn meanwhile is drawn again. */
const pageFaces =
  resolver &&
  createFontDemand<FontFile & DemandFont>({
    sync: (list) => resolver.sync(list),
    add: (list) => resolver.add(list),
  });
let asked = false;
function readMissed(family: string, scope: string): void {
  pageFaces?.miss(family, scope);
  if (asked) return;
  asked = true;
  queueMicrotask(() => {
    asked = false;
    for (const m of pageFaces?.missed() ?? [])
      void pageFaces?.want({ families: new Set([m.family]), chars: new Set([ANY_CHAR]), scope: m.scope });
  });
}

/** How long after an editor opened, or the fonts changed under it, the fonts its deck does not use are read. */
const REST_MS = 1500;
let editing: string | undefined;
let rest: ReturnType<typeof setTimeout> | undefined;
/** In an editor any font may be chosen, and the text is measured in it at once: the deck's own come first, then all. */
function readTheRest(): void {
  clearTimeout(rest);
  if (editing === undefined) return;
  const scope = editing;
  rest = setTimeout(() => void pageFaces?.wantAll(scope), REST_MS);
}

/** What syncFonts drives (the page's globals; tests feed fakes). */
export type FontSyncDeps = {
  /** The thumbnail worker's list (it draws every preview, on every layout). */
  setThumbFonts(fonts: Font[]): void;
  /** The page's resolver (canvas drawing). */
  resolverSync?(
    fonts: {
      family: string;
      weight: number;
      style: Font['style'];
      hash: string;
      scope?: string;
      unicodeRange?: string;
      standIn?: true;
      substitute?: true;
      scale?: number;
    }[],
  ): void;
  /**
   * Add a face to the document under the family's own name (CSS: the font picker, the fonts tab). `key`
   * names it for `removeDocumentFace`; `unicodeRange` and `scale` are given for a font match's face only.
   */
  addDocumentFace?(
    family: string,
    url: string,
    weight: string,
    style: string,
    key: string,
    unicodeRange?: string,
    scale?: number,
  ): void;
  /** Take a font match's face out of the document: the match was removed, or the real font arrived. */
  removeDocumentFace?(key: string): void;
  layout(): Layout;
  fileUrl(hash: string): string;
};

/**
 * Library fonts into the thumbnail worker always, and into the page (the resolver and the document's faces) on
 * the regular layout only: nothing on the compact path draws text on the page's canvas (previews draw in the
 * thumbnail worker), so a phone downloads no font file at sign-in (design/28 §7). A change to the regular
 * layout (an iPad leaving a narrow Split View) adds them with the list last given. The regular layout behaves
 * as before.
 */
export function createFontSync(deps: FontSyncDeps): {
  sync(fonts: Font[]): void;
  layoutChanged(l: Layout): void;
  /** The editor opened presentation `id`: its deck-embedded faces join the page's resolver (B3, lib/scopedFaces.ts). */
  scope(id: string | undefined): void;
  reset(): void;
} {
  const added = new Set<string>();
  /** Those of `added` that are a font match's: taken out again when they leave the list. */
  const matched = new Set<string>();
  let last: Font[] | undefined;
  // The page's resolver gets the library's faces and those of the decks the editor has opened (never every deck's
  // at sign-in); the thumbnail worker gets the whole list and reads a deck's faces with its first thumbnail.
  const resolverFaces = createScopedFaces<Font>((fonts) =>
    deps.resolverSync?.(
      fonts.map((f) => ({
        family: f.family,
        weight: f.weight,
        style: f.style,
        hash: f.file.hash,
        ...(f.scope ? { scope: f.scope } : {}),
        ...(f.standIn && f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
        ...standInFields(f),
      })),
    ),
  );
  const onPage = (fonts: Font[]) => {
    resolverFaces.list(fonts);
    if (!deps.addDocumentFace) return;
    const key = (f: Font) => fontRowKey(f, `${f.family}|${f.weight}|${f.style}|${f.file.hash}`);
    // A document face is found by its family's name and the one added last wins, so a match's face goes at once.
    if (matched.size) {
      const listed = new Set(fonts.filter((f) => f.standIn).map(key));
      for (const k of matched) {
        if (listed.has(k)) continue;
        matched.delete(k);
        added.delete(k);
        deps.removeDocumentFace?.(k);
      }
    }
    for (const f of fonts) {
      // A deck-embedded face never goes into the document under its family (it would draw every deck's CSS text).
      if (f.scope) continue;
      const k = key(f);
      if (added.has(k)) continue;
      added.add(k);
      if (f.standIn) matched.add(k);
      try {
        deps.addDocumentFace(
          f.family,
          deps.fileUrl(f.file.hash),
          String(f.weight),
          f.style,
          k,
          f.standIn ? f.unicodeRange : undefined,
          f.standIn?.scale,
        );
      } catch {
        /* ignore broken font */
      }
    }
  };
  return {
    sync(all) {
      const fonts = visibleFonts(all);
      deps.setThumbFonts(fonts);
      last = fonts;
      if (deps.layout() === 'regular') onPage(fonts);
    },
    layoutChanged(l) {
      if (l === 'regular' && last) onPage(last);
    },
    scope(id) {
      // On the compact layout the page's resolver has no list yet: the deck is remembered for a switch to regular.
      resolverFaces.want(id);
    },
    reset() {
      for (const k of added) deps.removeDocumentFace?.(k);
      added.clear();
      matched.clear();
      last = undefined;
      resolverFaces.list([]);
    },
  };
}

const documentFaces = new Map<string, FontFace>();
const hasDocumentFonts = typeof document !== 'undefined' && 'fonts' in document;
const fontSync = createFontSync({
  setThumbFonts: (fonts) => thumbs.setFonts(fonts),
  resolverSync: pageFaces
    ? (list) => {
        pageFaces.list(list);
        readTheRest();
      }
    : undefined,
  // Not loaded here: the browser reads a face when the page shows text in it (the font picker, the Fonts page).
  addDocumentFace: hasDocumentFonts
    ? (family, url, weight, style, key, unicodeRange, scale) => {
        const face = new FontFace(family, `url(${url})`, {
          weight,
          style,
          ...(unicodeRange ? { unicodeRange } : {}),
          ...sizeAdjust(scale),
        });
        document.fonts.add(face);
        documentFaces.set(key, face);
      }
    : undefined,
  removeDocumentFace: (key) => {
    const face = documentFaces.get(key);
    if (face) document.fonts.delete(face);
    documentFaces.delete(key);
  },
  layout: currentLayout,
  fileUrl,
});

/** Drop every FontFace added to document.fonts (used when exiting Guest Mode or clearing guest data). */
export function clearDocumentFonts(): void {
  fontSync.reset();
}
onLayoutChange((l) => fontSync.layoutChanged(l));

/**
 * Tell of every library font: the thumbnail worker, and on the regular layout the page's font resolver
 * (canvas drawing) and the document under its own family name (CSS: the font picker and the fonts tab
 * show each family in itself). Each reads what it draws with.
 */
export function syncFonts(fonts: Font[]): void {
  fontSync.sync(fonts);
}

/**
 * The page's canvas text draws with presentation `id`'s deck-embedded faces while its editor is open (B3): the
 * page's environment becomes the resolver's scoped view; undefined goes back to the library's. The editor sets it
 * as it renders a deck, before its canvas draws (layouts memoised per environment are laid out again).
 */
export function setEditorFontScope(id: string | undefined): void {
  fontSync.scope(id);
  editing = id;
  readTheRest();
  if (resolver) installFontEnv(resolver.scoped(id ?? ''));
}

/**
 * The CSS font that shows `family` as the open deck's canvas does: its embedded faces are on the page under names of
 * their own. Read again when `useFontGeneration` changes.
 */
export const deckFont = (family: string, weight: number, sizePx: number): string =>
  currentFontEnv().font({
    family,
    fallbacks: [],
    weight,
    italic: false,
    smallCaps: false,
    sizePx,
    script: '',
  });

/** Run `fn` whenever the faces canvas text resolves to change. Returns the unsubscribe. */
export function onFontsChanged(fn: () => void): () => void {
  return resolver ? resolver.onChange(() => fn()) : () => undefined;
}

/**
 * Run `fn` whenever a face's glyph outlines are read (judge-40 check gochk-1): the editor's text rasters key on the
 * count (`textRasterKey`), so the canvas redraws. Returns the unsubscribe.
 */
export function onOutlinesRead(fn: () => void): () => void {
  return resolver ? resolver.onOutlinesRead(fn) : () => undefined;
}

/** The font generation of canvas text: a dependency for effects that draw text onto a canvas. */
export function useFontGeneration(): number {
  const [gen, setGen] = useState(() => resolver?.generation ?? 0);
  useEffect(() => onFontsChanged(() => setGen(resolver?.generation ?? 0)), []);
  return gen;
}

/**
 * Families available in the font picker: library fonts plus safe system fallbacks, and the open presentation's
 * deck-embedded families (B3; another deck's are never listed). A font match is not a font of the library: its
 * family is left out, so nothing offers it as an installed one.
 */
export function fontFamilies(fonts: Font[], presentationId?: string): string[] {
  const set = new Set<string>(
    realFonts(fonts)
      .filter((f) => !f.scope || (presentationId && f.scope === presentationId))
      .map((f) => f.family),
  );
  for (const f of ['Inter', 'Arial', 'Helvetica', 'Georgia', 'Times New Roman', 'Verdana', 'Segoe UI'])
    set.add(f);
  return [...set].sort((a, b) => a.localeCompare(b));
}
