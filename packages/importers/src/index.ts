/**
 * Importers (design/20): pure functions from input bytes to domain entities plus a log, runnable in Node
 * (hub jobs) and in the browser.
 */
export { readZip, safeEntryPath, ZIP_MAX_ENTRIES, ZIP_MAX_TOTAL_BYTES } from './zip.ts';
export { mergePro7Fonts } from './font-usage.ts';
export {
  importPro7,
  isPlaylistCandidate,
  pro7PlaylistId,
  pro7UrlPath,
  sectionLabelFor,
  serviceDateOf,
  PRO7_MEDIA_PREFIX,
  type ImportLogEntry,
  type ImportLogLevel,
  type Pro7FontUse,
  type Pro7ImportOptions,
  type Pro7ImportResult,
  type Pro7PlaylistFolder,
  type Pro7PresRef,
} from './pro7.ts';
export {
  arrangementsUsed,
  placePro7Presentation,
  pro7DeckRef,
  pro7Hash,
  pro7Item,
  PRO7_EXISTING,
  samePro7Presentation,
  updatedPro7Playlist,
  type Pro7Brought,
  type Pro7Existing,
  type Pro7Outcome,
  type Pro7Placed,
} from './pro7-again.ts';
export { PRO7_PROTO_VERSION, pro7Root, pro7Type, decodeAs } from './proto.ts';
export { PPTX_MEDIA_PREFIX, remapMediaIds } from './remap.ts';
export { extractPptxText, type PptxText, pptxForRendering } from './pptx.ts';
export { parseSongFile } from './songselect.ts';
export { parseRtf, splitFontName, type RtfResult } from './rtf.ts';
export { Sha256, sha256Blob, sha256Bytes, sha256Hex } from './sha256.ts';
export {
  clearExifOrientation,
  displayNeeds,
  isMetafile,
  METAFILE_FORMATS,
  PICTURE_LIMITS,
  type PictureHeader,
  pictureHeader,
} from './pptx-pictures.ts';
export { geomFileOf, type NamedGeomFile, nameGeoms, nameShapeFiles, SHAPE_FILE_KINDS } from './pptx-geoms.ts';
export { PPTX_IMPORT_LIMITS, type SceneScan, type SceneSlideExtra } from './pptx-scan.ts';
export {
  deckFaceNeeds,
  FACE_LIMITS,
  type FaceFile,
  FaceUnreadable,
  faceSourceOf,
  facesForDeck,
  type LibraryFace,
  loadDeckFaces,
  sfntFaceMetrics,
} from './pptx-faces.ts';
export { BoundedZip, ZipLimitError, zipSource } from './zip-bounded.ts';
export {
  type AssembleOptions,
  assemblePptxScene,
  CLIENT_M9_WRITES,
  CLIENT_SHEETS,
  LOOP_IMPORT_NOTE,
  CONVERTER_VERSION,
  importPptxClient,
  M9_WRITES,
  PPTX_CLIENT_LIMITS,
  type PptxClientImportResult,
  type PptxClientOptions,
  type PptxClientPicture,
  type PptxClientScene,
  type PptxLoSlide,
  type PptxSceneParse,
  parsePptxScene,
  sniffMediaKind,
} from './pptx-client.ts';
export {
  isPro7ConfigFile,
  type Pro7Config,
  type Pro7Macro,
  type Pro7MacroUse,
  type Pro7MidiUse,
  type Pro7Timer,
  type Pro7TimerUse,
} from './pro7-config.ts';
export {
  isPro7AudioFile,
  type Pro7Music,
  type Pro7MusicRef,
  type Pro7MusicUse,
} from './pro7-music.ts';
