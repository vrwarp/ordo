/*
 * The import core of a native PowerPoint import (design/27 §2 steps 3-5, §3.4, §5; M9 `ladder`): from the
 * converted slides of a deck to version 1 as it is stored, the one copy the hub's job (`apps/hub/src/pptx/
 * nativeJob.ts`, its own parse and a client scene alike) and the client's assembly (`pptx-client.ts`
 * `assemblePptxScene`, the Pages demo and the fidelity harness) share. Pure TypeScript: runs in Node,
 * browsers and Web Workers. What touches the store (spilling, pictures, clips, outline files) stays with the
 * caller, which hands the results in.
 *
 * - **Drafts** (`ImportCore.drafts`): one per listed slide with its class, notes (the whole presentation's
 *   speaker notes within `NOTES_TOTAL_BYTES`), hidden flag, transition and timing; a slide nothing could read
 *   is an empty hybrid slide that says so; the metafiles it draws wait for LibreOffice or are listed missing;
 *   without LibreOffice what it would have drawn is listed (`gaps`).
 * - **Budgets** (`ImportCore.budget`): the §3.4 budgets as M9's budget ladder (`pptx-ladder.ts`): outline
 *   files within the import's budget, each slide within 64 KB, the presentation within the budget (8 MiB; its tail stored
 *   minimal). Without LibreOffice no slide becomes a picture for its size: the client's old compact step is
 *   gone. With LibreOffice, a slide over 64 KB that the ladder would store without its formatting or
 *   decorations ('plain', 'minimal') keeps LibreOffice's page instead, as before M9 (`pageForBudget`): a hub
 *   with LibreOffice never shows less of a slide than one without it, nor less than before M9; but a slide
 *   holding a table object keeps the table object, the owner's "every table" (2026-11-15).
 * - **Assembly** (`ImportCore.assemble`): placeholders remapped (`remapMediaIds`), a background with alpha
 *   laid on white, one background on every slide made the presentation's, provenance (`Slide.pptx`),
 *   sections and the Default arrangement, `sanitizePresentation`, `Slide.safeParse` (a refused slide stored
 *   minimal, else as its text), the digest of the import's objects (`importDigest`), the LibreOffice
 *   follow-up's plan (`loSlides`) and the families the library lacks.
 *
 * A slide is picture class when the converter classes it so (more pictures than a slide may hold), or, with
 * LibreOffice only, when its slide budget would store it plain or minimal and it holds no table object; no
 * failure makes one (M9, plan decision 3; the before-hub gate of decision 2 for hubs with LibreOffice).
 */

export { NOTES_TOTAL_BYTES, ImportCore } from './pptx-core/core.ts';
export {
  LOOP_IMPORT_NOTE,
  missingSlides,
  usedPlaceholders,
  imported,
  backgroundOnWhite,
  sectionsOf,
  isLoop,
  slideList,
  cutLine,
  fontFamilies,
} from './pptx-core/parts.ts';
export {
  WHOLE_WITH_LIBREOFFICE,
  WHOLE_SHARE_BYTES,
  WHOLE_BACKGROUND_ANCHORS,
  wholeSlidesFor,
  type WholeItem,
  type WholeCut,
  isLight,
  selectWhole,
  wholeParse,
  keptWholeLine,
} from './pptx-core/whole.ts';
export type {
  Converted,
  Draft,
  PptxLoSlide,
  AssembleInput,
  Assembled,
  ImportCoreOptions,
  ClipUse,
} from './pptx-core/types.ts';
export { bodyTexts, bodyBoxes, cutText } from './pptx-core/texts.ts';
export { toPicture, record, provenance, loSlides, addMissing, artKinds } from './pptx-core/art.ts';
export { DIGEST_STANDIN, importDigest, digestMatches } from './pptx-core/digest.ts';
export { wanted, place, unplace, sweep } from './pptx-core/clips.ts';
/**
 * The INLINE bound of a slide kept whole (Q28.c, Q54): the converter's (`@ordo/pptx-scene` `WHOLE_OBJECTS_MAX`, which
 * equals its `MAX_OBJECTS` and `Slide.objects`); a slide planned past it follows today's plan until the slide-file
 * route (import-files) keeps it whole out of line.
 */
export { WHOLE_OBJECTS_MAX } from '@ordo/pptx-scene/budget.ts';
