import { appendFile, readFile, rm, stat } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import type { MultipartFile } from '@fastify/multipart';
import {
  ActionId,
  DEFAULT_THEME,
  LiveCommand,
  LiveFixes,
  type LiveState,
  type Look,
  MAIN_ROOM,
  type Media,
  MediaTrim,
  CountdownSpec,
  GeneratedSpec,
  MidiTrigger,
  type MusicPlaylist,
  newId,
  type Output,
  readTypedRef,
  Playlist,
  Presentation,
  Slide,
  mapDecks,
  mergeById,
  remapSectionIds,
  Room,
  ROOMS_MAX,
  SONG_TOOLS_ON,
  sectionSplits,
  Theme,
  copiedPlaylist,
} from '@ordo/domain';
import { hasFileForm, staleStandIns } from '@ordo/domain/slidefile.ts';
import { actionToEvent } from '@ordo/live-state';
import {
  API_PREFIX,
  APP_VERSION,
  type AuthMeRes,
  type DeckDraftRes,
  DRAFT_CODES,
  FontMatchesReq,
  FONTS_LIVE_MESSAGE,
  HEADER_APP,
  HEADER_CHANGE,
  HeldService,
  LIVE_PREPARE_PATH,
  LIVE_PREPARE_WAIT_MS,
  LivePrepareReq,
  type LivePrepareRes,
  type LeftOutRes,
  LiveSummaryRes,
  type HubCapabilities,
  type ManifestRes,
  OrdoApp,
  type OutputConfigRes,
  type OutputHealthEntry,
  RoomBody,
  type RoomLive,
  SessionCap,
  SETTINGS_BODY,
  type Settings,
  type SettingsKey,
  type PlaylistRestoreRes,
  type ServiceFixesRes,
} from '@ordo/protocol';
import { CAST_LOOP_MAX, CAST_PICTURE_MAX, HEADER_CAST } from '@ordo/protocol/cast.ts';
import { noRoom, roomOf } from './roomof.ts';
import type { FastifyInstance, FastifyReply, FastifyRequest, HTTPMethods, RouteHandlerMethod } from 'fastify';
import JSZip from 'jszip';
import { z } from 'zod';
import type { Logger } from 'pino';
import { type Access, type Auth, DEVICE_COOKIE, type Principal } from './auth.ts';
import type { Backups } from './backup.ts';
import {
  cookieOpts,
  logLater,
  meBooth,
  OPEN_BODY_LIMIT,
  registerSignIn,
  seenBooth,
  setCookies,
  whereFrom,
} from './booth.ts';
import {
  type FieldRefusal,
  fieldRefusalError,
  mediaPatchRefusal,
  playlistRefusal,
  presentationRefusal,
} from './capfields.ts';
import { browserFontsOn, type HubConfig } from './config.ts';
import type { DiskFloor } from './diskfloor.ts';
import { writeTx } from './db.ts';
import {
  badRequest,
  conflict,
  forbidden,
  gone,
  HttpError,
  locked,
  notFound,
  unauthorized,
} from './errors.ts';
import type { FontService } from './fonts/service.ts';
import type { ImportService } from './imports.ts';
import type { PrerenderKeys } from './prerenderkeys.ts';
import { PICTURE_SIZES, type PrerenderStore } from './prerenders.ts';
import type { SlideFiles } from './slidefiles.ts';
import type { JobQueue } from './jobs.ts';
import {
  changedSince,
  FolderSchema,
  type Library,
  newToken,
  SETTINGS_KEYS,
  settingsFor,
  stripTokens,
} from './library.ts';
import { LiveRejection, type LiveService } from './live.ts';
import type { LogRing } from './log.ts';
import { MAX_SVG_RASTER_BYTES, type MediaService } from './media/service.ts';
import { GuestPictures, PICTURES_MAX } from './guestpictures.ts';
import { type Maker, makerScope, pacedScope } from './reqctx.ts';
import { DROPOFF_DAYS_MAX, Dropoffs } from './dropoffs.ts';
import { Casting } from './casting.ts';
import { pairingOf } from './pairing.ts';
import { TakenChanges, type TakenKind } from './takenchanges.ts';
import { Trash } from './trash.ts';
import type { Guard } from './http.ts';
import {
  makerOf,
  mayBooth,
  onlyLooks,
  type OwnedKind,
  teamOwner,
  type Viewer,
  worksInBooth,
} from './access.ts';
import { logAccess } from './accesslog.ts';
import {
  asBooth,
  checkDeckChange,
  checkFolderMove,
  checkNames,
  checkNewId,
  checkPlaylist,
  checkSharedMedia,
  checkSong,
  namedTo,
  playlistCheck,
  redactor,
  savedByName,
  itemStillThere,
} from './enforce.ts';
import { noteChange, noteMove } from './filenews.ts';
import type { Store } from './store.ts';
import { searchGoogleFonts } from './fonts/google.ts';
import {
  MAX_INLINE_BYTES,
  NO_LIBREOFFICE_PICTURES,
  NO_PDF_IMPORT,
  PPTX_MIME,
  pro7TooLarge,
} from './imports.ts';
import { Bible } from './bible.ts';
import { webProtestantFile } from './webProtestant.ts';
import { Drafts } from './drafts.ts';
import { savedByOf } from './revisions.ts';
import { PastFiles, pastService, pastServices, playlistOfService } from './pastservices.ts';
import { MediaHistory } from './mediahistory.ts';
import { nameOf as personOf, whoOf } from './liveaside.ts';
import { namedIn, writeServiceCopy } from './services.ts';
import { saveLiveFixes } from './livefixes.ts';
import { Editing } from './editing.ts';
import { LINK_DAYS_MAX, Sharing } from './sharing.ts';
import { CLIENT_SCENE_LIMITS } from './pptx/clientScene.ts';
import { NO_LIBREOFFICE_REFERENCE, NO_PDF_TOOLS } from './pptx/fallback.ts';
import { planReimport } from './pptx/reimport.ts';
import { type ImportInto, mediaMotion, movingOn, type PptxImportOptions } from './pptx/shared.ts';
import { unpictureRefusal } from './pptx/unpicture.ts';
import { replanOnSave } from './prerenderplan.ts';
import { isActiveMime, sendBytes, sendFile } from './send.ts';
import { extOf, MAX_UPLOAD_BYTES, readHead, sniff, tooLarge } from './store.ts';
import type { HubTools } from './tools.ts';
import { validate } from './validate.ts';

// ---- request bodies (design/25): strict at the top level (unknown keys are refused) and bounded ----
const SetupBody = z.object({ operatePin: z.string().max(64), editPin: z.string().max(64) }).strict();
const PinsBody = z
  .object({ operatePin: z.string().max(64).optional(), editPin: z.string().max(64).optional() })
  .strict();
const ActionBody = z
  .object({
    id: ActionId,
    arg: z.union([z.number().int().min(-1_000_000).max(1_000_000), z.string().max(500)]).optional(),
  })
  .strict();
/** Two people gave the sound to two screens: whoever saves last says which one plays it. */
const oneAudioMaster = (mine: Output[], merged: Output[]): Output[] => {
  const chosen = mine.find((o) => o.audioMaster)?.id;
  return merged.filter((o) => o.audioMaster).length > 1 && chosen !== undefined
    ? merged.map((o) => ({ ...o, audioMaster: o.id === chosen }))
    : merged;
};
/** `PATCH /settings/:key`: the document the change was made from, and with the change; checked as the key's own body. */
const SettingsChange = z.object({ base: z.unknown(), value: z.unknown() }).strict();
const MediaPatch = z
  .object({
    rev: z.number().int().min(0).optional(),
    name: z.string().min(1).max(200).optional(),
    tags: z.array(z.string().max(50)).max(50).optional(),
    loop: z.boolean().optional(),
    isBackground: z.boolean().optional(),
    midi: MidiTrigger.nullable().optional(),
    audio: z
      .object({ pairId: z.string().max(200).optional(), gainDb: z.number().min(-60).max(24).optional() })
      .strict()
      .optional(),
  })
  .strict();
/** The field `name` of an upload, "generated" or "countdown": its recipe as JSON. */
function recipeField<T>(schema: z.ZodType<T>, name: string, text: string | undefined) {
  if (text === undefined) return undefined;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw badRequest(`The field "${name}" is not JSON`);
  }
  return validate(schema, raw, name);
}
const MediaTrimPatch = z
  .object({
    trim: MediaTrim.nullable(),
  })
  .strict();
const UploadCreate = z
  .object({
    name: z.string().min(1).max(300),
    size: z.number().int().min(1).max(MAX_UPLOAD_BYTES),
    isBackground: z.boolean().optional(),
    tags: z.array(z.string().max(50)).max(50).optional(),
    /** The media item it was while the hub was away. */
    id: z.string().min(1).max(100).optional(),
    loop: z.boolean().optional(),
    /** Not a media item but a file of a deck: its PowerPoint. */
    kept: z.boolean().optional(),
  })
  .strict();
/** Server-managed fields a client may echo back with an entity it read; their values are ignored. */
const Meta = {
  rev: z.number().int().min(0).optional(),
  createdAt: z.string().max(100).optional(),
  updatedAt: z.string().max(100).optional(),
};
const PresentationBody = Presentation.strict();
const DraftBody = z
  .object({
    baseRev: z.number().int().positive(),
    draftRev: z.number().int().nonnegative(),
    slideId: z.string().max(200).optional(),
    draft: z.record(z.string(), z.unknown()),
    base: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();
const PlaylistBody = Playlist.strict();
const PlaylistCopyBody = Playlist.pick({ name: true, serviceDate: true, serviceTime: true }).strict();
const ThemeBody = Theme.extend(Meta).strict();
const Pro7ExistingField = z.enum(['keep', 'overwrite']).optional();
const PlaylistFolderBody = FolderSchema.extend(Meta)
  .extend({ name: z.string().trim().min(1).max(200) })
  .strict()
  .transform(({ createdAt: _c, updatedAt: _u, ...f }) => f);
const FolderBody = FolderSchema.extend(Meta).strict();
const SongselectBody = z
  .object({ text: z.string().max(1_000_000), title: z.string().max(300).optional() })
  .strict();
const AloneBody = z
  .object({ playlistId: z.string().max(200), name: z.string().max(500), at: z.number().finite() })
  .partial();
const LiveEventsBody = z.object({ id: z.string().max(200).optional(), event: z.unknown() }).strict();
/**
 * 'Show PowerPoint picture' (`PptxReferencePayload.showPicture`): the slides switched to the picture once it
 * is stored; absent: every slide. The editor's 'Show original' sends `[]` (pictures only, nothing switched).
 */
const PptxReferenceBody = z
  .object({ showPicture: z.array(z.string().min(1).max(200)).max(5_000).optional() })
  .strict();
/** 'Re-import from PowerPoint' (`PptxReimportReq`; M4 item F): slide ids, each list at most 5,000. */
const SlideIds = z.array(z.string().min(1).max(200)).max(5_000);
const PptxReimportBody = z
  .object({
    slideIds: SlideIds.optional(),
    reset: SlideIds.optional(),
    keep: SlideIds.optional(),
    // Q57.d: 'Reset slide' converts the slide again without the picture step (`PptxReimportReq.rasters`).
    rasters: z.literal('off').optional(),
    // B5 Part A: "Make shapes editable" of one picture (`PptxReimportReq.unpicture`; `unpictureRefusal`).
    unpicture: z.string().min(1).max(200).optional(),
  })
  .strict()
  .refine((b) => b.rasters === undefined || (b.slideIds !== undefined && b.slideIds.length > 0), {
    message: 'rasters is for Reset slide: it needs slideIds',
  });

/**
 * What `POST /import/document` does with a PowerPoint (design/27 §2, §3.2): 'native' (the default) imports
 * editable slides (`pptx-native`); 'libreoffice' and 'pptx-preview' (accepted until design/27 M8 retires it)
 * import one picture per slide (`document`). 'native' exists only in this form field and the job payload:
 * the stored `PptxRenderer` is not widened, and native imports record `source.native` instead.
 */
export const DocumentImportRenderer = z.enum(['native', 'libreoffice', 'pptx-preview']);
/**
 * 0.16.0 HD-6 (design/27 M8 exit): a 'pptx-preview' request imports natively. The retirement gate (native >=
 * pptx-preview on every worship feature row and >= 95% native class) was met in deepen 2 (99.9 % native); on in 0.16.0
 * (owner 2026-12-21T08:40Z, the track's recommendation), switch only: the pptx-preview code and dependency stay. Off =
 * 0.15.0 (a hub's `HubConfig.pptxPreviewRetired`, tests only).
 */
export const PPTX_PREVIEW_RETIRED = true;
export type DocumentImportForm = {
  renderer: z.infer<typeof DocumentImportRenderer>;
  /** The native import's options; only the fields that were sent. */
  options: PptxImportOptions;
  /** `folderId`, and `aside=1`: archived from the start, for a deck only its slides are wanted of. */
  into?: ImportInto;
};

/**
 * The PowerPoint family the import reads (design/27 M9): decks, shows (.ppsx), templates (.potx) and
 * macro-enabled decks (.pptm), whose macro part is never read (`deckParts.ts` `SKIPPED_PART`).
 */
export const PPTX_EXTS: ReadonlySet<string> = new Set(['pptx', 'ppsx', 'potx', 'pptm']);
/** The compound-file signature of PowerPoint 97-2003 (.ppt, .pps, .pot). */
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ODP_MIME = 'application/vnd.oasis.opendocument.presentation';
/** What a volunteer does with a presentation the import cannot read. */
export const SAVE_AS_PPTX =
  'Open it in PowerPoint, Keynote or LibreOffice Impress and save it as .pptx, then import that file.';
/** An uploaded PDF of reference pictures (PowerPoint's own export of the deck, design/27 M9). */
export const MAX_REFERENCE_PDF_BYTES = 256 * 1024 * 1024;

/**
 * The `mimetype` an OpenDocument zip stores first and uncompressed (ODF 1.2 §3.3), from the upload's first
 * bytes; undefined for any other zip.
 */
function zipMimetype(b: Uint8Array): string | undefined {
  const u16 = (o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
  if (b[0] !== 0x50 || b[1] !== 0x4b || b[2] !== 3 || b[3] !== 4 || u16(8) !== 0) return undefined;
  const nameLen = u16(26);
  const extra = u16(28);
  const size = u16(18) + u16(20) * 65_536;
  if (nameLen !== 8 || size > 100) return undefined;
  const at = 30 + nameLen + extra;
  if (String.fromCharCode(...b.subarray(30, 38)) !== 'mimetype' || at + size > b.length) return undefined;
  return String.fromCharCode(...b.subarray(at, at + size));
}

/**
 * What `POST /import/document` does with an upload, from its first bytes and its name (design/27 M9): a PDF,
 * a PowerPoint of the OOXML family (a zip named .pptx, .ppsx, .potx or .pptm), or a refusal. PowerPoint
 * 97-2003 (compound file), OpenDocument (.odp) and Keynote (.key) files are refused with how to save them as
 * .pptx: converting them would hand an upload nothing can sanitise to an office suite (design/21).
 */
export function documentKind(
  head: Uint8Array,
  filename: string,
): { kind: 'pdf' | 'pptx' } | { refused: string } {
  const s = sniff(head);
  if (s?.kind === 'pdf') return { kind: 'pdf' };
  const ext = extOf(filename);
  if (CFB_MAGIC.every((x, i) => head[i] === x) || ext === 'ppt' || ext === 'pps' || ext === 'pot')
    return { refused: `PowerPoint 97-2003 files (.ppt, .pps) cannot be imported. ${SAVE_AS_PPTX}` };
  if (ext === 'odp' || (s?.kind === 'zip' && zipMimetype(head) === ODP_MIME))
    return { refused: `OpenDocument presentations (.odp) cannot be imported. ${SAVE_AS_PPTX}` };
  if (ext === 'key') return { refused: `Keynote presentations (.key) cannot be imported. ${SAVE_AS_PPTX}` };
  if (s?.kind === 'zip' && PPTX_EXTS.has(ext)) return { kind: 'pptx' };
  return { refused: 'Upload a PowerPoint file (.pptx, .ppsx, .potx, or .pptm) or a .pdf file.' };
}

/** `POST /import/document`'s form fields; an unknown value is refused (400), absent fields are defaults. */
export function documentImportForm(
  fields: Readonly<Record<string, string>>,
  retired: boolean = PPTX_PREVIEW_RETIRED,
): DocumentImportForm {
  const own = (k: string) => (Object.hasOwn(fields, k) ? fields[k] : undefined);
  const renderer = DocumentImportRenderer.safeParse(own('renderer') || 'native');
  if (!renderer.success) throw badRequest('renderer must be native, libreoffice or pptx-preview');
  // HD-6: retired, a 'pptx-preview' request (an old client's) is still accepted and imports natively.
  if (retired && renderer.data === 'pptx-preview') renderer.data = 'native';
  const options: PptxImportOptions = {};
  for (const key of ['extendBackgrounds', 'transitionSounds'] as const) {
    const v = own(key);
    if (v === undefined || v === '') continue;
    if (v === '1' || v === 'true' || v === 'on') options[key] = true;
    else if (v === '0' || v === 'false' || v === 'off') options[key] = false;
    else throw badRequest(`${key} must be 1 or 0`);
  }
  const into: ImportInto = {
    ...(own('folderId') ? { folderId: own('folderId')!.slice(0, 200) } : {}),
    ...(own('aside') === '1' ? { archived: true } : {}),
  };
  return { renderer: renderer.data, options, ...(Object.keys(into).length ? { into } : {}) };
}

import type { LiveView } from './liveview.ts';

export type { LiveView };

/** What the diagnostics export collects from the live side. */
export type LiveDiag = {
  journal: unknown[];
  health: Record<string, OutputHealthEntry>;
  sockets: number;
  seq: number;
  mode: string;
  playlist?: string;
  /** The live process's log lines (two-process mode only). */
  log?: string[];
  extra?: Record<string, unknown>;
};

/** Everything the library API needs. In one process it is the Hub; in the library process, libproc.ts. */
export type LibraryApiCtx = {
  cfg: HubConfig;
  lib: Library;
  auth: Auth;
  store: Store;
  jobs: JobQueue;
  media: MediaService;
  fonts: FontService;
  imports: ImportService;
  backups: Backups;
  log: Logger;
  ring: LogRing;
  /** The free-space floor of the data volume (diskfloor.ts): the routes that store a file ask it first. */
  disk: DiskFloor;
  /** Slide files: the heads and pages of pre-rendered slides (slidefiles.ts). */
  slideFiles: SlideFiles;
  /** The keys of pre-rendered slides, computed before a save (prerenderkeys.ts). */
  prerenderKeys: PrerenderKeys;
  /** The pictures of pre-rendered slides (prerenders.ts). */
  prerenders: PrerenderStore;
  live: LiveView;
  /** Close the sockets of an output whose token changed (the live process also notices on its own). */
  disconnectOutput(outputId: string, reason: string): void;
  /** The live side's journal and health for the diagnostics export; undefined when unreachable. */
  liveDiag(): Promise<LiveDiag | undefined>;
  /** Rooms were added or removed: the processes follow. Absent: this hub is one process and has one room. */
  roomsChanged?(): void;
  /** Extra fields for hub.json in the diagnostics export (process supervision state). */
  diagExtra?(): Record<string, unknown>;
};

/** Everything the live API needs. */
export type LiveApiCtx = {
  cfg: HubConfig;
  auth: Auth;
  live: LiveService;
  log: Logger;
  outputConfig(outputId: string): OutputConfigRes | undefined;
  /** Whether unauthenticated visitors may open browser-local Guest Decks (`settings.guests.enabled`). */
  guestsEnabled?(): boolean;
  /**
   * Which of these decks a person without Booth may see, for `/live/summary` (design/34 §6). Asked of the library, which
   * has the records; an empty list when it does not answer.
   */
  seenOf(v: Viewer, decks: readonly string[]): Promise<readonly string[]>;
  /** A computer runs a service of this room by itself, or does no longer (design/39 §8). */
  setAlone?(what: { playlistId?: string; name: string; at?: number } | undefined): void;
  /** The room this process is of, and what runs in every room, on a hub that may have several. */
  roomsNow?(): { here: string; live: readonly RoomLive[] };
  /** Extra fields for GET /health (process supervision state). */
  healthExtra?(): Record<string, unknown>;
};

type Ctx = LibraryApiCtx;

type Received = { path: string; hash: string; bytes: number; filename: string; fieldname: string };

/** A slide file part's body: 256 KiB of canonical JSON (`SLIDE_FILE_LIMITS.pageBytes`) and slack for whitespace. */
const SLIDE_PART_BODY_LIMIT = 256 * 1024 + 8 * 1024;

/** The wait a 503 asks for while LibreOffice is still being checked (`Retry-After`, s). */
const LIBREOFFICE_CHECKING_RETRY_S = 30;
/** The wait a 503 asks for while LibreOffice does not answer (`HubTools.recheck` probes it once a minute). */
const LIBREOFFICE_BROKEN_RETRY_S = 120;

/**
 * Refuse a request that needs LibreOffice when this hub cannot run it now (design/27 M9), once the caller
 * waited for the probes (`tools.settled()`): 501 `libreoffice_unavailable` with `absent` when it has none
 * ('absent', 'off'); 503 with a retry hint while it is still being checked after that wait (a slow cold
 * start) or does not answer ('broken': probed again in the background, `recheck`), since it may be there in a
 * minute.
 */
function needLibreOffice(tools: HubTools, absent: string): void {
  if (tools.has('libreoffice')) return;
  const state = tools.libreoffice().state;
  if (state === 'checking')
    throw new HttpError(
      503,
      'libreoffice_checking',
      'LibreOffice is still starting on this hub. Try again in a minute.',
      { retryAfterS: LIBREOFFICE_CHECKING_RETRY_S },
    );
  if (state === 'broken') {
    void tools.recheck();
    throw new HttpError(
      503,
      'libreoffice_not_answering',
      'LibreOffice does not answer on this hub. Try again in a few minutes.',
      { retryAfterS: LIBREOFFICE_BROKEN_RETRY_S },
    );
  }
  throw new HttpError(501, 'libreoffice_unavailable', absent);
}

/** Drain a multipart request: files go to uploads/ (hashed while streaming), fields are collected. */
/**
 * A file part read whole up to `limit` bytes; past it the rest of the part is read and discarded (the next
 * parts still arrive) and what was written removed: undefined. For an optional part the hub can do without
 * (`clientScene`), so a part too large never fails the upload.
 */
async function receiveOrDrop(
  hub: Ctx,
  stream: Readable,
  limit: number,
): Promise<{ path: string; hash: string; bytes: number } | undefined> {
  let n = 0;
  let over = false;
  const capped = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      n += chunk.length;
      if (n > limit) over = true;
      cb(null, over ? undefined : chunk);
    },
  });
  stream.on('error', (e) => capped.destroy(e));
  const r = await hub.store.receive(stream.pipe(capped), Number.MAX_SAFE_INTEGER);
  if (!over) return r;
  await rm(r.path, { force: true });
  return undefined;
}

/** A small body that arrives as a stream, whole; refused once it is larger than `limit`. */
async function readAll(body: Readable, limit: number): Promise<Buffer> {
  const parts: Buffer[] = [];
  let n = 0;
  for await (const part of body as AsyncIterable<Buffer>) {
    n += part.length;
    if (n > limit) throw new HttpError(413, 'too_large', 'That picture is too large.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export async function readMultipart(
  hub: Ctx,
  req: FastifyRequest,
  opts: { maxFiles?: number; limit?: number; optional?: Record<string, number> } = {},
): Promise<{ files: Received[]; fields: Record<string, string>; dropped: string[] }> {
  if (!req.isMultipart()) throw badRequest('Expected multipart/form-data');
  const files: Received[] = [];
  const fields: Record<string, string> = {};
  const dropped: string[] = [];
  try {
    for await (const part of req.parts()) {
      if (part.type === 'file') {
        const f = part as MultipartFile;
        if (files.length >= (opts.maxFiles ?? 50)) {
          f.file.resume();
          throw badRequest('Too many files');
        }
        const cap =
          opts.optional && Object.hasOwn(opts.optional, f.fieldname) ? opts.optional[f.fieldname] : undefined;
        if (cap !== undefined) {
          const kept = await receiveOrDrop(hub, f.file as Readable, cap);
          if (kept) files.push({ ...kept, filename: f.filename || 'upload', fieldname: f.fieldname });
          else dropped.push(f.fieldname);
          continue;
        }
        const r = await hub.store.receive(f.file as Readable, opts.limit ?? MAX_UPLOAD_BYTES);
        files.push({ ...r, filename: f.filename || 'upload', fieldname: f.fieldname });
      } else {
        fields[part.fieldname] = String((part as { value: unknown }).value ?? '');
      }
    }
    // The files took a while: whoever sent them may have lost their access meanwhile.
    req.askAgain();
  } catch (e) {
    await Promise.all(files.map((f) => rm(f.path, { force: true })));
    const err = e as { code?: string; statusCode?: number };
    if (err.code === 'FST_REQ_FILE_TOO_LARGE') throw tooLarge(MAX_UPLOAD_BYTES);
    throw e;
  }
  return { files, fields, dropped };
}

/** The largest outline file of a deck's shapes; a PowerPoint may be as large as any upload. */
const KEPT_JSON_MAX = 16 * 1024 * 1024;
/** Stores a file of a deck that was imported without the hub, and answers its name; the received one is gone. */
async function keepDeckFile(
  store: Store,
  f: { path: string; hash?: string; bytes?: number },
): Promise<string> {
  const zip = sniff(await readHead(f.path))?.ext === 'zip';
  try {
    if (!zip) {
      const { size } = await stat(f.path);
      const v: unknown = size <= KEPT_JSON_MAX ? JSON.parse(await readFile(f.path, 'utf8')) : undefined;
      if (!v || typeof v !== 'object') throw new Error('not one of these files');
    }
  } catch {
    await rm(f.path, { force: true });
    throw new HttpError(415, 'unsupported_file', 'Only a PowerPoint and the outlines of its shapes go here.');
  }
  const ref = await store.put(f.path, {
    ...(zip ? { ext: 'pptx', mime: PPTX_MIME } : { ext: 'json', mime: 'application/json' }),
    hash: f.hash,
    bytes: f.bytes,
  });
  return ref.hash;
}

/** What the caller may do in Booth; undefined: nothing (nobody, an output, a person with Decks only). */
function sessionRole(p: Principal | null): 'operate' | 'edit' | undefined {
  return p?.kind === 'session' && p.role !== 'decks' ? p.role : undefined;
}

/** A session below full (a phone): its whole-document saves are checked per field (capfields.ts). */
function isCapped(p: Principal | null): boolean {
  return p?.kind === 'session' && p.cap !== 'full';
}

/** What `PUT /presentations/:id` says to a save that changes the simple copy of a slide kept as a slide file. */
const STAND_IN_STALE_WORDS =
  'The simple copy of a detailed slide was changed beside its full copy; reload the presentation. The shapes of a detailed slide cannot be edited; its notes and timing can.';

/** `POST /presentations/:id/editing` (design/31 W4). */
const EditingId = z.string().min(1).max(100);
const EditingBody = z
  .object({
    client: EditingId,
    name: z.string().max(40).default(''),
    holds: EditingId.nullable(),
    take: z.boolean().optional(),
    ask: EditingId.optional(),
    handTo: EditingId.optional(),
    decline: EditingId.optional(),
    leave: z.boolean().optional(),
    was: EditingId.optional(),
  })
  .strict();

/** Comments and links of a deck (design/31 W11). */
const CommentBody = z
  .object({
    slideId: EditingId,
    replyTo: EditingId.optional(),
    name: z.string().max(100).default(''),
    text: z.string().max(4000),
  })
  .strict();
const LinkBody = z
  .object({
    can: z.enum(['view', 'comment', 'edit']),
    notes: z.boolean(),
    days: z.number().int().min(1).max(LINK_DAYS_MAX),
  })
  .strict();
const DropoffCreateBody = z
  .object({
    title: z.string().trim().min(1).max(120),
    days: z.number().int().min(1).max(DROPOFF_DAYS_MAX).optional(),
    targetBooth: z.boolean().optional(),
    folderId: z.string().max(200).optional(),
  })
  .strict();
const DropoffSubmitBody = z
  .object({
    guestName: z.string().trim().min(1).max(60),
    title: z.string().trim().min(1).max(160),
    sections: Presentation.shape.sections,
    receipt: z.string().max(120).optional(),
    pictures: z
      .array(
        z
          .object({
            id: z.string().min(1).max(200),
            hash: z.string().regex(/^[0-9a-f]{64}$/),
            name: z.string().max(300),
          })
          .strict(),
      )
      .max(PICTURES_MAX)
      .optional(),
  })
  .strict();
/** Where a piece of a guest's picture goes, and how long all of it is. */
const PicturePieceQuery = z.object({
  offset: z.coerce.number().int().min(0),
  bytes: z.coerce.number().int().min(1),
});
const GuestSlidePatchBody = z
  .object({
    guestName: z.string().trim().max(60).optional(),
    objects: Slide.shape.objects.optional(),
    notes: z.string().max(20_000).optional(),
    /** The version of the deck the page was shown. */
    rev: z.number().int().optional(),
  })
  .strict();
const PairCreateBody = z
  .object({
    notes: z.boolean().optional(),
  })
  .strict();
const PairClaimBody = z
  .object({
    code: z.string().trim().min(6).max(12),
  })
  .strict();
const GUEST_SUBMIT_BODY_LIMIT = 512 * 1024;

/** Throw the per-field refusal for a capped session's save, if any. */
function refuseFields(req: FastifyRequest, check: () => FieldRefusal | undefined): void {
  if (!isCapped(req.principal)) return;
  const r = check();
  if (r) throw fieldRefusalError(r);
}

/**
 * GET /live/summary: the venue's service as an edit-profile device needs it (design/15 "iPad editing"): no
 * tokens, no full state. `locked`: the decks the service shows a version of (LiveService.locks); they can be edited. The output is
 * validated so a change to the live state can never leak more than the contract says. `label`: the live cue's
 * label (slide text), for full sessions only (the iPad's chip); a phone never gets it (design/28 §10 item 9).
 * `playlist: false`: without the playlist's id and name either, for someone who may not open Booth (design/34 §6).
 */
export function liveSummary(
  state: LiveState,
  locked: Iterable<string>,
  opts: { label: boolean; playlist?: boolean; started?: LiveSummaryRes['started'] } = { label: true },
): LiveSummaryRes {
  const r = state.mode === 'live' ? state.resolved : undefined;
  const cue = r && state.live !== undefined ? state.cues[state.live] : undefined;
  return LiveSummaryRes.parse({
    seq: state.seq,
    mode: r ? 'live' : 'idle',
    ...(r && opts.playlist !== false ? { playlistId: r.playlist.id, playlistName: r.playlist.name } : {}),
    ...(opts.label && cue?.label ? { liveLabel: cue.label.slice(0, 1000) } : {}),
    lockedPresentationIds: r ? [...locked] : [],
    ...(r && opts.started ? { started: opts.started } : {}),
  });
}

/** The caps this hub grants (`AuthMeRes.caps`). */
export const SESSION_CAPS = SessionCap.options;

/**
 * A route of the API: its access role and the lowest session cap it accepts (design/28 §3.2; both checked in
 * http.ts, the process does not start without them). With `paced` (the library API only), a capped session's
 * request runs inside the paced scope (reqctx.ts), so every heavy job it queues waits while a service is live.
 * The live process's routes never enter it: the first `AsyncLocalStorage.run` turns on promise tracking for the
 * whole process for good (Node 22), which slowed a GO and its read by about 2x once a phone polled
 * /live/summary (review of P0, measured), and the live process queues no jobs.
 */
export function routeFn(app: FastifyInstance, opts: { paced: boolean }) {
  return (
    method: HTTPMethods | HTTPMethods[],
    url: string,
    access: Access,
    cap: SessionCap,
    guard: Guard,
    handler: RouteHandlerMethod,
    extra: { bodyLimit?: number; onRequest?: () => Promise<void> } = {},
  ) =>
    app.route({
      method,
      url: API_PREFIX + url,
      config: { access, cap, guard },
      ...(extra.bodyLimit !== undefined ? { bodyLimit: extra.bodyLimit } : {}),
      ...(extra.onRequest ? { onRequest: extra.onRequest } : {}),
      handler: opts.paced
        ? function (req, reply) {
            const p = req.principal;
            const run = () =>
              p?.kind === 'session' && p.cap !== 'full'
                ? pacedScope.run(true, () => handler.call(this, req, reply))
                : handler.call(this, req, reply);
            // Whose the things this request makes are (design/34 §4.2): on a hub without accounts everything is the
            // church's, and no scope is entered.
            return req.viewer.kind === 'all' ? run() : makerScope.run(makerFor(req), run);
          }
        : handler,
    });
}

/**
 * Whose what this request makes is. `?place=` (`mine`, `booth` or a team's id) says where it is made, for a page of Decks
 * that shows a place (design/35 §6); somebody who is not in it cannot make things for it.
 */
function makerFor(req: FastifyRequest): Maker {
  const plain = makerOf(req.principal, appOf(req));
  const place = req.method === 'POST' ? (req.query as Record<string, unknown> | undefined)?.place : undefined;
  if (typeof place !== 'string' || !place || place === 'mine') return plain;
  const v = req.viewer;
  if (place === 'booth') {
    if (!worksInBooth(v)) throw forbidden('Only somebody who works in Booth can make things there.');
    return { owner: null, booth: true, everyone: false };
  }
  if (v.kind !== 'person' || !v.decks || !v.teams.includes(place))
    throw forbidden('Only somebody in this team can make things there.');
  return { owner: teamOwner(place), booth: false, everyone: false };
}

export const roomIds = (lib: Pick<Library, 'rooms'>): string[] => {
  const ids = lib.rooms().map((r) => r.id);
  return ids.length ? ids : [MAIN_ROOM];
};
/** The room a request is for; refused when it names one that is gone. */
export function roomFor(lib: Pick<Library, 'rooms'>, req: IncomingMessage): string {
  const room = roomOf(req, roomIds(lib));
  if (room === undefined) throw noRoom();
  return room;
}

/** Which app a request says it is from (`HEADER_APP`); it opens nothing, it only narrows (design/34 §4.4). */
export function appOf(req: FastifyRequest): OrdoApp | undefined {
  return OrdoApp.safeParse(req.headers[HEADER_APP]).data;
}

/**
 * The routes the service depends on at 10:00 on Sunday (design/25): served by the live process, so a
 * library-process failure cannot stop a GO, an output reconnect or a manifest fetch.
 */
export function registerLiveApi(app: FastifyInstance, ctx: LiveApiCtx): void {
  const { auth, live, cfg } = ctx;
  const route = routeFn(app, { paced: false });
  route('GET', '/auth/me', 'public', 'view', 'none', async (req, reply): Promise<AuthMeRes> => {
    const p = req.principal;
    return {
      role: p?.role === 'decks' ? null : (p?.role ?? null),
      setupRequired: auth.setupRequired(),
      version: APP_VERSION,
      domain: cfg.domain,
      // A capped session's cap; the caps this hub grants, signed in or not (a client sends `cap` only to a hub
      // that lists it: an older hub refuses the key).
      ...(p?.kind === 'session' && p.cap !== 'full' ? { cap: p.cap } : {}),
      caps: [...SESSION_CAPS],
      ...(ctx.guestsEnabled?.() ? { guestDecks: true } : {}),
      ...(cfg.castAppId ? { cast: cfg.castAppId } : {}),
      ...(cfg.accounts.on ? whoAsks(req, reply) : {}),
    };
  });
  /** What a hub with accounts adds: how one may sign in here, the person signed in, and the booth computer this is. */
  const whoAsks = (req: FastifyRequest, reply: FastifyReply): Partial<AuthMeRes> => {
    const p = req.principal?.kind === 'session' ? req.principal : undefined;
    let here: ReturnType<typeof whereFrom> | undefined;
    try {
      here = whereFrom(auth, cfg, req);
      if (here.booth) seenBooth(auth, req, reply, here.booth);
    } catch (e) {
      // ordo.db cannot be read for a moment: the PIN is offered, and typing it says what is wrong.
      ctx.log.warn({ err: (e as Error).message }, 'booth computers unreadable');
    }
    return {
      accounts: { google: !!cfg.accounts.google, pinHere: here?.pinCounts ?? true },
      ...(p?.person && p.until !== undefined
        ? { person: { ...p.person, until: new Date(p.until).toISOString(), keep: p.keep === true } }
        : {}),
      ...(here?.booth ? { boothComputer: meBooth(here.booth) } : {}),
    };
  };
  registerSignIn(route, ctx);
  route('GET', '/output/config', 'token', 'full', 'none', async (req): Promise<OutputConfigRes> => {
    const p = req.principal;
    if (p?.kind !== 'token') throw unauthorized();
    const res = ctx.outputConfig(p.outputId);
    if (!res) throw unauthorized();
    return res;
  });
  route('GET', '/live', 'live', 'full', 'booth', async () => ({ seq: live.state.seq, state: live.state }));
  // `edit` admits both session roles (an operate session satisfies it too); never output tokens.
  const startedFor = (req: FastifyRequest): LiveSummaryRes['started'] => {
    const s = live.aside.started;
    if (!s || s.playlistId !== live.state.resolved?.playlist.id) return undefined;
    const me = whoOf(req.principal, req.ip);
    const by = s.who?.booth?.name ?? s.who?.person;
    return {
      id: s.id,
      ...(s.at === undefined ? {} : { at: s.at }),
      ...(by ? { by: by.slice(0, 200) } : {}),
      here: !!s.who && (s.who.booth ? s.who.booth.id === me.booth?.id : s.who.session === me.session),
    };
  };
  route('GET', '/live/summary', 'decks', 'view', 'filtered', async (req): Promise<LiveSummaryRes> => {
    const locked = live.locks().presentations;
    if (mayBooth(req.viewer)) {
      const full = !isCapped(req.principal);
      return liveSummary(live.state, locked, { label: full, started: full ? startedFor(req) : undefined });
    }
    // Someone without Booth learns that a service runs and which of the decks they see are held by it, no more.
    const state = live.state;
    const seen = new Set(locked.size ? await ctx.seenOf(req.viewer, [...locked]) : []);
    return liveSummary(
      state,
      [...locked].filter((id) => seen.has(id)),
      { label: false, playlist: false },
    );
  });
  route('GET', '/cache/manifest', 'live', 'full', 'booth', async (): Promise<ManifestRes> => {
    const r = live.state.mode === 'live' ? live.state.resolved : undefined;
    return r ? { manifestId: r.manifestId, files: r.files, resolved: r } : null;
  });
  const submit = async (req: FastifyRequest, cmd: unknown, id: string | undefined) => {
    const c = validate(LiveCommand, cmd, 'event');
    try {
      return {
        seq: await live.submitQueued(c as never, { role: 'operate', id, who: whoOf(req.principal, req.ip) }),
      };
    } catch (e) {
      if (e instanceof LiveRejection) throw new HttpError(409, 'rejected', e.message);
      throw e;
    }
  };
  // Going live prepared beside the running service (design/29 M8): fetched and checked off the GO path.
  route('POST', LIVE_PREPARE_PATH, 'operate', 'full', 'booth', async (req): Promise<LivePrepareRes> => {
    const b = validate(LivePrepareReq, req.body);
    return live.prepareWait(b.playlistId, { saved: b.saved, seen: b.seen, waitMs: LIVE_PREPARE_WAIT_MS });
  });
  route('POST', '/live/events', 'operate', 'full', 'booth', async (req) => {
    const body = (req.body ?? {}) as { event?: unknown };
    if (body && typeof body === 'object' && 'event' in body) {
      const b = validate(LiveEventsBody, body);
      return submit(req, b.event, b.id);
    }
    return submit(req, body, undefined);
  });
  route('POST', '/live/alone', 'operate', 'full', 'booth', async (req) => {
    const { name, ...b } = validate(AloneBody, req.body ?? {});
    ctx.setAlone?.(name === undefined ? undefined : { ...b, name });
    return { ok: true };
  });
  route('POST', '/actions', 'operate', 'full', 'booth', async (req) => {
    const a = validate(ActionBody, req.body);
    const ev = actionToEvent(live.state, a, live.now() + 33, {
      messagePresets: live.messagePresets(),
      newId,
    });
    if (!ev) return { seq: live.state.seq, ignored: true };
    return submit(req, ev, `action:${a.id}`);
  });
  route('GET', '/health', 'public', 'view', 'none', async () => ({
    ok: true,
    version: APP_VERSION,
    uptimeS: Math.round(process.uptime()),
    seq: live.state.seq,
    mode: live.state.mode,
    // Whether the hub makes use of pictures of heavy slides ('on' | 'off': a state, no tool and no version).
    prerender: ctx.cfg.prerender.on ? 'on' : 'off',
    // ADR 0019: false while the live state could not be saved (the disk is full) and the service runs in memory.
    liveSaved: live.storage().ok,
    ...ctx.healthExtra?.(),
  }));
}

/** Unknown API paths are JSON 404s, never the SPA. Registered once, by whichever process owns the API. */
export function registerApiNotFound(app: FastifyInstance): void {
  const unknown = async () => {
    throw notFound('Unknown API route');
  };
  routeFn(app, { paced: false })(
    ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    '/*',
    'public',
    'view',
    'none',
    unknown,
    // Said before the body is read: a stranger could hold requests open here otherwise (proxy.ts).
    { onRequest: unknown },
  );
}

/** The library API: everything except the live routes. Served by the library process. */
export function registerLibraryApi(app: FastifyInstance, hub: Ctx): void {
  const { lib, auth, live, cfg } = hub;
  const route = routeFn(app, { paced: true });

  /**
   * A change made while its computer was away from the hub (`x-ordo-change`) to what was deleted here since: whoever made it
   * is asked, and brings it back with a POST (design/42 step 9). Any other save goes on making it again.
   */
  const askedOf = (req: FastifyRequest, rev: number | undefined, what: string): void => {
    if (rev === undefined && changeOf(req)) throw notFound(what);
  };

  /**
   * Who saved: a signed-in person by their account's name (never one they typed), else the name typed in Decks
   * (design/31 W4), if any, with the booth computer it was typed on; and the session.
   */
  const by = (req: FastifyRequest) => {
    const p = req.principal?.kind === 'session' ? req.principal : undefined;
    const who = `${p?.role ?? 'system'}@${req.ip}`;
    const q = (req.query as Record<string, unknown> | undefined)?.by;
    // Control characters and brackets out: the name can never read as one of the hub's own savers.
    const plain = (v: unknown) =>
      typeof v === 'string'
        ? v
            .replace(/[^\p{L}\p{N} .,'’-]/gu, '')
            .trim()
            .slice(0, 40)
        : '';
    // Which of the church's booths, where it has more than one (design/39 step 3).
    const at = (p?.person ? [] : lib.rooms()).find((r) => r.id === roomFor(lib, req.raw))?.name;
    const name = p?.person
      ? plain(p.person.name)
      : [plain(q), p?.booth && (plain(p.booth.name) || 'Booth computer'), plain(at)]
          .filter(Boolean)
          .join(', ');
    return savedByOf(name, who, !!p && p.cap !== 'full');
  };
  // What a computer did while the hub was away comes with an id for each change, and is taken once (design/42 §5).
  const taken = new TakenChanges(lib.db);
  const changeOf = (req: FastifyRequest): string | undefined => {
    const id = req.headers[HEADER_CHANGE];
    return typeof id === 'string' && /^[\w-]{8,64}$/.test(id) ? id : undefined;
  };
  /** What this change made here when it was sent before; one that has been deleted since is gone. */
  const takenBefore = (req: FastifyRequest, kind: TakenKind): string | undefined => {
    const id = taken.entity(kind, changeOf(req));
    if (id === undefined) return undefined;
    if (kind === 'playlist') lib.playlists.mustExist(id);
    else {
      (kind === 'media' ? lib.media : lib.presentations).mustExist(id);
      lib.access.need(req.viewer, kind, id, 'view');
    }
    return id;
  };
  const atLeast = (req: FastifyRequest): number | undefined => {
    const n = Number((req.query as Record<string, unknown>).atLeast);
    return changeOf(req) && Number.isInteger(n) && n > 0 && n < 1_000_000_000 ? n : undefined;
  };
  /** What somebody at the retreat wants back comes out of the trash, with its owner and its versions; theirs is the next one. */
  const fromTrash = (req: FastifyRequest, kind: TakenKind, id: string): boolean =>
    !!changeOf(req) && trash.back(req, kind, id);
  /** A media item that was made while the hub was away keeps its id: decks and playlists name it. */
  const ownId = (req: FastifyRequest, id: string | undefined) => {
    if (!id || !changeOf(req)) return {};
    fromTrash(req, 'media', id);
    if (lib.media.has(id)) throw conflict('This media item already exists');
    checkNewId(lib, req.viewer, 'media', id);
    return { id, inserted: (m: Media) => taken.add('media', changeOf(req), m.id) };
  };
  const drafts = new Drafts(lib);
  drafts.prune();
  const editing = new Editing();
  const sharing = new Sharing(lib);
  const guestPictures = new GuestPictures(lib, hub.store);
  const dropoffs = new Dropoffs(lib, undefined, guestPictures);
  const sweepPictures = () =>
    void guestPictures.sweep().catch((err) => hub.log.warn({ err }, "guests' pictures were not cleared"));
  sweepPictures();
  const pairing = pairingOf(lib, sharing);
  const casting = new Casting(lib);
  const trash = new Trash(hub);
  const mediaHistory = new MediaHistory(lib.db);
  const bible = new Bible(lib);
  /**
   * A slide kept as a slide file (import-files, Q54) keeps its simple copy as it is beside its file: the picture and the
   * key come from the FILE, so a changed copy would leave both as they were while the screens drew something else. A
   * save that changes one answers 409 `stand_in_stale` (its notes, timing and the other slides stay savable). The stored
   * presentation is read only for a save that holds such a slide (one of another rev has had its 409 by then): an
   * ordinary presentation costs no parse.
   */
  const refuseStaleStandIns = (id: string, p: Presentation) => {
    if (!hasFileForm(p)) return;
    const stored = lib.presentations.get(id);
    if (!stored) return;
    const stale = staleStandIns(stored, p);
    if (stale.length)
      throw new HttpError(409, 'stand_in_stale', STAND_IN_STALE_WORDS, {
        slides: stale.slice(0, 20).map((s) => s.slideId),
      });
  };
  /**
   * What a deck is once an older version is back. One that was a song then stays slides unless whoever brings it back may
   * make it a song (`checkSong`): as a song it would be gone from the lists of everyone it is shared with in Decks.
   */
  const kindBack = (req: FastifyRequest, id: string, rev: number): Presentation['kind'] => {
    const { kind } = lib.revision(id, rev);
    if (kind !== 'song' || lib.presentations.must(id).kind === 'song') return kind;
    try {
      checkSong(lib, req.viewer, id);
      return kind;
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      return 'slides';
    }
  };
  /**
   * A running service keeps the files it shows (services.ts). For the moment between Go live and the library hearing of
   * it, a clip of its is not touched.
   */
  const assertPinned = (id: string) => {
    if (!live.locks().media.has(id)) return;
    const m = lib.media.get(id);
    if (m && !lib.services.pinsFile(m.original.hash))
      throw locked('A service with this file just started. Try again in a moment.');
  };
  const params = (req: FastifyRequest) => req.params as Record<string, string>;
  /** Of a list, what whoever asks may see in the app they ask from (design/34 §6). */
  const mine = <T extends { id: string }>(req: FastifyRequest, kind: OwnedKind, all: T[]): T[] => {
    const seen = lib.access.visible(req.viewer, kind, appOf(req));
    return seen ? all.filter((x) => seen.has(x.id)) : all;
  };
  /**
   * B4 (deepen round 2, s-1): a save that converts a deck to a song (Convert to song splits its sections) remaps every
   * playlist item's per-service section order (`sections`) that names a split section to its parts
   * (`sectionSplits`, read from the stored and the saved presentation: nothing new is stored), so that service shows
   * the same slides in the same order. Run inside the save's transaction; returns the playlists changed. A running service
   * has a copy of its own. Off: nothing.
   */
  const remapServiceSections = (before: Presentation | undefined, after: Presentation): Playlist[] => {
    if (!(hub.cfg.songTools ?? SONG_TOOLS_ON) || before?.kind !== 'slides' || after.kind !== 'song')
      return [];
    const splits = sectionSplits(before, after);
    if (!splits.size) return [];
    const out: Playlist[] = [];
    for (const pl of lib.playlists.list()) {
      let changed = false;
      const items = pl.items.map((it) => {
        const now = mapDecks(it, (d) => {
          if (d.presentationId !== after.id || !d.sections) return d;
          const sections = remapSectionIds(d.sections, splits);
          return sections === d.sections ? d : { ...d, sections };
        })!;
        if (now !== it) changed = true;
        return now;
      });
      if (changed) out.push(lib.playlists.update(pl.id, { ...pl, items }, pl.rev));
    }
    return out;
  };
  /**
   * The first statement of every route that stores a user's file (design/29 A25, W44): 507 while the data volume
   * has less room than the floor, before anything is streamed to uploads/. The request's Content-Length is the
   * size it declares (0 when unknown).
   */
  const room = (req: FastifyRequest) => hub.disk.assertRoom(Number(req.headers['content-length']) || 0);
  /**
   * `GET /capabilities` and the diagnostics file: the tools' answer plus the hub's switch for pictures of heavy slides
   * (ORDO_PRERENDER, config: `state` is what operators are told, `setting` what was set).
   */
  const capabilitiesAnswer = (): HubCapabilities => ({
    ...hub.imports.tools.capabilities(),
    prerender: {
      state: hub.cfg.prerender.on ? 'on' : 'off',
      setting: hub.cfg.prerender.setting,
      // B2: the hub's effective ORDO_PRERENDER_MOVING (under ORDO_PRERENDER): the browser parse lifts the anchors only then.
      moving: movingOn(hub.cfg) ? 'on' : 'off',
    },
    // C4: whether this hub decodes a deck's embedded faces, and wants the browser parse to decode them too.
    embeddedFonts: { hub: hub.cfg.embeddedFonts?.on === true, browser: browserFontsOn(hub.cfg) },
    fontMatches: true,
  });

  // ---------------- auth ----------------
  route(
    'POST',
    '/auth/setup',
    'public',
    'full',
    'none',
    async (req, reply) => {
      if (!auth.setupRequired()) throw new HttpError(409, 'already_setup', 'PINs are already set.');
      auth.checkRate(req.ip);
      const b = validate(SetupBody, req.body);
      const o = { ua: req.headers['user-agent'] ?? '', remember: false, device: req.cookies[DEVICE_COOKIE] };
      const s = await auth.setup(b.operatePin, b.editPin, () => auth.openSession('operate', o));
      hub.log.warn({ ip: req.ip }, 'first-run setup: PINs set');
      setCookies(req, reply, s.cookies);
      return { role: 'operate' };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );

  route('PUT', '/auth/pins', 'operate', 'full', 'none', async (req) => {
    const b = validate(PinsBody, req.body);
    const keep = req.principal?.kind === 'session' ? req.principal.sessionId : undefined;
    if (b.operatePin) await auth.changePin('operate', b.operatePin, keep);
    if (b.editPin) {
      await auth.changePin('edit', b.editPin, keep);
      // As it ends every phone: links to a deck are doors the edit PIN opened (ADR 0022).
      sharing.endAllLinks();
      pairing.endOfPins();
    }
    const about = [b.operatePin && 'booth PIN', b.editPin && 'edit PIN'].filter(Boolean).join(' and ');
    if (about) logLater(auth, cfg, { by: req.principal, what: 'pin_changed', about, ip: req.ip });
    return { ok: true };
  });

  // ---------------- library ----------------
  // `?since=<seq>` answers with deltas when the change log still covers that seq, else the full snapshot.
  route('GET', '/library/snapshot', 'decks', 'view', 'filtered', async (req) => {
    const opts = {
      withTokens: sessionRole(req.principal) === 'operate',
      viewer: req.viewer,
      app: appOf(req),
      room: roomFor(lib, req.raw),
    };
    const since = (req.query as Record<string, unknown>).since;
    if (typeof since === 'string' && since !== '') {
      const n = Number(since);
      if (!Number.isInteger(n) || n < 0) throw badRequest('since must be a non-negative integer');
      const delta = lib.changesSince(n, opts);
      if (delta) return delta;
    }
    return lib.snapshot(opts);
  });

  // presentations
  route('GET', '/presentations', 'decks', 'view', 'filtered', async (req) =>
    mine(req, 'presentation', lib.presentations.list()).map((p) => lib.forReader(req.viewer, p)),
  );
  route('GET', '/presentations/:id', 'decks', 'view', { of: 'presentation', need: 'view' }, async (req) =>
    lib.forReader(req.viewer, lib.presentations.must(params(req).id!)),
  );
  route('POST', '/presentations', 'decks', 'light', 'filtered', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = validate(PresentationBody, { ...body, id: body.id || newId(), rev: 1 });
    const copyOf = (req.query as Record<string, unknown>).copyOf;
    const again = takenBefore(req, 'presentation');
    if (again) return lib.presentations.must(again);
    const back = fromTrash(req, 'presentation', p.id);
    const check = () => {
      const v = req.viewer;
      if (!back) {
        if (lib.presentations.has(p.id)) throw conflict('This presentation already exists');
        checkNewId(lib, v, 'presentation', p.id);
      }
      refuseFields(req, () => presentationRefusal(undefined, p));
      if (typeof copyOf === 'string' && copyOf) lib.access.need(v, 'presentation', copyOf, 'view');
      // A copy names its source's folder without anybody having chosen it: one that is gone, or not theirs to add to, is left
      // out, and any other is refused as ever.
      if (
        p.folderId &&
        v.kind !== 'all' &&
        typeof copyOf === 'string' &&
        p.folderId === lib.access.folderOf('presentation', copyOf) &&
        !lib.access.mayAdd(v, p.folderId)
      )
        delete p.folderId;
      if (p.folderId) lib.access.needFolder(v, p.folderId);
      if (p.kind === 'song') checkSong(lib, v);
      checkNames(lib, v, p);
    };
    check();
    // A duplicate (`?copyOf=<id>`, B3): the source's deck-embedded faces are the copy's too (same files). They are
    // copied before the keys are made, so the copy's first keys already count them (never a library-only key that
    // the keys job would only replace later); a save that then fails takes them away again.
    if (typeof copyOf === 'string' && copyOf && copyOf !== p.id) hub.fonts.copyScoped(copyOf, p.id);
    let saved: Presentation;
    try {
      const keys = await hub.prerenderKeys.keysFor(p);
      // The keys may have waited for the CPU pool: a folder's share, a picture's deck or the id may be gone by now.
      if (req.askAgain()) check();
      const save = () =>
        writeTx(lib.db, () => {
          const made = lib.savePresentation(p, {
            create: !back,
            by: by(req),
            keys,
            atLeast: atLeast(req),
          });
          taken.add('presentation', changeOf(req), made.id);
          return made;
        });
      saved = p.kind === 'song' ? asBooth(req.viewer, save) : save();
    } catch (e) {
      if (!lib.presentations.get(p.id)) await hub.fonts.dropScoped(p.id);
      throw e;
    }
    lib.emit([{ kind: 'presentation', id: saved.id, rev: saved.rev, entity: saved }]);
    if (changeOf(req)) improve(saved, by(req));
    return reply.code(201).send(saved);
  });
  /** A PowerPoint imported without the hub: what ordo could not draw there, the hub's tools draw on slides nobody edited. */
  const improve = (p: Presentation, who: string) => {
    const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
    if (!fileId || !lib.getFile(fileId)) return;
    hub.fonts.queueDeckFonts(p.id, fileId);
    const slideIds = p.sections
      .flatMap((s) => s.slides)
      .filter((s) => s.pptx?.missing?.length)
      .map((s) => s.id);
    if (slideIds.length) hub.imports.pptx.queueReimport(p.id, fileId, { slideIds }, who);
  };
  route('PUT', '/presentations/:id', 'decks', 'light', { of: 'presentation', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.rev !== 'number') throw badRequest('rev is required');
    const p = validate(PresentationBody, { ...body, id });
    const rev = body.rev;
    if (takenBefore(req, 'presentation') === id) return lib.presentations.must(id);
    // What this save changes is only known against the version it was made from. Any other one, a later one too, answers
    // its 409 here, before the checks it could not have (the client merges and saves again, and is checked then).
    const check = () => {
      const now = lib.presentations.rev(id);
      askedOf(req, now, 'This deck');
      if (now !== undefined && now !== rev) {
        // Without accounts, slide files the hub does not have were always asked for first.
        if (req.viewer.kind === 'all') lib.withSlideFiles(p);
        throw changedSince(lib.presentations.must(id));
      }
      refuseFields(req, () => presentationRefusal(lib.presentations.get(id), p));
      refuseStaleStandIns(id, p);
      checkDeckChange(lib, req.viewer, id, p);
      checkNames(lib, req.viewer, p, id);
    };
    check();
    // B2 (plan 4.2.4): the inline records of slides that carry one, and of their reveal siblings, planned again with the
    // hub's answer, so an edit never leaves a stale live set; off, the body as sent.
    const planned = replanOnSave(p, { moving: movingOn(hub.cfg), isMotion: mediaMotion(lib) });
    const keys = await hub.prerenderKeys.keysFor(planned);
    const { saved, playlists } = writeTx(lib.db, () => {
      // The keys may have waited for the CPU pool. Checked again if anything was written meanwhile, in one step with the
      // save: another save, the end of a share, somebody's folder.
      if (req.askAgain()) check();
      const before = lib.presentations.get(id);
      const auto = (req.query as Record<string, unknown>).auto === '1';
      const saved = lib.savePresentation(planned, {
        expectedRev: rev,
        by: by(req),
        keys,
        auto,
        atLeast: atLeast(req),
      });
      taken.add('presentation', changeOf(req), id);
      if (lib.access.on) noteMove(lib, req, { kind: 'presentation', id }, before?.folderId, saved.folderId);
      // Done on a phone (design/28 §17.4): the draft this save puts in goes with it, or both stay as they were.
      const put = Number((req.query as Record<string, unknown>).draft);
      if (put > 0 && req.viewer.kind === 'person') drafts.drop(req.viewer.id, id, put);
      return { saved, playlists: remapServiceSections(before, saved) };
    });
    lib.emit([
      { kind: 'presentation', id, rev: saved.rev, entity: saved },
      ...playlists.map((pl) => ({ kind: 'playlist' as const, id: pl.id, rev: pl.rev, entity: pl })),
    ]);
    // Slides of a native PowerPoint import still waiting for LibreOffice get their follow-up back.
    hub.imports.pptx.followUp(saved);
    return saved;
  });
  // A person's changes that are not in the deck yet (design/28 §17.4, ADR 0030): theirs alone, kept while the deck is
  // live too, since a draft never touches it.
  const draftBy = (req: FastifyRequest): string => {
    if (req.viewer.kind === 'person') return req.viewer.id;
    throw new HttpError(
      403,
      DRAFT_CODES.nobody,
      'Without an account, a draft stays on the device it was made on.',
    );
  };
  route('GET', '/drafts', 'decks', 'view', 'filtered', async (req) => drafts.list(req.viewer));
  route(
    'GET',
    '/presentations/:id/draft',
    'decks',
    'light',
    { of: 'presentation', need: 'view' },
    async (req): Promise<DeckDraftRes> => {
      const id = params(req).id!;
      lib.presentations.mustExist(id);
      const draft = req.viewer.kind === 'person' ? drafts.get(req.viewer.id, id) : undefined;
      return draft ? { draft } : {};
    },
  );
  route(
    'PUT',
    '/presentations/:id/draft',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const id = params(req).id!;
      const who = draftBy(req);
      lib.presentations.mustExist(id);
      const body = validate(DraftBody, req.body);
      const draft = validate(PresentationBody, { ...(body.draft as object), id });
      const sent =
        body.base && validate(PresentationBody, { ...(body.base as object), id, rev: body.baseRev });
      const base = drafts.base(who, id, body.baseRev) ?? (sent && JSON.stringify(sent));
      if (!base)
        throw new HttpError(409, DRAFT_CODES.base, 'The version this draft was made from is no longer kept.');
      refuseFields(req, () => presentationRefusal(JSON.parse(base) as Presentation, draft));
      checkNames(lib, req.viewer, draft, id);
      const { baseRev, draftRev, slideId } = body;
      return drafts.put(who, id, { baseRev, draftRev, slideId, draft }, base);
    },
  );
  // Theirs to drop whatever became of the deck, so the answer is the same for one that is not there.
  route('DELETE', '/presentations/:id/draft', 'decks', 'light', 'filtered', async (req, reply) => {
    const rev = Number((req.query as Record<string, unknown>).rev);
    if (req.viewer.kind === 'person') drafts.drop(req.viewer.id, params(req).id!, rev > 0 ? rev : undefined);
    return reply.code(204).send();
  });
  // Slides of deck `from` joined this one (Decks): the faces `from`'s file brought along come with them.
  route(
    'POST',
    '/presentations/:id/fonts-from',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const id = params(req).id!;
      const { from } = validate(z.object({ from: z.string().min(1).max(200) }).strict(), req.body);
      lib.presentations.mustExist(id);
      lib.access.need(req.viewer, 'presentation', from, 'view');
      lib.presentations.mustExist(from);
      return { faces: from === id ? 0 : hub.fonts.copyScoped(from, id, true) };
    },
  );
  // Slide locks (design/31 W4): who is in the deck and which slide each holds; every open editor asks every few seconds.
  route(
    'POST',
    '/presentations/:id/editing',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const b = validate(EditingBody, req.body);
      lib.presentations.mustExist(params(req).id!);
      // The others in the deck see who it is: a person by their account's name.
      const id = params(req).id!;
      return editing.handle(id, { ...b, name: nameOf(req) ?? b.name }, userOf(req) ?? null, (who) => {
        const v: Viewer | undefined =
          req.viewer.kind === 'all' ? req.viewer : who ? lib.access.person(who) : { kind: 'pin' };
        return !!v && lib.access.may(v, 'presentation', id, 'edit');
      });
    },
  );
  /** A signed-in person's name; undefined: a PIN session, which says a name itself. */
  const nameOf = (req: FastifyRequest) =>
    req.principal?.kind === 'session' ? req.principal.person?.name : undefined;
  const userOf = (req: FastifyRequest) => (req.viewer.kind === 'person' ? req.viewer.id : undefined);
  /** The deck's comments, like its notes, are not for someone who only looks at Booth. */
  const looks = (req: FastifyRequest) =>
    onlyLooks(req.viewer, lib.access.grants('presentation', params(req).id!));
  // Comments (design/31 W11): beside the deck, never a save of it.
  const deckOf = (req: FastifyRequest) => {
    const id = params(req).id!;
    lib.presentations.mustExist(id);
    return id;
  };
  route(
    'GET',
    '/presentations/:id/comments',
    'decks',
    'view',
    { of: 'presentation', need: 'view' },
    async (req) => (looks(req) ? [] : sharing.comments(deckOf(req), userOf(req))),
  );
  route(
    'POST',
    '/presentations/:id/comments',
    'decks',
    'light',
    { of: 'presentation', need: 'view' },
    async (req) => {
      const b = validate(CommentBody, req.body);
      if (looks(req)) throw new HttpError(403, 'forbidden', 'You can look at this deck, not comment on it.');
      return sharing.comment(deckOf(req), { ...b, name: nameOf(req) ?? b.name }, undefined, userOf(req));
    },
  );
  route(
    'PUT',
    '/presentations/:id/comments/:comment',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const b = validate(z.object({ resolved: z.boolean(), name: z.string().max(100) }).strict(), req.body);
      const name = nameOf(req) ?? b.name;
      return sharing.resolve(deckOf(req), params(req).comment!, b.resolved ? name : undefined, userOf(req));
    },
  );
  route(
    'DELETE',
    '/presentations/:id/comments/:comment',
    'decks',
    'full',
    { of: 'presentation', need: 'view' },
    async (req) => {
      const deck = deckOf(req);
      // Whoever may only look at the deck takes back their own words, nobody else's.
      if (!sharing.wrote(deck, params(req).comment!, userOf(req)))
        lib.access.need(req.viewer, 'presentation', deck, 'edit');
      return sharing.removeComment(deck, params(req).comment!, userOf(req));
    },
  );
  // Links to one deck (ADR 0022), made and ended by an editor.
  const linkTold = (req: FastifyRequest, link: string, was?: string, now?: string): boolean =>
    lib.access.on &&
    noteChange(lib.db, req.principal, { kind: 'presentation', id: deckOf(req) }, `link:${link}`, was, now);
  /** The deck again, for its owner's page: who has it is the same, what they are told is not. */
  const tellOwner = (deck: string): void => {
    const entity = lib.presentations.get(deck);
    if (entity) lib.emit([{ kind: 'presentation', id: deck, rev: entity.rev, entity }]);
  };
  route(
    'GET',
    '/presentations/:id/links',
    'decks',
    'full',
    { of: 'presentation', need: 'share' },
    async (req) => sharing.links(deckOf(req)),
  );
  route(
    'POST',
    '/presentations/:id/links',
    'decks',
    'full',
    { of: 'presentation', need: 'share' },
    async (req, reply) => {
      const b = validate(LinkBody, req.body);
      const { made, told } = writeTx(lib.db, () => {
        // With accounts, the history of access says who gave a deck to people without one: never which deck.
        if (lib.access.on) logAccess(lib.db, { by: req.principal, what: 'link', ip: req.ip });
        const made = sharing.createLink(deckOf(req), b, userOf(req));
        return { made, told: linkTold(req, made.id, undefined, made.can) };
      });
      if (told) tellOwner(deckOf(req));
      return reply.code(201).send(made);
    },
  );
  route(
    'DELETE',
    '/presentations/:id/links/:link',
    'decks',
    'full',
    { of: 'presentation', need: 'share' },
    async (req, reply) => {
      const q = req.query as Record<string, unknown>;
      const link = params(req).link!;
      const told = writeTx(lib.db, () => {
        const was = sharing.links(deckOf(req)).find((l) => l.id === link)?.can;
        if (!sharing.endLink(deckOf(req), link, { comments: q.comments === '1' })) return false;
        if (lib.access.on) logAccess(lib.db, { by: req.principal, what: 'link_ended', ip: req.ip });
        return linkTold(req, link, was);
      });
      if (told) tellOwner(deckOf(req));
      return reply.code(204).send();
    },
  );
  /*
   * What a link opens, without a PIN. The secret comes once, in a body (it is in the page's fragment, which no
   * browser sends), and then as a cookie for this link's own path: never in a URL, so never in a log. Each request
   * checks the link again, so ending one works at once.
   */
  const LINK_COOKIE = 'ordo_link';
  const linkIn = (req: FastifyRequest) => sharing.open(params(req).link!, req.cookies[LINK_COOKIE]);
  route(
    'POST',
    '/shared/:link/open',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { secret } = validate(z.object({ secret: z.string().max(100) }).strict(), req.body);
      const l = sharing.open(params(req).link!, secret);
      reply.setCookie(LINK_COOKIE, secret, {
        ...cookieOpts(req, Math.max(1, Math.floor((l.expires - Date.now()) / 1000))),
        sameSite: 'strict',
        path: `${API_PREFIX}/shared/${l.id}`,
      });
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  // `?rev=`: the deck the page has; 204 while it is still that one.
  route('GET', '/shared/:link', 'public', 'view', 'link', async (req, reply) => {
    const v = sharing.view(linkIn(req));
    reply.header('Cache-Control', 'no-store');
    if ((req.query as Record<string, unknown>).rev === String(v.deck.rev)) return reply.code(204).send();
    return reply.type('application/json; charset=utf-8').send(v.json);
  });
  route('GET', '/shared/:link/files/:hash', 'public', 'view', 'link', async (req, reply) => {
    const hash = params(req).hash!;
    const f = sharing.file(linkIn(req), hash);
    if (!f) throw notFound();
    return sendFile(req, reply, hub.store.abs(f.path), {
      mime: f.mime,
      etag: `"${hash}"`,
      cacheControl: 'private, max-age=3600',
      download: isActiveMime(f.mime),
    });
  });
  const commentLink = (req: FastifyRequest) => {
    const l = linkIn(req);
    if (l.can !== 'comment' && l.can !== 'edit')
      throw new HttpError(403, 'view_only', 'This link is view-only.');
    return l;
  };
  route('GET', '/shared/:link/comments', 'public', 'view', 'link', async (req) =>
    sharing.guestComments(commentLink(req)),
  );
  route(
    'POST',
    '/shared/:link/comments',
    'public',
    'view',
    'link',
    async (req) => {
      const l = commentLink(req);
      const b = validate(CommentBody, req.body);
      return sharing.guestComment(l, b);
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  // Phase 3 (Bridge B4): Scoped single-deck edit pass — saves one visible slide with Guest (<name>) attribution.
  route(
    'PUT',
    '/shared/:link/slides/:slideId',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const l = linkIn(req);
      const b = validate(GuestSlidePatchBody, req.body);
      const v = sharing.guestSaveSlide(l, params(req).slideId!, b, b.guestName ?? 'Guest', (p) =>
        replanOnSave(p, { moving: movingOn(hub.cfg), isMotion: mediaMotion(lib) }),
      );
      return reply.type('application/json; charset=utf-8').send(v.json);
    },
    { bodyLimit: GUEST_SUBMIT_BODY_LIMIT },
  );

  // ---- Phase 2 (Bridges B1 & B3): Sponsored Drop-off Intake & Proposed Revisions ----
  const DROPOFF_COOKIE = 'ordo_dropoff';
  const dropoffIn = (req: FastifyRequest) => dropoffs.open(params(req).id!, req.cookies[DROPOFF_COOKIE]);

  route('GET', '/dropoffs', 'decks', 'full', 'filtered', async (req) => {
    const res = {
      links: dropoffs.listLinks(req.viewer),
      submissions: dropoffs.listSubmissions(req.viewer),
    };
    sweepPictures();
    return res;
  });
  route('POST', '/dropoffs', 'decks', 'full', 'filtered', async (req, reply) => {
    const b = validate(DropoffCreateBody, req.body);
    if (b.folderId) lib.access.needFolder(req.viewer, b.folderId);
    const p = req.principal?.kind === 'session' ? req.principal.person : undefined;
    const made = dropoffs.createLink(b, { id: p?.id, name: p?.name ?? 'Church team' });
    return reply.code(201).send(made);
  });
  route('DELETE', '/dropoffs/:id', 'decks', 'full', 'none', async (req, reply) => {
    dropoffs.revokeLink(params(req).id!);
    sweepPictures();
    return reply.code(204).send();
  });
  route('GET', '/dropoffs/submissions/:subId', 'decks', 'full', 'filtered', async (req) =>
    dropoffs.getSubmission(params(req).subId!, req.viewer),
  );
  // A picture of a deck that nobody accepted yet: never kept by the browser, and nothing but a picture.
  route(
    'GET',
    '/dropoffs/submissions/:subId/pictures/:hash',
    'decks',
    'full',
    'filtered',
    async (req, reply) => {
      const { subId, hash } = params(req);
      const f = dropoffs.picture(subId!, hash!);
      reply.header('X-Content-Type-Options', 'nosniff');
      return sendFile(req, reply, f.path, { mime: f.mime, etag: `"${hash}"`, cacheControl: 'no-store' });
    },
  );
  route('POST', '/dropoffs/submissions/:subId/accept', 'decks', 'full', 'filtered', async (req) => {
    await hub.disk.assertRoom(dropoffs.picturesBytes(params(req).subId!));
    const body =
      req.body && typeof req.body === 'object'
        ? validate(
            z
              .object({ shareWithBooth: z.boolean().optional(), rev: z.number().int().positive().optional() })
              .strict(),
            req.body,
          )
        : {};
    const p = req.principal?.kind === 'session' ? req.principal.person : undefined;
    return dropoffs.accept(
      params(req).subId!,
      {
        savedBy: p?.name ?? by(req),
        shareWithBooth: body.shareWithBooth,
        viewer: req.viewer,
        rev: body.rev,
      },
      hub.media,
    );
  });
  route('DELETE', '/dropoffs/submissions/:subId', 'decks', 'full', 'none', async (req, reply) => {
    const { rev } = validate(
      z.object({ rev: z.coerce.number().int().positive().optional() }),
      req.query ?? {},
    );
    dropoffs.dismissSubmission(params(req).subId!, rev);
    sweepPictures();
    return reply.code(204).send();
  });

  route(
    'POST',
    '/dropoff/:id/open',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { secret } = validate(z.object({ secret: z.string().max(120) }).strict(), req.body);
      const l = dropoffs.open(params(req).id!, secret);
      reply.setCookie(DROPOFF_COOKIE, secret, {
        ...cookieOpts(req, Math.max(1, Math.floor((l.expires - Date.now()) / 1000))),
        sameSite: 'strict',
        path: `${API_PREFIX}/dropoff/${l.id}`,
      });
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  route('GET', '/dropoff/:id', 'public', 'view', 'link', async (req, reply) => {
    const l = dropoffIn(req);
    reply.header('Cache-Control', 'no-store');
    return {
      id: l.id,
      title: l.title,
      sponsorName: l.sponsorName,
      targetBooth: l.targetBooth,
      expiresAt: l.expiresAt,
    };
  });
  route('PUT', '/dropoff/:id/pictures/:hash', 'public', 'view', 'link', async (req) => {
    await room(req);
    const l = dropoffIn(req);
    const at = validate(PicturePieceQuery, req.query);
    if (!(req.body instanceof Readable)) throw badRequest('A piece of a picture is needed.');
    return guestPictures.add(l.id, params(req).hash!, at, req.body);
  });
  route(
    'POST',
    '/dropoff/:id/submit',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const l = dropoffIn(req);
      const b = validate(DropoffSubmitBody, req.body);
      const res = dropoffs.submit(l, b);
      return reply.code(201).send(res);
    },
    { bodyLimit: GUEST_SUBMIT_BODY_LIMIT },
  );

  // ---- Phase 4 (Bridge B5): Ephemeral "Present on Another Computer" Pairing ----
  const PAIR_COOKIE = 'ordo_pair';
  route(
    'POST',
    '/presentations/:id/pair',
    'decks',
    'full',
    { of: 'presentation', need: 'view' },
    async (req, reply) => {
      const b = req.body && typeof req.body === 'object' ? validate(PairCreateBody, req.body) : {};
      const made = pairing.create(deckOf(req), b, req.viewer);
      return reply.code(201).send(made);
    },
  );
  route('GET', '/pair/active', 'decks', 'full', 'filtered', async (req) => {
    const deckId =
      typeof (req.query as Record<string, unknown>).deckId === 'string'
        ? String((req.query as Record<string, unknown>).deckId)
        : undefined;
    return pairing.listActive(req.viewer, deckId);
  });
  route('DELETE', '/pair/:id', 'decks', 'full', 'filtered', async (req, reply) => {
    pairing.revoke(params(req).id!, req.viewer);
    return reply.code(204).send();
  });
  route(
    'POST',
    '/pair/claim',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { code } = validate(PairClaimBody, req.body);
      const claimed = pairing.claim(code, req.ip);
      reply.setCookie(PAIR_COOKIE, claimed.secret, {
        ...cookieOpts(req, Math.max(1, Math.floor((claimed.expiresAt - Date.now()) / 1000))),
        sameSite: 'strict',
        path: `${API_PREFIX}/pair/${claimed.id}`,
      });
      return { id: claimed.id, expiresAt: new Date(claimed.expiresAt).toISOString() };
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  // "End" on the room computer: its cookie is no good to whoever sits down there next.
  route('POST', '/pair/:id/end', 'public', 'view', 'link', async (req, reply) => {
    const id = params(req).id!;
    pairing.end(id, req.cookies[PAIR_COOKIE]);
    reply.clearCookie(PAIR_COOKIE, { path: `${API_PREFIX}/pair/${id}` });
    return reply.code(204).send();
  });
  route('GET', '/pair/:id', 'public', 'view', 'link', async (req, reply) => {
    const v = pairing.view(params(req).id!, req.cookies[PAIR_COOKIE]);
    reply.header('Cache-Control', 'no-store');
    return reply.type('application/json; charset=utf-8').send(v.json);
  });
  route('GET', '/pair/:id/files/:hash', 'public', 'view', 'link', async (req, reply) => {
    const hash = params(req).hash!;
    const f = pairing.file(params(req).id!, req.cookies[PAIR_COOKIE], hash);
    if (!f) throw notFound();
    return sendFile(req, reply, hub.store.abs(f.path), {
      mime: f.mime,
      etag: `"${hash}"`,
      // The room computer is nobody's: its browser keeps none of the pictures.
      cacheControl: 'no-store',
      download: isActiveMime(f.mime),
    });
  });

  // ---- A deck on a TV over Google Cast (design/46) ----
  // `/casting` is the laptop's side; `/cast` the TV's, which anyone may ask (proxy.ts OPEN_GROUP).
  const CAST_COOKIE = 'ordo_cast';
  const castKey = (req: FastifyRequest) => {
    const k = req.headers[HEADER_CAST];
    return typeof k === 'string' ? k : undefined;
  };
  route(
    'POST',
    '/presentations/:id/cast',
    'decks',
    'full',
    { of: 'presentation', need: 'view' },
    async (req, reply) => {
      const { rev } = validate(z.object({ rev: z.number().int().min(0).optional() }).strict(), req.body);
      const id = deckOf(req);
      const now = lib.presentations.must(id).rev;
      // A show may be of an older version; those are for who may edit the deck, as in its history.
      const older = rev !== undefined && rev < now && lib.access.may(req.viewer, 'presentation', id, 'edit');
      return reply
        .code(201)
        .send(casting.create(id, older ? rev : now, req.viewer.kind === 'person' ? req.viewer.id : ''));
    },
  );
  route(
    'PUT',
    '/casting/:id/pictures/:name',
    'decks',
    'full',
    'none',
    async (req, reply) => {
      const { id, name } = params(req) as { id: string; name: string };
      casting.mayPut(id, castKey(req), name);
      if (!(req.body instanceof Readable)) throw badRequest('Send the picture as a PNG or a JPEG.');
      casting.put(id, castKey(req), name, await readAll(req.body, CAST_PICTURE_MAX));
      return reply.code(204).send();
    },
    { bodyLimit: CAST_PICTURE_MAX },
  );
  route('GET', '/casting/:id/loops/:name', 'decks', 'full', 'none', async (req) => {
    const { id, name } = params(req) as { id: string; name: string };
    return { have: casting.hasLoop(id, castKey(req), name) };
  });
  route(
    'PUT',
    '/casting/:id/loops/:name',
    'decks',
    'full',
    'none',
    async (req, reply) => {
      const { id, name } = params(req) as { id: string; name: string };
      casting.mayPut(id, castKey(req), name);
      if (!(req.body instanceof Readable)) throw badRequest('Send the background as an MP4.');
      casting.putLoop(id, castKey(req), name, await readAll(req.body, CAST_LOOP_MAX));
      return reply.code(204).send();
    },
    { bodyLimit: CAST_LOOP_MAX },
  );
  route('DELETE', '/casting/:id', 'decks', 'full', 'none', async (req, reply) => {
    casting.end(params(req).id!, castKey(req));
    return reply.code(204).send();
  });
  route(
    'POST',
    '/cast/:id/open',
    'public',
    'view',
    'link',
    async (req, reply) => {
      const { secret } = validate(z.object({ secret: z.string().max(120) }).strict(), req.body);
      const id = params(req).id!;
      const left = casting.check(id, secret);
      reply.setCookie(CAST_COOKIE, secret, {
        ...cookieOpts(req, Math.max(1, Math.floor(left / 1000))),
        sameSite: 'strict',
        path: `${API_PREFIX}/cast/${encodeURIComponent(id)}`,
      });
      return reply.code(204).send();
    },
    { bodyLimit: OPEN_BODY_LIMIT },
  );
  route('GET', '/cast/:id/pictures/:name', 'public', 'view', 'link', async (req, reply) => {
    const { id, name } = params(req) as { id: string; name: string };
    const p = casting.picture(id, req.cookies[CAST_COOKIE], name);
    if (!p) throw notFound();
    // The TV's page holds what it needs; nothing of a show is left on the TV.
    reply.header('Cache-Control', 'no-store');
    return reply.type(p.mime).send(p.bytes);
  });
  route('GET', '/cast/:id/loops/:name', 'public', 'view', 'link', async (req, reply) => {
    const { id, name } = params(req) as { id: string; name: string };
    const l = casting.loopFor(id, req.cookies[CAST_COOKIE], name);
    if (!l) throw notFound();
    reply.header('Cache-Control', 'no-store');
    return sendBytes(req, reply, l, 'video/mp4');
  });
  const castRev = (req: FastifyRequest) =>
    validate(z.object({ rev: z.coerce.number().int() }), req.query).rev;
  route('GET', '/cast/:id/slides/:slide', 'public', 'view', 'link', async (req, reply) => {
    const { id, slide } = params(req) as { id: string; slide: string };
    const s = casting.slide(id, req.cookies[CAST_COOKIE], slide, castRev(req));
    if (!s) throw notFound();
    reply.header('Cache-Control', 'no-store');
    return s;
  });
  route('GET', '/cast/:id/fonts', 'public', 'view', 'link', async (req, reply) => {
    const fonts = casting.fonts(params(req).id!, req.cookies[CAST_COOKIE], castRev(req));
    if (!fonts) throw notFound();
    reply.header('Cache-Control', 'no-store');
    return fonts;
  });
  route('GET', '/cast/:id/files/:hash', 'public', 'view', 'link', async (req, reply) => {
    const hash = params(req).hash!;
    const f = casting.file(params(req).id!, req.cookies[CAST_COOKIE], hash);
    if (!f) throw notFound();
    return sendFile(req, reply, hub.store.abs(f.path), {
      mime: f.mime,
      etag: `"${hash}"`,
      cacheControl: 'no-store',
    });
  });
  route(
    'DELETE',
    '/presentations/:id',
    'decks',
    'full',
    { of: 'presentation', need: 'manage' },
    async (req, reply) => {
      const id = params(req).id!;
      lib.presentations.mustExist(id);
      trash.put(req, 'presentation', id);
      return reply.code(204).send();
    },
  );
  route(
    'GET',
    '/presentations/:id/revisions',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      // the row is checked, not read: parsing the presentation (up to 8 MiB) to list its revisions was the rest of the cost
      lib.presentations.mustExist(params(req).id!);
      return savedByName(req.viewer, lib.revisions(params(req).id!));
    },
  );
  route(
    'GET',
    '/presentations/:id/revisions/:rev',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => lib.revision(params(req).id!, Number(params(req).rev)),
  );
  route(
    'POST',
    '/presentations/:id/restore/:rev',
    'decks',
    'light',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const id = params(req).id!;
      const rev = Number(params(req).rev);
      const check = () =>
        refuseFields(req, () => presentationRefusal(lib.presentations.must(id), lib.revision(id, rev)));
      check();
      const kind = kindBack(req, id, rev);
      const keys = await hub.prerenderKeys.keysFor({ ...lib.revision(id, rev), id, kind });
      if (req.askAgain()) check();
      const saved = lib.restoreRevision(id, rev, by(req), keys, kindBack(req, id, rev));
      lib.emit([{ kind: 'presentation', id, rev: saved.rev, entity: saved }]);
      hub.imports.pptx.followUp(saved);
      return saved;
    },
  );
  route(
    'POST',
    '/presentations/:id/slides/:slideId/make-editable',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      const id = params(req).id!;
      // A legacy PowerPoint page whose deck is stored is rebuilt natively (M4 item F): 202 and the job.
      const job = hub.imports.makeEditableNative(id, params(req).slideId!, by(req));
      if (job) return reply.code(202).send(job);
      return hub.imports.makeEditable(id, params(req).slideId!, by(req));
    },
  );
  // 'Show PowerPoint picture' (design/27 §5 "Operator fallback"): LibreOffice pictures of every shown slide,
  // or (M9, multipart with one PDF) the pages of PowerPoint's own PDF export, which needs no LibreOffice.
  route(
    'POST',
    '/presentations/:id/pptx-reference',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      await room(req);
      const id = params(req).id!;
      const p = lib.presentations.must(id);
      const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
      const stored = !!fileId && !!lib.getFile(fileId);
      const tools = hub.imports.tools;
      if (req.isMultipart()) {
        const { files, fields } = await readMultipart(hub, req, {
          maxFiles: 1,
          limit: MAX_REFERENCE_PDF_BYTES,
        });
        const f = files[0];
        let showPicture: string[] | undefined;
        try {
          if (!f) throw badRequest('No PDF');
          if (!stored) throw badRequest('This presentation has no stored PowerPoint file', 'no_pptx');
          // The upload took a while: the presentation may be shared no longer.
          lib.access.need(req.viewer, 'presentation', id, 'edit');
          if (sniff(await readHead(f.path))?.kind !== 'pdf')
            throw new HttpError(
              415,
              'unsupported',
              'Add a PDF exported from PowerPoint (File → Export → PDF).',
            );
          await tools.settled();
          if (!tools.has('pdfinfo')) throw new HttpError(501, 'pdf_unavailable', NO_PDF_TOOLS);
          if (fields.showPicture !== undefined) {
            let v: unknown;
            try {
              v = JSON.parse(fields.showPicture);
            } catch {
              throw badRequest('showPicture must be a JSON array of slide ids');
            }
            showPicture = validate(PptxReferenceBody, { showPicture: v }).showPicture;
          }
        } catch (e) {
          if (f) await rm(f.path, { force: true });
          throw e;
        }
        const ref = await hub.store.put(f.path, {
          ext: 'pdf',
          mime: 'application/pdf',
          hash: f.hash,
          bytes: f.bytes,
        });
        lib.access.uploaded(req.viewer, ref.hash);
        return reply
          .code(202)
          .send(hub.imports.pptx.queueReference(id, fileId!, by(req), showPicture, ref.hash));
      }
      if (!stored) throw badRequest('This presentation has no stored PowerPoint file', 'no_pptx');
      const body = validate(PptxReferenceBody, req.body ?? {});
      // M9: LibreOffice draws these; a hub without it says how to get PowerPoint's own pictures instead.
      await tools.settled();
      needLibreOffice(tools, NO_LIBREOFFICE_REFERENCE);
      return reply.code(202).send(hub.imports.pptx.queueReference(id, fileId!, by(req), body.showPicture));
    },
  );
  // 'Re-import from PowerPoint' (design/27 §11, M4 item F): the plan, then the job on the stored deck.
  const storedDeck = (id: string) => {
    const p = lib.presentations.must(id);
    const fileId = p.source?.kind === 'pptx' ? p.source.fileId : undefined;
    if (!fileId || !lib.getFile(fileId))
      throw badRequest('This presentation has no stored PowerPoint file', 'no_pptx');
    return { p, fileId };
  };
  route(
    'GET',
    '/presentations/:id/pptx-reimport',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const { p } = storedDeck(params(req).id!);
      const tags = (mediaId: string) => lib.media.get(mediaId)?.tags;
      return planReimport(p, {}, tags);
    },
  );
  route(
    'POST',
    '/presentations/:id/pptx-reimport',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      await room(req);
      const id = params(req).id!;
      const { fileId } = storedDeck(id);
      const body = validate(PptxReimportBody, req.body ?? {});
      const refused = unpictureRefusal(body);
      if (refused) throw badRequest(refused.message, refused.code);
      return reply.code(202).send(hub.imports.pptx.queueReimport(id, fileId, body, by(req)));
    },
  );

  // playlists
  route('GET', '/services/:id/left-out', 'operate', 'full', 'booth', async (req): Promise<LeftOutRes> => {
    const r = await lib.services.ended(params(req).id!, 8000);
    if (!r) throw notFound('This service');
    return { done: r.endedAt !== undefined, leftOut: r.leftOut };
  });
  route('GET', '/playlists', 'edit', 'view', 'booth', async () => lib.playlists.list());
  route('GET', '/playlists/:id', 'edit', 'view', 'booth', async (req) => lib.playlists.must(params(req).id!));
  // The items Go live will leave out, and why: Booth is not told of a deck that is taken out of it (design/34 §4.4).
  route('GET', '/playlists/:id/check', 'edit', 'view', 'booth', async (req) =>
    playlistCheck(lib, req.viewer, lib.playlists.must(params(req).id!), drafts),
  );
  route('POST', '/playlists', 'edit', 'light', 'filtered', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const p = validate(PlaylistBody, { ...body, id: body.id || newId(), rev: 1 });
    const again = takenBefore(req, 'playlist');
    if (again) return lib.playlists.must(again);
    const back = fromTrash(req, 'playlist', p.id);
    if (!back && lib.playlists.get(p.id)) throw conflict('This playlist already exists');
    refuseFields(req, () => playlistRefusal(undefined, p));
    checkPlaylist(lib, req.viewer, p);
    const saved = writeTx(lib.db, () => {
      const made = back
        ? lib.playlists.update(p.id, p, undefined, by(req), atLeast(req))
        : lib.playlists.insert(p, by(req), atLeast(req));
      taken.add('playlist', changeOf(req), made.id);
      return made;
    });
    lib.emit([{ kind: 'playlist', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('PUT', '/playlists/:id', 'edit', 'light', 'filtered', async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.rev !== 'number') throw badRequest('rev is required');
    const next = validate(PlaylistBody, { ...body, id });
    const { rev } = body;
    if (takenBefore(req, 'playlist') === id) return lib.playlists.must(id);
    askedOf(req, lib.playlists.rev(id), 'This playlist');
    refuseFields(req, () => {
      const stored = lib.playlists.get(id);
      return stored && stored.rev === body.rev ? playlistRefusal(stored, next) : undefined;
    });
    checkPlaylist(lib, req.viewer, next);
    const saved = writeTx(lib.db, () => {
      const made = lib.playlists.update(id, next, rev, by(req), atLeast(req));
      taken.add('playlist', changeOf(req), id);
      return made;
    });
    lib.emit([{ kind: 'playlist', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  route('GET', '/playlists/:id/revisions', 'edit', 'light', 'booth', async (req) => {
    const id = params(req).id!;
    lib.playlists.mustExist(id);
    return savedByName(req.viewer, lib.playlistHistory.list(id));
  });
  route('GET', '/playlists/:id/revisions/:rev', 'edit', 'light', 'booth', async (req) => {
    const id = params(req).id!;
    lib.playlists.mustExist(id);
    return lib.playlistHistory.revision(id, Number(params(req).rev));
  });
  // The version goes back without the items whose deck or file is not there any more: Go live would stop at them.
  route('POST', '/playlists/:id/restore/:rev', 'edit', 'light', 'filtered', async (req) => {
    const id = params(req).id!;
    const { saved, leftOut } = writeTx(lib.db, () => {
      const cur = lib.playlists.must(id);
      const old = lib.playlistHistory.revision(id, Number(params(req).rev));
      const back = old.items.map((it) => itemStillThere(lib, it, cur));
      const items = back.flatMap((x) => (x.item ? [x.item] : []));
      const next = { ...old, items };
      refuseFields(req, () => playlistRefusal(cur, next));
      checkPlaylist(lib, req.viewer, next);
      lib.playlistHistory.close(id);
      const saved = lib.playlists.update(id, next, cur.rev, by(req));
      lib.playlistHistory.close(id);
      return { saved, leftOut: back.reduce((n, x) => n + x.gone, 0) };
    });
    lib.emit([{ kind: 'playlist', id, rev: saved.rev, entity: saved }]);
    return { playlist: saved, leftOut } satisfies PlaylistRestoreRes;
  });
  // A service that ended on the operator's PC while the hub was away: what was changed in it. The hub does this itself for
  // the services it runs (`LiveService.keepFixes`).
  route('POST', '/service-fixes', 'operate', 'full', 'booth', async (req) => {
    const fixes = validate(LiveFixes, req.body);
    const { left = [] } = await saveLiveFixes(hub, {
      fixes,
      viewer: req.viewer,
      savedBy: by(req),
      ...(fixes.service ? { service: fixes.service } : {}),
    });
    return { left } satisfies ServiceFixesRes;
  });
  /** How long the end of a service that this hub took part in may take to be told. */
  const HELD_END_MS = 5000;
  // The services this hub ran (design/39 step 3).
  route('GET', '/services', 'edit', 'full', 'booth', async () => pastServices(lib));
  // One that a computer ran by itself, once it is back: what the hub keeps of its own.
  route('POST', '/services', 'operate', 'full', 'booth', async (req, reply) => {
    await room(req);
    const { id, startedAt, endedAt, copy } = validate(HeldService, req.body);
    // Its end may still be on its way here from the screens' side.
    const now = await lib.services.ended(id, HELD_END_MS);
    if (now && now.endedAt === undefined) return reply.code(204).send();
    const json = JSON.stringify(copy);
    const { files, decks } = namedIn(copy, json);
    lib.services.held(
      {
        t: 'start',
        id,
        room: roomFor(lib, req.raw),
        at: startedAt,
        by: personOf(whoOf(req.principal, req.ip)),
        playlist: { id: copy.playlist.id, rev: copy.playlist.rev, name: copy.playlist.name.slice(0, 500) },
        decks,
        files: files.filter((h) => !!lib.getFile(h)),
      },
      Math.min(Math.max(startedAt, endedAt), Date.now()),
    );
    await writeServiceCopy(cfg.dataDir, id, Buffer.from(json));
    return reply.code(204).send();
  });
  route('GET', '/services/:id', 'edit', 'full', 'booth', async (req) =>
    pastService(lib, cfg.dataDir, params(req).id!),
  );
  route('POST', '/services/:id/playlist', 'edit', 'full', 'booth', async (req, reply) => {
    const id = params(req).id!;
    const { asItWas } = validate(z.object({ asItWas: z.boolean() }).strict(), req.body);
    const copy = await pastService(lib, cfg.dataDir, id);
    const made = playlistOfService(lib, copy, {
      startedAt: lib.services.get(id)!.startedAt,
      asItWas,
      by: by(req),
      check: (p) => checkPlaylist(lib, req.viewer, p),
    });
    return reply.code(201).send(made);
  });
  // The same items for another day. The hub copies them, so a phone, which may not make a timer or an action, can too.
  route('POST', '/playlists/:id/copy', 'edit', 'light', 'filtered', async (req, reply) => {
    const to = validate(PlaylistCopyBody, req.body ?? {});
    const p = copiedPlaylist(lib.playlists.must(params(req).id!), to);
    checkPlaylist(lib, req.viewer, p);
    const saved = lib.playlists.insert(p, by(req));
    lib.emit([{ kind: 'playlist', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('DELETE', '/playlists/:id', 'edit', 'full', 'booth', async (req, reply) => {
    const id = params(req).id!;
    if (!lib.playlists.has(id)) throw gone('playlist');
    trash.put(req, 'playlist', id);
    return reply.code(204).send();
  });

  // The folders playlists are in (design/40 §7). Not from a phone, which only looks.
  route('GET', '/playlist-folders', 'edit', 'view', 'booth', async () => lib.playlistFolders.list());
  route('POST', '/playlist-folders', 'edit', 'full', 'booth', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const { rev: _r, ...f } = validate(PlaylistFolderBody, { ...body, id: body.id || newId() });
    return reply.code(201).send(lib.filing.create(f));
  });
  route('PUT', '/playlist-folders/:id', 'edit', 'full', 'booth', async (req) => {
    const id = params(req).id!;
    const { rev, ...f } = validate(PlaylistFolderBody, { ...((req.body ?? {}) as object), id });
    return lib.filing.update(id, f, rev);
  });
  route('DELETE', '/playlist-folders/:id', 'edit', 'full', 'booth', async (req, reply) => {
    lib.filing.remove(params(req).id!);
    return reply.code(204).send();
  });
  route('PUT', '/playlists/:id/folder', 'edit', 'full', 'booth', async (req) => {
    const { folderId } = validate(
      z.object({ folderId: z.string().min(1).max(200).nullable() }).strict(),
      req.body,
    );
    return lib.filing.file(params(req).id!, folderId ?? undefined);
  });

  // themes
  route('GET', '/themes', 'decks', 'view', 'none', async () => lib.themes.list());
  route('GET', '/themes/:id', 'decks', 'view', 'none', async (req) => lib.themes.must(params(req).id!));
  route('POST', '/themes', 'edit', 'full', 'none', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const t = validate(ThemeBody, { ...body, id: body.id || newId() });
    if (lib.themes.get(t.id)) throw conflict('This theme already exists');
    const saved = lib.saveTheme(t, { create: true, by: by(req) });
    lib.emit([{ kind: 'theme', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('PUT', '/themes/:id', 'edit', 'full', 'none', async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const saved = lib.saveTheme(validate(ThemeBody, { ...body, id }), {
      expectedRev: typeof body.rev === 'number' ? body.rev : undefined,
      by: by(req),
    });
    lib.emit([{ kind: 'theme', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  route('DELETE', '/themes/:id', 'edit', 'full', 'none', async (req, reply) => {
    const id = params(req).id!;
    if (id === DEFAULT_THEME.id) throw conflict('The default theme cannot be deleted');
    if (!lib.themes.delete(id)) throw gone('theme');
    lib.db.prepare(`DELETE FROM theme_revisions WHERE theme_id = ?`).run(id);
    lib.emit([{ kind: 'theme', id, deleted: true }]);
    return reply.code(204).send();
  });
  route('GET', '/themes/:id/revisions', 'edit', 'full', 'none', async (req) => {
    lib.themes.must(params(req).id!);
    return savedByName(req.viewer, lib.themeRevisions(params(req).id!));
  });
  route('GET', '/themes/:id/revisions/:rev', 'edit', 'full', 'none', async (req) =>
    lib.themeRevision(params(req).id!, Number(params(req).rev)),
  );
  route('POST', '/themes/:id/restore/:rev', 'edit', 'full', 'none', async (req) => {
    const id = params(req).id!;
    const saved = lib.restoreThemeRevision(id, Number(params(req).rev), by(req));
    lib.emit([{ kind: 'theme', id, rev: saved.rev, entity: saved }]);
    return saved;
  });

  // folders
  route('GET', '/folders', 'decks', 'view', 'filtered', async (req) =>
    mine(req, 'folder', lib.folders.list()),
  );
  route('POST', '/folders', 'decks', 'full', 'filtered', async (req, reply) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const f = validate(FolderBody, { ...body, id: body.id || newId() });
    checkNewId(lib, req.viewer, 'folder', f.id);
    if (f.parentId) lib.access.needFolder(req.viewer, f.parentId);
    const saved = lib.folders.insert(f);
    lib.emit([{ kind: 'folder', id: saved.id, rev: saved.rev, entity: saved }]);
    return reply.code(201).send(saved);
  });
  route('PUT', '/folders/:id', 'decks', 'full', { of: 'folder', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const f = validate(FolderBody, { ...body, id });
    const rev = typeof body.rev === 'number' ? body.rev : undefined;
    // An older version answers its 409 first: someone else's move would look like this one's.
    if (rev === undefined || lib.folders.get(id)?.rev === rev)
      checkFolderMove(lib, req.viewer, id, f.parentId || undefined);
    const saved = writeTx(lib.db, () => {
      const from = lib.folders.get(id)?.parentId;
      const saved = lib.folders.update(id, f, rev);
      if (lib.access.on) noteMove(lib, req, { kind: 'folder', id }, from, saved.parentId);
      return saved;
    });
    lib.emit([{ kind: 'folder', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  route('DELETE', '/folders/:id', 'decks', 'full', { of: 'folder', need: 'manage' }, async (req, reply) => {
    const id = params(req).id!;
    if (lib.access.on) {
      lib.folders.mustExist(id);
      trash.put(req, 'folder', id);
      return reply.code(204).send();
    }
    if (!lib.folders.delete(id)) throw gone('folder');
    lib.emit([{ kind: 'folder', id, deleted: true }]);
    return reply.code(204).send();
  });

  // ---------------- media ----------------
  route('GET', '/media', 'decks', 'view', 'filtered', async (req) => mine(req, 'media', lib.media.list()));
  route('GET', '/media/:id', 'decks', 'view', { of: 'media', need: 'view' }, async (req) =>
    lib.media.must(params(req).id!),
  );
  route('POST', '/media', 'decks', 'light', 'filtered', async (req, reply) => {
    await room(req);
    const { files: parts, fields } = await readMultipart(hub, req);
    // An SVG may come with its still (field "raster"): a PNG the uploading client drew, kept as the file
    // outputs draw (design/12 "Media pipeline"). One SVG per upload then. A countdown's is its picture without numbers.
    const again = takenBefore(req, 'media');
    if (again) {
      await Promise.all(parts.map((f) => rm(f.path, { force: true })));
      return lib.media.must(again);
    }
    const files = parts.filter((f) => f.fieldname !== 'raster');
    const rasters = parts.filter((f) => f.fieldname === 'raster');
    const out: Media[] = [];
    try {
      if (!files.length) throw badRequest('No file in the upload');
      if (rasters.length && (rasters.length > 1 || files.length > 1))
        throw badRequest('A still image must include exactly one file.');
      // The recipe of a generated background comes with its still, so the item never exists without it.
      const generated = recipeField(GeneratedSpec, 'generated', fields.generated);
      const countdown = recipeField(CountdownSpec, 'countdown', fields.countdown);
      if (generated && files.length > 1)
        throw badRequest('A generated background comes with exactly one file');
      if (countdown && (files.length > 1 || generated))
        throw badRequest('A countdown comes with exactly one file');
      if (fields.id && files.length > 1) throw badRequest('An item with an id comes with exactly one file');
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        const raster = rasters[0];
        out.push(
          await hub.media.ingest(f, f.filename, {
            // A name the user wrote is not a file name: a slash or a dot in it stays.
            ...(files.length === 1 && fields.name?.trim() ? { title: fields.name.trim().slice(0, 200) } : {}),
            isBackground: fields.isBackground === 'true' || fields.isBackground === '1',
            tags: fields.tags
              ? fields.tags
                  .split(',')
                  .map((t) => t.trim())
                  .filter(Boolean)
              : [],
            ...(raster ? { raster } : {}),
            ...(generated ? { generated } : {}),
            ...(countdown ? { countdown } : {}),
            loop: fields.loop === 'true',
            ...ownId(req, fields.id),
          }),
        );
        files[i] = { ...f, path: '' };
        if (raster) rasters[0] = { ...raster, path: '' };
      }
    } finally {
      await Promise.all([...files, ...rasters].filter((f) => f.path).map((f) => rm(f.path, { force: true })));
    }
    return reply.code(201).send(out.length === 1 ? out[0] : out);
  });
  route('PUT', '/media/:id', 'decks', 'light', { of: 'media', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    const patch = validate(MediaPatch, req.body);
    const cur = lib.media.must(id);
    const next: Media = {
      ...cur,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.tags !== undefined ? { tags: patch.tags } : {}),
      ...(patch.loop !== undefined ? { loop: patch.loop } : {}),
      ...(patch.isBackground !== undefined ? { isBackground: patch.isBackground } : {}),
      ...(patch.midi !== undefined ? { midi: patch.midi ?? undefined } : {}),
      ...(patch.audio !== undefined
        ? {
            audio: {
              ...cur.audio,
              gainDb: patch.audio.gainDb ?? cur.audio?.gainDb ?? 0,
              pairId: patch.audio.pairId,
            },
          }
        : {}),
    };
    refuseFields(req, () => mediaPatchRefusal(cur, next));
    const pair = next.audio?.pairId;
    if (pair && pair !== cur.audio?.pairId) lib.access.need(req.viewer, 'media', pair, 'view');
    const saved = writeTx(lib.db, () => {
      const saved = lib.media.update(id, next, patch.rev);
      mediaHistory.saved(cur, saved, by(req));
      return saved;
    });
    lib.emit([{ kind: 'media', id, rev: saved.rev, entity: saved }]);
    return saved;
  });
  // What was set on it before. Going back is a save like any other, with the values of that version.
  route('GET', '/media/:id/revisions', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) => {
    const id = params(req).id!;
    lib.media.mustExist(id);
    return savedByName(req.viewer, mediaHistory.list(id));
  });
  route('GET', '/media/:id/revisions/:rev', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) =>
    mediaHistory.revision(params(req).id!, Number(params(req).rev)),
  );
  route('DELETE', '/media/:id', 'decks', 'full', { of: 'media', need: 'manage' }, async (req, reply) => {
    const id = params(req).id!;
    assertPinned(id);
    const m = lib.media.must(id);
    // A missing picture refuses goLive (design/27 §11 item 15): media that stored presentations or playlists
    // use (an item's media, background or music) is deleted only with `?force=1`, which the operator sends
    // once the user has confirmed.
    // A draft that uses it needs it too (design/28 §17.4), whoever's it is.
    const all = presentationsUsingMedia(lib, id);
    all.push(
      ...drafts.usingMedia(
        id,
        all.map((d) => d.id),
      ),
    );
    const {
      decks: users,
      playlists: lists,
      more,
    } = namedTo(lib, req.viewer, all, playlistsUsingMedia(lib, id));
    // A deck they cannot see still needs it (a copy someone made while this one was shared): no confirming takes it away.
    if (((users.length || lists.length) && !isForced(req.query)) || more)
      throw new HttpError(409, 'media_in_use', mediaInUseMessage(m.name, users, lists, more), {
        presentations: users,
        playlists: lists,
        ...(more ? { more } : {}),
      });
    // One that is still made ready would come back unfinished.
    if (m.state === 'ready') {
      trash.put(req, 'media', id);
      return reply.code(204).send();
    }
    lib.media.delete(id);
    lib.emit([{ kind: 'media', id, deleted: true }]);
    for (const h of [m.original.hash, m.delivery?.hash, m.poster?.hash]) await hub.store.release(h);
    return reply.code(204).send();
  });
  // "Add to shared media" (design/34 §4.3): from now on the church's, for everyone. Nothing about who had it stays.
  route('POST', '/media/:id/share', 'decks', 'full', { of: 'media', need: 'manage' }, async (req) => {
    const id = params(req).id!;
    const m = lib.media.must(id);
    if (lib.access.church('media', id)) return m;
    writeTx(lib.db, () => {
      lib.access.setOwner('media', id, null);
      logAccess(lib.db, {
        by: req.principal,
        what: 'share',
        about: 'an image or clip: added to shared media',
        ip: req.ip,
      });
    });
    lib.emit([]);
    return m;
  });
  route('POST', '/media/:id/retry', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) =>
    hub.media.retry(params(req).id!),
  );
  route('PUT', '/media/:id/trim', 'decks', 'full', { of: 'media', need: 'edit' }, async (req) => {
    await room(req);
    const id = params(req).id!;
    assertPinned(id);
    const body = validate(MediaTrimPatch, req.body);
    const cur = lib.media.must(id);
    const m = await hub.media.retrim(id, body.trim);
    mediaHistory.saved(cur, m, by(req));
    return m;
  });
  // An SVG's still sent after the SVG (field "raster"): the resumable upload carries the SVG alone, then the
  // uploading client draws its still and sends it here (design/12 "Media pipeline", MediaService.attachStill).
  route('PUT', '/media/:id/still', 'decks', 'light', { of: 'media', need: 'edit' }, async (req) => {
    await room(req);
    const id = params(req).id!;
    const { files } = await readMultipart(hub, req, { maxFiles: 1, limit: MAX_SVG_RASTER_BYTES });
    try {
      const raster = files[0];
      if (raster?.fieldname !== 'raster') throw badRequest('Send the still image alone.');
      assertPinned(id);
      return await hub.media.attachStill(id, raster);
    } finally {
      await Promise.all(files.map((f) => rm(f.path, { force: true })));
    }
  });

  // Resumable uploads: create, then PATCH chunks with Upload-Offset; the last chunk returns the Media.
  route('POST', '/media/uploads', 'decks', 'light', 'filtered', async (req, reply) => {
    const b = validate(UploadCreate, req.body);
    await hub.disk.assertRoom(b.size);
    const id = newId();
    const now = Date.now();
    lib.db
      .prepare(
        `INSERT INTO uploads (id, name, size, offset, fields, created_at, updated_at) VALUES (?, ?, ?, 0, ?, ?, ?)`,
      )
      .run(
        id,
        b.name,
        b.size,
        JSON.stringify({
          isBackground: b.isBackground,
          tags: b.tags,
          by: uploader(req),
          id: b.id,
          loop: b.loop,
          kept: b.kept,
        }),
        now,
        now,
      );
    await appendFile(join(hub.store.uploads, `${id}.part`), '');
    reply.header('Upload-Offset', '0');
    return reply.code(201).send({ id, offset: 0, size: b.size });
  });
  /**
   * Whose a resumable upload is: a person's (on any of their devices), a booth computer's (locked and opened again it has
   * another session, and the upload goes on), or a PIN session's. Without accounts, anyone's.
   */
  const uploader = (req: FastifyRequest): string | undefined => {
    const p = req.principal;
    return req.viewer.kind === 'all' || p?.kind !== 'session'
      ? undefined
      : (p.person?.id ?? p.booth?.id ?? p.sessionId);
  };
  const uploadRow = (req: FastifyRequest) => {
    const row = lib.db.prepare(`SELECT * FROM uploads WHERE id = ?`).get(params(req).id!) as
      | { id: string; name: string; size: number; offset: number; fields: string }
      | undefined;
    if (
      !row ||
      (req.viewer.kind !== 'all' && (JSON.parse(row.fields) as { by?: string }).by !== uploader(req))
    )
      throw notFound('This upload has expired. Upload the file again.');
    return row;
  };
  route('GET', '/media/uploads/:id', 'decks', 'light', 'filtered', async (req, reply) => {
    const row = uploadRow(req);
    reply.header('Upload-Offset', String(row.offset));
    return { id: row.id, offset: row.offset, size: row.size };
  });
  route('PATCH', '/media/uploads/:id', 'decks', 'light', 'filtered', async (req, reply) => {
    // The .part and its row stay when this is refused: the upload resumes when room is made.
    await room(req);
    const row = uploadRow(req);
    const offset = Number(req.headers['upload-offset']);
    if (!Number.isInteger(offset) || offset !== row.offset) {
      reply.header('Upload-Offset', String(row.offset));
      throw new HttpError(409, 'offset_mismatch', 'The upload lost its place. Try again.', {
        offset: row.offset,
      });
    }
    const path = join(hub.store.uploads, `${row.id}.part`);
    const body = req.body as Readable | Buffer | undefined;
    const src = (async function* (): AsyncGenerator<Buffer> {
      if (body && typeof (body as Readable).pipe === 'function') yield* body as Readable;
      else if (body) yield Buffer.from(body as Buffer);
      // The bytes took a while: thrown here, none of them stay.
      req.askAgain();
    })();
    // Keeps only whole, acknowledged bytes: a PATCH that fails leaves the .part at row.offset.
    const added = await hub.store.appendPart(path, row.offset, row.size - row.offset, src);
    const newOffset = row.offset + added;
    lib.db
      .prepare(`UPDATE uploads SET offset = ?, updated_at = ? WHERE id = ?`)
      .run(newOffset, Date.now(), row.id);
    reply.header('Upload-Offset', String(newOffset));
    if (newOffset < row.size) return reply.code(204).send();
    lib.db.prepare(`DELETE FROM uploads WHERE id = ?`).run(row.id);
    const fields = JSON.parse(row.fields) as {
      isBackground?: boolean;
      tags?: string[];
      id?: string;
      loop?: boolean;
      kept?: boolean;
    };
    if (fields.kept) {
      const hash = await keepDeckFile(hub.store, { path });
      lib.access.uploaded(req.viewer, hash);
      return reply.code(201).send({ hash });
    }
    const m = await hub.media.ingest({ path }, row.name, {
      ...(fields.id ? { title: row.name } : {}),
      isBackground: fields.isBackground,
      tags: fields.tags,
      loop: fields.loop,
      ...ownId(req, fields.id),
    });
    return reply.code(201).send(m);
  });

  // ---------------- fonts ----------------
  route('GET', '/fonts', 'decks', 'view', 'filtered', async (req) => {
    const decks = lib.access.visible(req.viewer, 'presentation', appOf(req));
    // A face a deck brought along is the deck's.
    return lib.listFonts().filter((f) => !decks || !f.scope || decks.has(f.scope));
  });
  route('POST', '/fonts/upload', 'decks', 'full', 'none', async (req, reply) => {
    await room(req);
    const { files, fields } = await readMultipart(hub, req, { limit: 50 * 1024 * 1024 });
    if (!files.length) throw badRequest('No font file in the upload');
    const out = [];
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i]!;
        out.push(await hub.fonts.addUpload(f, f.filename, files.length === 1 ? fields : {}));
        files[i] = { ...f, path: '' };
      }
    } finally {
      await Promise.all(files.filter((f) => f.path).map((f) => rm(f.path, { force: true })));
    }
    return reply.code(201).send(out);
  });
  route('DELETE', '/fonts/:id', 'edit', 'full', 'none', async (req, reply) => {
    const deck = lib.getFont(params(req).id!)?.scope;
    if (deck && !lib.access.may(req.viewer, 'presentation', deck, 'view')) throw gone('font');
    if (!(await hub.fonts.remove(params(req).id!))) throw gone('font');
    return reply.code(204).send();
  });
  route('GET', '/fonts/google/search', 'decks', 'full', 'none', async (req) =>
    searchGoogleFonts(String((req.query as Record<string, unknown>).q ?? '').slice(0, 100)),
  );
  route('POST', '/fonts/google', 'decks', 'full', 'none', async (req, reply) => {
    await room(req);
    const b = validate(z.object({ family: z.string().min(1).max(100) }).strict(), req.body);
    return reply.code(202).send(hub.fonts.queueGoogle(b.family));
  });
  // Font matches (`@ordo/domain` standins.ts): text of a missing family changes on every screen, so not during a service.
  const assertFontsChangeable = () => {
    if (live.mode() === 'live') throw locked(FONTS_LIVE_MESSAGE);
  };
  route('POST', '/fonts/matches', 'edit', 'full', 'none', async (req, reply) => {
    assertFontsChangeable();
    await room(req);
    const b = validate(FontMatchesReq, req.body);
    return reply.code(202).send(hub.fonts.queueMatches(b.families));
  });
  route('DELETE', '/fonts/matches/:family', 'edit', 'full', 'none', async (req, reply) => {
    assertFontsChangeable();
    if (!(await hub.fonts.removeMatch(params(req).family!))) throw gone('font match');
    return reply.code(204).send();
  });

  // ---------------- imports ----------------
  route('POST', '/import/songselect', 'edit', 'full', 'booth', async (req, reply) => {
    await room(req);
    let text: string;
    let title: string | undefined;
    if (req.isMultipart()) {
      const { files, fields } = await readMultipart(hub, req, { maxFiles: 1, limit: 2 * 1024 * 1024 });
      const f = files[0];
      if (!f) throw badRequest('No file');
      const { readFile } = await import('node:fs/promises');
      const buf = await readFile(f.path);
      await rm(f.path, { force: true });
      text =
        buf[0] === 0xff && buf[1] === 0xfe
          ? buf.subarray(2).toString('utf16le')
          : buf[0] === 0xfe && buf[1] === 0xff
            ? Buffer.from(buf.subarray(2)).swap16().toString('utf16le')
            : buf.toString('utf8');
      title = fields.title;
    } else {
      const b = validate(SongselectBody, req.body);
      text = b.text;
      title = b.title;
    }
    const song = asBooth(req.viewer, () => hub.imports.songselect(text, { title, by: by(req) }));
    return reply.code(201).send(song);
  });
  route('POST', '/import/pro7', 'edit', 'full', 'booth', async (req, reply) => {
    await room(req);
    // A ProPresenter Configuration goes into the settings: only who may `PUT /settings` brings one in.
    const maySet = sessionRole(req.principal) === 'operate';
    if (req.isMultipart()) {
      const { files, fields } = await readMultipart(hub, req, { maxFiles: 1 });
      const f = files[0];
      if (!f) throw badRequest('No file');
      const existing = Pro7ExistingField.safeParse(fields.existing || undefined);
      if (!existing.success) {
        await rm(f.path, { force: true });
        throw badRequest('existing is "keep" or "overwrite"');
      }
      const head = await readHead(f.path);
      const s = sniff(head);
      const isZip = s?.kind === 'zip';
      const isPro = /\.(pro|proplaylist|probundle)$/i.test(f.filename);
      if (!isZip && !isPro) {
        await rm(f.path, { force: true });
        throw new HttpError(
          415,
          'unsupported',
          'Upload a .pro, .proPlaylist, .probundle, or .zip file of the ProPresenter library.',
        );
      }
      // A single document is read into memory by the job: past MAX_INLINE_BYTES it is refused here, unread.
      if (!isZip) {
        const size = (await stat(f.path)).size;
        if (size > MAX_INLINE_BYTES) {
          await rm(f.path, { force: true });
          throw pro7TooLarge(f.filename, size);
        }
      }
      const job = asBooth(req.viewer, () =>
        hub.imports.queuePro7FromUpload(f.path, f.filename, maySet, existing.data),
      );
      return reply.code(202).send(job);
    }
    const b = validate(
      z.object({ path: z.string().min(1).max(1000), existing: Pro7ExistingField }).strict(),
      req.body,
    );
    return reply
      .code(202)
      .send(await asBooth(req.viewer, () => hub.imports.queuePro7FromPath(b.path, maySet, b.existing)));
  });
  route('POST', '/import/document', 'decks', 'full', 'filtered', async (req, reply) => {
    await room(req);
    // A scene parsed in the browser (`clientScene`) is optional: past `CLIENT_SCENE_LIMITS.bytes` it is dropped
    // before it is stored, and the hub parses the deck itself (design/27 §12).
    const { files, fields, dropped } = await readMultipart(hub, req, {
      maxFiles: 2,
      limit: 1024 ** 3,
      optional: { clientScene: CLIENT_SCENE_LIMITS.bytes },
    });
    if (dropped.length)
      hub.log.info({ fields: dropped }, 'import/document: a client scene over its size bound was dropped');
    const f = files.find((x) => x.fieldname !== 'clientScene') ?? files[0];
    const sceneFile = files.find((x) => x.fieldname === 'clientScene' && x !== f);
    const cleanupFiles = async () => {
      await Promise.all(files.map((x) => rm(x.path, { force: true })));
    };
    if (!f) {
      await cleanupFiles();
      throw badRequest('No document');
    }
    // How a PowerPoint is imported (optional form fields): editable slides unless pictures are asked for.
    let form: DocumentImportForm;
    try {
      form = documentImportForm(fields, hub.cfg.pptxPreviewRetired ?? PPTX_PREVIEW_RETIRED);
      if (form.into?.folderId) lib.access.needFolder(req.viewer, form.into.folderId);
    } catch (e) {
      await cleanupFiles();
      throw e;
    }
    const what = documentKind(await readHead(f.path), f.filename);
    if ('refused' in what) {
      await cleanupFiles();
      throw new HttpError(415, 'unsupported', what.refused);
    }
    const kind = what.kind;
    // M9: what this hub's tools cannot do is refused before anything is stored (the upload removed first).
    const tools = hub.imports.tools;
    await tools.settled();
    if (kind === 'pptx' && form.renderer === 'libreoffice')
      try {
        needLibreOffice(tools, NO_LIBREOFFICE_PICTURES);
      } catch (e) {
        await cleanupFiles();
        throw e;
      }
    if (kind === 'pdf' && !tools.has('pdftoppm')) {
      await cleanupFiles();
      throw new HttpError(501, 'pdf_unavailable', NO_PDF_IMPORT);
    }
    const ref = await hub.store.put(f.path, {
      ext: kind,
      mime: kind === 'pdf' ? 'application/pdf' : PPTX_MIME,
      hash: f.hash,
      bytes: f.bytes,
    });
    lib.access.uploaded(req.viewer, ref.hash);
    if (kind === 'pptx' && form.renderer === 'native') {
      let sceneHash: string | undefined;
      if (sceneFile) {
        const sceneRef = await hub.store.put(sceneFile.path, {
          ext: 'json',
          mime: 'application/json',
          hash: sceneFile.hash,
          bytes: sceneFile.bytes,
        });
        sceneHash = sceneRef.hash;
      }
      return reply
        .code(202)
        .send(hub.imports.pptx.queueNative(ref.hash, f.filename, form.options, sceneHash, form.into));
    }
    if (sceneFile) await rm(sceneFile.path, { force: true });
    // A PDF is always pictures: the PowerPoint choice does not apply to it.
    const renderer = form.renderer === 'native' ? 'libreoffice' : form.renderer;
    return reply.code(202).send(hub.imports.queueDocument(ref.hash, f.filename, kind, renderer, form.into));
  });

  // What this hub's server tools allow (design/27 M9: LibreOffice is optional): the operator offers only what
  // works. Not in the public /health: no tool versions to the world.
  route('GET', '/capabilities', 'decks', 'full', 'none', async () => {
    await hub.imports.tools.settled();
    return capabilitiesAnswer();
  });

  // ---------------- jobs ----------------
  route('GET', '/jobs', 'decks', 'full', 'filtered', async (req) =>
    hub.jobs.list(undefined, lib.access.visible(req.viewer, 'job', appOf(req))?.keys()),
  );
  route('GET', '/jobs/:id', 'decks', 'full', { of: 'job', need: 'view' }, async (req) =>
    hub.jobs.get(params(req).id!),
  );

  // ---------------- Bible passages (design/31 W12) ----------------
  route('GET', '/bible', 'decks', 'light', 'none', async () => ({
    configured: bible.configured(),
    ...(await bible.translations()),
  }));
  // All of the Bible that comes with ordo, for a computer that runs services without the hub (design/42 step 8).
  route('GET', '/bible/text', 'operate', 'full', 'none', async (_req, reply) =>
    reply.type('application/json').send(await readFile(webProtestantFile())),
  );
  route('GET', '/bible/credits', 'decks', 'light', 'none', () => bible.credits());
  route('GET', '/bible/passage', 'decks', 'light', 'none', async (req) => {
    const q = validate(
      z.object({ translation: z.string().max(20), ref: z.string().max(100) }).strict(),
      req.query,
    );
    const ref = readTypedRef(q.ref);
    if (!ref) throw badRequest('That is not a passage ordo can read. Write it like "John 3:16-18".');
    return bible.passage(q.translation, ref.parts);
  });
  // Write only: a key is never sent back to any browser.
  route('PUT', '/bible/keys', 'operate', 'full', 'none', async (req) => {
    const key = z
      .string()
      .max(500)
      .regex(/^[\x21-\x7e\s]*$/)
      .nullable()
      .optional();
    bible.setKeys(validate(z.object({ esv: key, apiBible: key }).strict(), req.body));
    return { configured: bible.configured(), ...(await bible.translations()) };
  });

  // ---------------- settings and outputs ----------------
  route('GET', '/settings', 'decks', 'view', 'filtered', async (req) => {
    const s = settingsFor(lib.getSettings(roomFor(lib, req.raw)), req.viewer);
    return sessionRole(req.principal) === 'operate' ? s : stripTokens(s);
  });
  route('GET', '/settings/:key', 'decks', 'view', 'filtered', async (req) => {
    const key = params(req).key as SettingsKey;
    if (!SETTINGS_KEYS.includes(key)) throw notFound(`Unknown setting ${key}`);
    // What is Booth's reads as it is out of the box for whoever has no Booth, as in the snapshot.
    const v = mayBooth(req.viewer)
      ? lib.getSetting(key, roomFor(lib, req.raw))
      : settingsFor(lib.getSettings(), req.viewer)[key];
    return key === 'outputs' && sessionRole(req.principal) !== 'operate'
      ? (v as Output[]).map(({ token: _t, ...o }) => o)
      : v;
  });
  const settingsKey = (req: FastifyRequest): SettingsKey => {
    const key = params(req).key as SettingsKey;
    if (!SETTINGS_KEYS.includes(key)) throw notFound(`Unknown setting ${key}`);
    return key;
  };
  /** Checks a settings document as whoever sends it may save it, and saves it. */
  const saveSetting = (req: FastifyRequest, key: SettingsKey, sent: unknown) => {
    if (
      key === 'guests' &&
      hub.cfg.accounts.on &&
      !(req.principal?.kind === 'session' && req.principal.person?.admin === true)
    )
      throw forbidden('Only an admin can change Guest Decks access.');
    const room = roomFor(lib, req.raw);
    let value = sent as Settings[SettingsKey];
    if (key === 'outputs') {
      if (!Array.isArray(value)) throw badRequest('outputs must be an array');
      const cur = new Map(lib.getSetting('outputs', room).map((o) => [o.id, o]));
      // Tokens are only changed by rotation; new outputs get a fresh one.
      value = (value as Output[]).map((o) => ({
        ...o,
        id: o.id || newId(),
        token: cur.get(o.id)?.token ?? newToken(),
      }));
      const ids = new Set<string>();
      for (const o of value as Output[]) {
        if (ids.has(o.id)) throw badRequest(`Two screens in the list are the same one (${o.name})`);
        ids.add(o.id);
      }
      assertOneAudioMaster(value as Output[]);
    }
    checkSharedMedia(lib, req.viewer, value, lib.getSetting(key, room));
    return lib.putSetting(key, value, by(req), room);
  };
  route('PUT', '/settings/:key', 'operate', 'full', 'none', async (req) => {
    const key = settingsKey(req);
    return saveSetting(req, key, validate(SETTINGS_BODY[key], req.body, key));
  });
  // What the pages send (design/39 step 0): the document as it was when the change was made, and with the change. Only
  // the change goes in, so two people who save different things in one document both keep theirs.
  route('PATCH', '/settings/:key', 'operate', 'full', 'none', async (req) => {
    const key = settingsKey(req);
    const { base, value } = validate(SettingsChange, req.body);
    const [was, is] = [base, value].map((v) => validate(SETTINGS_BODY[key], v, key));
    return writeTx(lib.db, () => {
      const now = lib.getSetting(key, roomFor(lib, req.raw));
      const next = mergeById<unknown>(was, is, now);
      return saveSetting(
        req,
        key,
        key === 'outputs' ? oneAudioMaster(is as Output[], next as Output[]) : next,
      );
    });
  });
  route('GET', '/settings/:key/revisions', 'operate', 'full', 'none', async (req) =>
    savedByName(req.viewer, lib.settingsHistory.list(settingsKey(req), roomFor(lib, req.raw))),
  );
  route('POST', '/settings/:key/restore/:rev', 'operate', 'full', 'none', async (req) => {
    const key = settingsKey(req);
    const room = roomFor(lib, req.raw);
    return writeTx(lib.db, () => {
      let value: unknown = lib.settingsHistory.revision(
        key,
        Number(params(req).rev),
        lib.getSetting(key, room),
        room,
      );
      const there = (id: string | undefined) => !id || !!lib.media.get(id);
      if (key === 'looks') {
        const old = (value as Look[]).map(({ holdingMediaId, ...l }) =>
          there(holdingMediaId) && holdingMediaId ? { ...l, holdingMediaId } : l,
        );
        // A look made since that a screen uses stays.
        const used = new Set(lib.allOutputs().map((o) => o.lookId));
        const ids = new Set(old.map((l) => l.id));
        value = [...old, ...lib.getSetting('looks').filter((l) => used.has(l.id) && !ids.has(l.id))];
      } else if (key === 'outputs') {
        const looks = new Set(lib.getSetting('looks').map((l) => l.id));
        const lost = (value as Output[]).find((o) => !looks.has(o.lookId));
        if (lost)
          throw conflict(
            `“${lost.name}” had a look that was deleted since. Restore an earlier version of the looks first.`,
          );
      } else if (key === 'music') {
        value = (value as MusicPlaylist[]).map((l) => ({
          ...l,
          songs: l.songs.filter((s) => there(s.mediaId)),
        }));
      } else if (key === 'general') {
        const { logoMediaId, defaultThemeId, ...g } = value as Settings['general'];
        value = {
          ...g,
          ...(logoMediaId && there(logoMediaId) ? { logoMediaId } : {}),
          ...(defaultThemeId && lib.themes.get(defaultThemeId) ? { defaultThemeId } : {}),
        };
      }
      return saveSetting(req, key, value);
    });
  });
  route('POST', '/outputs/:id/token/rotate', 'operate', 'full', 'none', async (req) => {
    const id = params(req).id!;
    const room = roomFor(lib, req.raw);
    const outputs = lib.getSetting('outputs', room);
    const o = outputs.find((x) => x.id === id);
    if (!o) throw gone('screen');
    const next = { ...o, token: newToken() };
    lib.putSetting(
      'outputs',
      outputs.map((x) => (x.id === id ? next : x)),
      undefined,
      room,
    );
    hub.disconnectOutput(id, 'token-rotated');
    hub.log.info({ output: id }, 'output token rotated');
    return next;
  });
  // ---------------- rooms (design/39 §4) ----------------
  const mayChangeRooms = () => {
    if (!hub.roomsChanged) throw conflict('This hub runs as one process (--single) and has one room.');
    if (hub.live.mode() === 'live' || !hub.live.known())
      throw conflict('A service is live. Add or remove rooms when no service runs.');
  };
  const roomAt = (req: FastifyRequest) => {
    const r = lib.rooms().find((x) => x.id === params(req).id);
    if (!r) throw gone('room');
    return r;
  };
  const checkRooms = (rooms: Room[]) => {
    const names = rooms.map((r) => r.name.toLowerCase());
    if (new Set(names).size < names.length) throw conflict('Two rooms cannot have the same name.');
    const ids = new Set(rooms.map((r) => r.id));
    return rooms.map((r) => ({ ...r, shares: r.shares.filter((id) => id !== r.id && ids.has(id)) }));
  };
  route('POST', '/rooms', 'operate', 'full', 'none', async (req): Promise<Room> => {
    const { first, ...b } = validate(RoomBody, req.body);
    mayChangeRooms();
    const now = lib.rooms();
    if (!now.length && !first) throw badRequest('Say what the room you have now is called.');
    if (now.length >= ROOMS_MAX) throw conflict(`There can be ${ROOMS_MAX} rooms.`);
    const rooms = now.length ? now : [Room.parse({ id: MAIN_ROOM, name: first })];
    const slug = b.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 24);
    const id =
      !slug || rooms.some((r) => r.id === slug)
        ? `${slug || 'room'}-${newId().slice(-6).toLowerCase()}`
        : slug;
    const room = Room.parse({ ...b, id });
    lib.putRooms(checkRooms([...rooms, room]));
    hub.roomsChanged?.();
    hub.log.info({ room: id }, 'room added');
    return room;
  });
  route('PATCH', '/rooms/:id', 'operate', 'full', 'none', async (req): Promise<Room> => {
    const b = validate(RoomBody.omit({ first: true }).partial(), req.body);
    const next = Room.parse({ ...roomAt(req), ...b });
    lib.putRooms(checkRooms(lib.rooms().map((r) => (r.id === next.id ? next : r))));
    return next;
  });
  route('DELETE', '/rooms/:id', 'operate', 'full', 'none', async (req) => {
    const { id } = roomAt(req);
    mayChangeRooms();
    if (id === MAIN_ROOM) throw conflict('The first room cannot be removed.');
    lib.putRooms(checkRooms(lib.rooms().filter((r) => r.id !== id)));
    hub.roomsChanged?.();
    hub.log.info({ room: id }, 'room removed');
    return { ok: true };
  });
  // ---------------- files ----------------
  /**
   * The files of a deck that was imported while the hub was away (design/42 §5): its PowerPoint and its shapes' outlines,
   * each named by what is in it. The deck that names them follows; until then nobody can open them.
   */
  route('POST', '/files/kept', 'decks', 'full', 'filtered', async (req, reply) => {
    await room(req);
    const { files } = await readMultipart(hub, req);
    const hashes: string[] = [];
    try {
      for (const f of files) {
        const hash = await keepDeckFile(hub.store, f);
        lib.access.uploaded(req.viewer, hash);
        hashes.push(hash);
      }
    } finally {
      await Promise.all(files.map((f) => rm(f.path, { force: true })));
    }
    return reply.code(201).send({ hashes });
  });
  route('POST', '/files/have', 'decks', 'light', 'filtered', async (req) => {
    const { hashes } = validate(
      z.object({ hashes: z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(5000) }).strict(),
      req.body,
    );
    // One that they may not open is as good as none: they send theirs, which shows that they have it.
    return { have: hashes.filter((h) => !!lib.getFile(h) && lib.access.mayOpenFile(req.viewer, h)) };
  });
  const pastFiles = new PastFiles(lib, cfg.dataDir);
  route('GET', '/files/:hash', 'any', 'view', 'filtered', async (req, reply) => {
    const hash = params(req).hash!;
    if (!/^[0-9a-f]{64}$/.test(hash)) throw notFound();
    const f = lib.getFile(hash);
    // An output draws what the service shows it, whatever that is, and Booth sees what it draws, whatever was unshared
    // since. Anyone else opens what something in their sight names.
    const may =
      req.principal?.kind === 'token' ||
      (mayBooth(req.viewer) && hub.live.serves?.(hash) === true) ||
      lib.access.mayOpenFile(req.viewer, hash) ||
      (mayBooth(req.viewer) && (await pastFiles.shows(hash)));
    if (!f || !may) throw notFound();
    return sendFile(req, reply, hub.store.abs(f.path), {
      mime: f.mime,
      etag: `"${hash}"`,
      cacheControl: 'private, max-age=31536000, immutable',
      download: isActiveMime(f.mime),
    });
  });

  // A slide file's page or head (design/29 §1.3): canonical JSON, at most 256 KiB a page, checked in the CPU pool.
  // Pages first, then the head; the hub names a part by what it stores and refuses a name that differs.
  route(
    'PUT',
    '/files/slide/:hash',
    'decks',
    'full',
    'filtered',
    async (req, reply) => {
      await room(req);
      const hash = params(req).hash!;
      if (!/^[0-9a-f]{64}$/.test(hash)) throw badRequest('The name is the SHA-256 of the part', 'bad_name');
      const body = req.body;
      if (!body || typeof body !== 'object' || Array.isArray(body))
        throw badRequest('Send a slide page or head as JSON', 'bad_page');
      const isHead = Array.isArray((body as { pages?: unknown }).pages);
      const out = isHead
        ? await hub.slideFiles.putHead(hash, body, req.viewer)
        : await hub.slideFiles.putPage(hash, body, req.viewer);
      return reply.code(out.status).send({
        hash: out.hash,
        bytes: out.bytes,
        ...(out.count !== undefined ? { count: out.count } : {}),
      });
    },
    { bodyLimit: SLIDE_PART_BODY_LIMIT },
  );

  // The pictures of pre-rendered slides (design/29 §1.3): a cache the screens can do without, so never an edit:
  // accepted for a locked presentation too, paused for the others while a service is live.
  const KEY_RE = /^[0-9a-f]{64}$/;
  route(
    'PUT',
    '/presentations/:id/prerenders/:key',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      await room(req);
      const { id, key } = params(req);
      const q = req.query as Record<string, unknown>;
      const body = req.body as Readable | undefined;
      if (!body || typeof body.pipe !== 'function')
        throw badRequest('Send the image as image/png or image/webp.', 'bad_picture');
      const madeBy = typeof q.madeBy === 'string' && q.madeBy ? q.madeBy.slice(0, 120) : undefined;
      try {
        const out = await hub.prerenders.put(id!, KEY_RE.test(key!) ? key! : '', Number(q.size), body, {
          role: sessionRole(req.principal) ?? 'edit',
          madeBy,
          still: () => void req.askAgain(),
          // The optional kind of the picture (hook H4): 'slide' is the only one yet; any other value is refused 400.
          kind: typeof q.kind === 'string' ? q.kind : undefined,
        });
        return reply.code(out.status).send(out.body);
      } catch (e) {
        // A body refused part-way (past 32 MiB) leaves unread bytes on the connection: close it with the answer, or
        // the next request on it is read as the rest of the body.
        if (e instanceof HttpError && e.status === 413) reply.header('Connection', 'close');
        throw e;
      }
    },
  );
  route(
    'GET',
    '/presentations/:id/prerenders',
    'decks',
    'full',
    { of: 'presentation', need: 'view' },
    async (req) => hub.prerenders.list(params(req).id!),
  );
  route(
    'DELETE',
    '/presentations/:id/prerenders/:key',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req, reply) => {
      const { id, key } = params(req);
      // validated before the lock check, so a malformed call is 400 in both modes (`size=abc` deleted nothing and said 204)
      if (!KEY_RE.test(key!)) throw badRequest('key is 64 hex characters', 'bad_key');
      const raw = (req.query as Record<string, unknown>).size;
      const size = raw === undefined ? undefined : Number(raw);
      if (size !== undefined && !PICTURE_SIZES[size])
        throw badRequest('size is 3840, 1920 or 640', 'bad_size');
      await hub.prerenders.remove(id!, key!, size);
      return reply.code(204).send();
    },
  );
  route(
    'POST',
    '/presentations/:id/prerenders/:key/failed',
    'decks',
    'full',
    { of: 'presentation', need: 'edit' },
    async (req) => {
      const b = validate(
        z.object({ reason: z.string().min(1).max(200), madeBy: z.string().max(120).optional() }).strict(),
        req.body,
      );
      const { id, key } = params(req);
      if (!KEY_RE.test(key!)) throw badRequest('key is 64 hex characters', 'bad_key');
      hub.prerenders.fail(id!, key!, b.reason, b.madeBy);
      return { ok: true };
    },
  );

  // ---------------- diagnostics, backups ----------------
  route('GET', '/diagnostics/export', 'operate', 'full', 'filtered', async (_req, reply) => {
    const zip = new JSZip();
    const s = stripTokens(lib.getSettings());
    const d = await hub.liveDiag();
    // It goes to whoever helps with a problem, so what Booth does not have is not in it (design/34 §6).
    const redact = redactor(lib);
    const booths = lib.access.on ? lib.access.visible({ kind: 'pin' }, 'job') : undefined;
    const add = (name: string, text: string) => zip.file(name, redact(text));
    add('logs.ndjson', hub.ring.snapshot().join('\n'));
    if (d?.log) add('logs-live.ndjson', d.log.join('\n'));
    add('journal.json', JSON.stringify(d?.journal ?? 'the live process did not answer', null, 1));
    add('settings.json', JSON.stringify(s, null, 1));
    add('health.json', JSON.stringify(d?.health ?? {}, null, 1));
    add('capabilities.json', JSON.stringify(capabilitiesAnswer(), null, 1));
    add(
      'hub.json',
      JSON.stringify(
        {
          version: APP_VERSION,
          node: process.version,
          uptimeS: Math.round(process.uptime()),
          domain: cfg.domain,
          seq: d?.seq,
          mode: d?.mode ?? live.mode(),
          playlist: d?.playlist,
          sockets: d?.sockets,
          live: d?.extra,
          processes: hub.diagExtra?.(),
          jobs: hub.jobs.list(50).map((j) => ({
            id: j.id,
            kind: j.kind,
            state: j.state,
            // An error quotes the file: a person's own import keeps its reason to itself.
            error: j.error && booths && !booths.has(j.id) ? '[private]' : j.error,
            updatedAt: j.updatedAt,
          })),
          backups: (await hub.backups.list()).files.slice(0, 10),
          exportedAt: new Date().toISOString(),
        },
        null,
        1,
      ),
    );
    const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
    reply.header(
      'Content-Disposition',
      `attachment; filename="ordo-diagnostics-${new Date().toISOString().slice(0, 19).replace(/:/g, '')}.zip"`,
    );
    reply.header('Cache-Control', 'no-store');
    return reply.type('application/zip').send(buf);
  });
  route('POST', '/backup/run', 'admin', 'full', 'none', async () => hub.backups.run());
  route('GET', '/backup/list', 'admin', 'full', 'none', async () => hub.backups.list());
}

/**
 * Exactly one output window plays audio (design/18): the hub accepts `media.ended` only from it, so the
 * outputs list must name exactly one audio master, and it must be an output (not the stage) that is enabled.
 */
export function assertOneAudioMaster(
  outputs: Pick<Output, 'kind' | 'audioMaster' | 'enabled' | 'name'>[],
): void {
  const masters = outputs.filter((o) => o.audioMaster);
  if (masters.length !== 1)
    throw badRequest(
      masters.length === 0
        ? 'One screen has to play the sound; none is set.'
        : `Only one screen can play the sound; ${masters.length} are set (${masters.map((m) => m.name).join(', ')}).`,
      'audio_master',
    );
  const m = masters[0]!;
  if (m.kind === 'stage') throw badRequest('The stage screen cannot play the sound.', 'audio_master');
  if (m.enabled === false)
    throw badRequest(
      `${m.name} plays the sound but is turned off. Turn it on, or choose another screen for the sound.`,
      'audio_master',
    );
}

/** Startup cleanup of uploads/ and tmp/. Returns how many orphaned multipart .part files were removed. */
export async function cleanupStaleUploads(hub: Pick<Ctx, 'lib' | 'store' | 'cfg'>): Promise<number> {
  const cutoff = Date.now() - 7 * 86400_000;
  const rows = hub.lib.db.prepare(`SELECT id FROM uploads WHERE updated_at < ?`).all(cutoff) as {
    id: string;
  }[];
  for (const r of rows) {
    await rm(join(hub.store.uploads, `${r.id}.part`), { force: true });
    hub.lib.db.prepare(`DELETE FROM uploads WHERE id = ?`).run(r.id);
  }
  // A multipart upload streams into uploads/<id>.part with no row; a library process that died mid-upload
  // (or a client that vanished while it was killed) leaves it behind. At startup nothing is receiving, so
  // every .part without a row is an orphan; resumable uploads (with a row) keep theirs.
  const { readdir } = await import('node:fs/promises');
  const resumable = new Set(
    (hub.lib.db.prepare(`SELECT id FROM uploads`).all() as { id: string }[]).map((r) => `${r.id}.part`),
  );
  let orphans = 0;
  for (const f of await readdir(hub.store.uploads).catch(() => [] as string[])) {
    if (!f.endsWith('.part') || resumable.has(f)) continue;
    await rm(join(hub.store.uploads, f), { force: true });
    orphans++;
  }
  // tmp/ only ever holds scratch files of jobs in flight (partial transcodes, inflated imports). Every job
  // that was running is re-queued on start and begins again, so everything in it is garbage now.
  const tmp = join(hub.cfg.dataDir, 'tmp');
  for (const f of await readdir(tmp).catch(() => [] as string[]))
    await rm(join(tmp, f), { recursive: true, force: true });
  return orphans;
}

/**
 * The stored presentations that name a media item (backgrounds, pictures, imported pages, reference
 * pictures, clips): any JSON string equal to its id, so fields added later are covered too. Prefiltered in
 * SQL, title order, at most `limit`.
 */
export function presentationsUsingMedia(
  lib: Library,
  mediaId: string,
  limit = 1000,
): { id: string; title: string }[] {
  const quoted = JSON.stringify(mediaId);
  const like = `%${quoted.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = lib.db
    .prepare(`SELECT id, title, json FROM presentations WHERE json LIKE ? ESCAPE '\\' ORDER BY title, id`)
    .all(like) as { id: string; title: string; json: string }[];
  const out: { id: string; title: string }[] = [];
  for (const r of rows) {
    if (!r.json.includes(quoted)) continue;
    out.push({ id: r.id, title: r.title });
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * The playlists whose items use a media item, by name: any JSON string equal to its id (a media item, an
 * item's background or its music), the same test as `presentationsUsingMedia`.
 */
export function playlistsUsingMedia(
  lib: Library,
  mediaId: string,
  limit = 1000,
): { id: string; name: string }[] {
  const quoted = JSON.stringify(mediaId);
  const like = `%${quoted.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const rows = lib.db
    .prepare(`SELECT id, name, json FROM playlists WHERE json LIKE ? ESCAPE '\\' ORDER BY name, id`)
    .all(like) as { id: string; name: string; json: string }[];
  const out: { id: string; name: string }[] = [];
  for (const r of rows) {
    if (!r.json.includes(quoted)) continue;
    out.push({ id: r.id, name: r.name });
    if (out.length >= limit) break;
  }
  return out;
}

/** "the presentation “A”", "3 playlists: “A”, “B”, “C”" (five named at most). */
function usersText(kind: string, names: string[]): string {
  const shown = names.slice(0, 5).map((n) => `"${n}"`);
  const more = names.length > shown.length ? ` and ${names.length - shown.length} more` : '';
  const what = names.length === 1 ? `the ${kind}` : `${names.length} ${kind}s:`;
  return `${what} ${shown.join(', ')}${more}`;
}

/** What the operator shows before deleting media that presentations or playlists use. */
function mediaInUseMessage(
  name: string,
  users: { title: string }[],
  lists: { name: string }[] = [],
  more = 0,
): string {
  const parts = [
    ...(users.length
      ? [
          usersText(
            'presentation',
            users.map((u) => u.title),
          ),
        ]
      : []),
    ...(lists.length
      ? [
          usersText(
            'playlist',
            lists.map((l) => l.name),
          ),
        ]
      : []),
  ];
  // A playlist's music is left out with a warning at Go live; a missing picture or media item refuses it.
  const after = lists.length
    ? 'Until it is replaced, they will go live without it or will not be able to go live.'
    : 'They cannot go live until it is replaced.';
  if (more) {
    const hidden = `${more} ${more === 1 ? 'presentation or playlist' : 'presentations or playlists'} you cannot open`;
    return `"${name}" is used by ${[...parts, hidden].join(' and ')}, so it stays.`;
  }
  return `"${name}" is used by ${parts.join(' and ')}. ${after}`;
}

function isForced(query: unknown): boolean {
  const v = query && typeof query === 'object' ? (query as Record<string, unknown>).force : undefined;
  return v === '1' || v === 'true';
}
