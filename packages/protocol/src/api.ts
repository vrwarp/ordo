/**
 * HTTP API contract between the browser apps and the hub. Every role host (op, outN, stage, hub, or
 * localhost in dev) serves `/api/v1/*` and `/ws`, so apps always call their own origin.
 * Output and stage windows authenticate with the `x-ordo-token` header (or `?token=` on /ws and /files);
 * operate and edit roles use the `ordo_session` cookie obtained from POST /auth/pin.
 * Errors: non-2xx with `{ error: { code: string, message: string } }`.
 */
import {
  AudioSettings,
  type Font,
  GeneralSettings,
  GuestSettings,
  NewItemSettings,
  KeyMap,
  Look,
  type Media,
  Output,
  MotionSettings,
  MUSIC_PLAYLISTS_MAX,
  MusicPlaylist,
  PhoneSettings,
  type Plan,
  Room,
  type Presentation,
  SERVICE_PARTS_MAX,
  ServicePart,
  SurfaceSettings,
  type Theme,
  type ResolvedPlan,
  type LiveState,
  type GeneralSettings as General,
} from '@ordo/domain';
import type { AccessMap, ItemAccess, MeAccounts, MeBoothComputer, MePerson } from './accounts.ts';
import type { Role } from './index.ts';
import { z } from 'zod';

export const API_PREFIX = '/api/v1';

export type ApiError = { error: { code: string; message: string } };

/**
 * What a session may do beyond its role (design/28 §3.2): `full` is a session as before (the venue PC, an
 * iPad, a laptop); `light` (a phone) reads everything and writes presentations, plans, uploads, media names
 * and tags, and restores; `view` reads. A session that asked for no cap is `full`.
 */
export const SessionCap = z.enum(['full', 'light', 'view']);
export type SessionCap = z.infer<typeof SessionCap>;
/** The largest document a capped session (a phone) may import. */
export const PHONE_IMPORT_BYTES = 256 * 1024 ** 2;

/**
 * POST /auth/pin. `cap`: the cap a device asks for (a phone sends 'light', and only to a hub whose
 * `AuthMeRes.caps` lists it: an older hub answers 400 to the key). A capped sign-in is never remembered.
 */
export type AuthPinReq = { pin: string; remember?: boolean; cap?: SessionCap };
/** A capped sign-in answers role 'edit' whatever PIN matched, with its cap. */
export type AuthPinRes = { role: 'operate' | 'edit'; cap?: 'light' | 'view' };
/**
 * GET /auth/me. `cap`: a capped session's cap (absent: full). `caps`: the caps this hub grants, listed signed in
 * or not (absent: an older hub that grants none, so a client sends no `cap` to it).
 */
export type AuthMeRes = {
  role: Role | null;
  setupRequired: boolean;
  version: string;
  domain: string;
  cap?: 'light' | 'view';
  caps?: SessionCap[];
  /** Accounts (design/34), absent on a hub that has none: PINs only, as before. */
  accounts?: MeAccounts;
  /**
   * The person signed in. `role` is what they may do in Booth ('operate': run, 'edit': prepare) and `null` for one who
   * may not open Booth: Decks asks `person.decks`.
   */
  person?: MePerson;
  /** This browser is a booth computer, signed in or not. */
  boothComputer?: MeBoothComputer;
  /** Whether unauthenticated visitors may enter browser-local Guest Decks on this hub (off by default). */
  guestDecks?: boolean;
  /** The Google Cast application that shows a deck on a TV (design/46); absent: this hub has none. */
  cast?: string;
  /** Google Drive's file picker (design/48), for who is signed in; absent: this hub has none. */
  drive?: MeDrive;
};
/** What the page needs for Google's picker. None of it is a secret: the key works only on the hub's own addresses. */
export type MeDrive = {
  /** The OAuth client that asks for access to the chosen files. */
  clientId: string;
  /** The Picker API's key. */
  key: string;
  /** The Google Cloud project's number: the app the chosen files are opened to. */
  appId: string;
};
/** POST /drive/slides: a Google Slides deck as PowerPoint that is too large for the page to fetch itself. */
export type DriveSlidesReq = { id: string; token: string; resourceKey?: string };
export type SetupReq = { operatePin: string; editPin: string };

/**
 * Sent with `1` on every request of an ordo client (design/28 §4): the hub needs it on writes from capped
 * sessions always, and from signed-in full sessions once Phones is on (`Settings.phones.enabled`), so a page
 * made elsewhere cannot write with the venue's cookie. Without it such a write gets 403 `x_ordo_required`.
 */
export const HEADER_CLIENT = 'x-ordo';
/**
 * The id of a change that was made while the hub was away (design/42 §5): sent twice, taken once. With it,
 * `?atLeast=<rev>` asks for a version no lower than the one the computer has it as.
 */
export const HEADER_CHANGE = 'x-ordo-change';
/**
 * Which room a request is for (design/39 §8), or `?room=` where a browser sets no header (a socket, a file, an output's
 * link). None is the first room, so what was set up before there were rooms goes on working. A room that is gone is refused.
 */
export const HEADER_ROOM = 'x-ordo-room';
export const PARAM_ROOM = 'room';
/** The room of the app that is open, for the pictures and videos its page names: only where they are served from first. */
export const COOKIE_ROOM = 'ordo_room';
/** The error code of a request for a room that is not there (404). */
export const NO_ROOM = 'no_room';

export type Folder = { id: string; name: string; parentId?: string };
export type Job = {
  id: string;
  kind: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  log: string[];
  result?: unknown;
  error?: string;
  createdAt: string;
  updatedAt: string;
  /**
   * 'service': a heavy job the hub holds until the service ends (design/28 §5.3; its media stays 'uploaded').
   * Reaches clients in `library.delta` job changes.
   */
  waiting?: 'service';
  /** A `FONT_MATCH_JOB`: the missing family it adds the match of, as the table spells it. Absent on every other kind. */
  family?: string;
};

/**
 * `Job.result.again` of a ProPresenter import (design/40 §5): what became of the presentations that the library had
 * already, by title where a person may want to look.
 */
export type Pro7Again = {
  /** Left as they are: the same, or changed in ordo only. */
  here: number;
  overwritten: number;
  /** Songs that got the imported version as a new arrangement. */
  arrangements: string[];
  /** Presentations with an imported copy beside them. */
  copies: string[];
  /** Arrangements in use that lost a section, with the plan. */
  shortened: string[];
  /** Plans where something was changed on both sides, and stayed as it is in ordo. */
  plans: string[];
};

/** `Job.result.music` of a ProPresenter import (design/41 §6): the music playlists it made or changed. */
export type Pro7MusicResult = {
  playlists: string[];
  /** The files of the songs that it did not have. */
  missing: string[];
};

/**
 * `Job.result.loops` of a ProPresenter import (design/41 §6): items that play music before or after the service there,
 * and can become the loop that does it here. An offer: nothing changes until somebody takes it.
 */
export type Pro7LoopOffer = {
  planId: string;
  part: 'before' | 'after';
  /** The items to put in the loop, in order. */
  take: string[];
  /** The trigger that starts the music: the loop does that, and what else it does before the first slide. */
  drop: string[];
  /** ProPresenter's name for the music, and the id the plan has when it was imported. */
  music: { id?: string; name: string };
  /** HH:MM */
  countdownTo?: string;
  /** The music lasts through the item after it. */
  carries?: true;
};

/** Folders of plans are at most this deep, as the ProPresenter importer reads them. */
export const PLAN_FOLDER_DEPTH = 32;

/** GET /library/snapshot */
export type LibrarySnapshot = {
  seq: number;
  presentations: Presentation[];
  plans: Plan[];
  media: Media[];
  fonts: Font[];
  themes: Theme[];
  folders: Folder[];
  /** The folders of plans (design/40 §7): absent from an older hub, and for whoever does not have Booth. */
  planFolders?: Folder[];
  settings: Settings;
  /** What each deck, folder and media item is to the caller (design/34); absent on a hub without accounts. */
  access?: AccessMap;
};

/**
 * GET /library/snapshot?since=<seq>: the changes after `since`, when the hub still has them. Entities are
 * carried in full (deleted ones have `deleted: true`); `job` changes are not library content and are left
 * out. When `since` is absent, ahead of the hub or older than the retained change log, the hub answers with
 * a full LibrarySnapshot instead (distinguish by the `changes` key).
 */
export type LibrarySnapshotDelta = {
  seq: number;
  since: number;
  changes: {
    kind: 'presentation' | 'plan' | 'media' | 'font' | 'theme' | 'settings' | 'folder' | 'planFolder';
    id: string;
    rev?: number;
    entity?: unknown;
    deleted?: boolean;
    access?: ItemAccess;
  }[];
};

/** All settings documents. GET /settings returns this; PUT /settings/:key replaces one key. */
export type Settings = {
  general: GeneralSettings;
  looks: Look[];
  outputs: Output[];
  audio: AudioSettings;
  keymap: KeyMap;
  surfaces: SurfaceSettings;
  /**
   * Optional in the type: an older hub sends none, and every reader writes `settings.phones?.enabled === true`
   * (off). This hub always sends it.
   */
  phones?: PhoneSettings;
  /** Optional in the type like `phones`: an older hub sends none, which reads as off (`settings.motion?.enabled`). */
  motion?: MotionSettings;
  /** Music playlists (design/41), on the Library's Music page. Absent from an older hub: none. */
  music?: MusicPlaylist[];
  /** The sections a service is made of (design/47), on Settings > Sections. Absent: `DEFAULT_SERVICE_PARTS`. */
  serviceParts?: ServicePart[];
  /** Optional in the type like `phones`: an older hub sends none, which reads as off (`settings.guests?.enabled`). */
  guests?: GuestSettings;
  /** Who can open what people make (design/50 §6). Optional in the type: an older hub sends none, and decks are then private. */
  newItems?: NewItemSettings;
  /** The rooms, when there is more than one (`/rooms` changes them). Everything else here is as the reader's room has it. */
  rooms?: Room[];
};
/** The documents `PUT /settings/:key` replaces. */
export type SettingsKey = Exclude<keyof Settings, 'rooms'>;

/**
 * PUT /settings/:key bodies (design/25): strict at the top level (unknown keys are refused); list settings
 * are strict per element. Shared by the hub and the browser demo (apps/demo) so both accept the same.
 */
export const SETTINGS_BODY: Record<SettingsKey, z.ZodType> = {
  general: GeneralSettings.strict(),
  looks: z.array(Look.strict()).max(100),
  // A new output arrives with an empty id; the hub assigns one.
  outputs: z.array(Output.extend({ id: z.string().max(200) }).strict()).max(32),
  audio: AudioSettings.strict(),
  keymap: KeyMap,
  surfaces: SurfaceSettings.strict(),
  phones: PhoneSettings.strict(),
  motion: MotionSettings.strict(),
  music: z.array(MusicPlaylist.strict()).max(MUSIC_PLAYLISTS_MAX),
  serviceParts: z.array(ServicePart.strict()).max(SERVICE_PARTS_MAX),
  guests: GuestSettings.strict(),
  newItems: NewItemSettings.strict(),
};

/** `POST /plans/:id/restore/:rev`; `leftOut`: how many items are gone, because what they show is. */
export type PlanRestoreRes = { plan: Plan; leftOut: number };
/** What a version of a media item's settings has (`GET /media/:id/revisions/:rev`). */
export type MediaSettings = Pick<Media, 'name' | 'tags' | 'loop' | 'isBackground' | 'audio' | 'trim'>;
/** `GET /services`: a service that was run, or runs. `room`: where the church has rooms. `decks`: how many were in it. */
export type PastService = {
  id: string;
  name: string;
  planId: string;
  startedAt: number;
  endedAt?: number;
  startedBy?: string;
  room?: string;
  decks: number;
};
export type RevisionInfo = { rev: number; savedAt: string; savedBy?: string; title: string };

/** GET /live returns the full state; outputs use it on start. */
export type LiveRes = { seq: number; state: LiveState };

/**
 * GET /live/summary (edit or operate session): what an edit-profile device (an iPad) needs to know about
 * the service running at the venue, without the full live state or any token: the live plan, the
 * label of the live cue and the presentations it shows a version of (they can be edited: design/39 §6).
 */
export const LiveSummaryRes = z
  .object({
    seq: z.number().int(),
    mode: z.enum(['idle', 'live']),
    planId: z.string().max(200).optional(),
    planName: z.string().max(1000).optional(),
    liveLabel: z.string().max(1000).optional(),
    lockedPresentationIds: z.array(z.string().max(200)).max(10_000),
    /**
     * Who went live and when, for a full session with Booth: `by` is a booth computer's or a person's name, where the hub
     * knows one, `here` whether it was whoever asks, `id` the service's record (`GET /services/:id/left-out`).
     */
    started: z
      .object({
        id: z.string().max(64).optional(),
        at: z.number().optional(),
        by: z.string().max(200).optional(),
        here: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type LiveSummaryRes = z.infer<typeof LiveSummaryRes>;

/**
 * GET /services/:id/left-out: the words fixed live that are not in the library, because somebody else changed the same
 * words since. It answers when the service has ended and its fixes are saved; `done: false` when that took too long.
 */
export type LeftOutRes = { done: boolean; leftOut: { deckId: string; title: string; texts: string[] }[] };

/** POST /rooms, and PATCH /rooms/:id with any of it. */
export const RoomBody = z
  .object({
    name: Room.shape.name,
    shares: Room.shape.shares.optional(),
    usual: z.enum(['shared', 'computer']).optional(),
    /** The first extra room only: what the set-up there was until now is called. */
    first: Room.shape.name.optional(),
  })
  .strict();
export type RoomBody = z.infer<typeof RoomBody>;

/** GET /cache/manifest */
export type ManifestRes = {
  manifestId: string;
  files: { hash: string; bytes: number; mime: string }[];
  resolved: ResolvedPlan;
} | null;

/** GET /fonts/google/search?q= */
export type GoogleFontFamily = { family: string; category?: string; variants?: string[] };

export const FontMatchesReq = z
  .object({ families: z.array(z.string().min(1).max(300)).min(1).max(50) })
  .strict();
export type FontMatchesReq = z.infer<typeof FontMatchesReq>;

/** One asked family: 'ready' (every face is there), 'queued' (`job` adds them) or 'unknown' (the table has none). */
export type FontMatchAnswer = { family: string; state: 'ready' | 'queued' | 'unknown'; job?: Job };
/** In the order of `FontMatchesReq.families`, each `family` as it was asked. */
export type FontMatchesRes = FontMatchAnswer[];

export const FONT_MATCH_JOB = 'font-match';
/** Why a match cannot be added or removed during a service: the hub's 423 and the operator's note. */
export const FONTS_LIVE_MESSAGE = 'A service is running. Fonts can be changed after it ends.';

/** POST /media (multipart field "file", optional fields name, isBackground) -> Media */
/** POST /fonts/upload (multipart "file") -> Font[] */
/** POST /fonts/google { family } -> Job */
/**
 * Font matches (`@ordo/domain` standins.ts), only on a hub that reports `HubCapabilities.fontMatches`:
 *
 * POST /fonts/matches FontMatchesReq -> 202 FontMatchesRes. The client names the missing families only; the hub looks
 *   their matches up (files from Google Fonts, or its own: such rows have `source: 'bundled'`). One light job per family
 *   (kind `FONT_MATCH_JOB`); one already queued or running is answered again.
 * DELETE /fonts/matches/:family -> 204, or 404 when no match is in use or being added for the family. A queued or
 *   running job of the family is withdrawn: it ends 'done' with the result { family, faces: 0, removed: true }.
 *
 * GET /jobs lists every queued or running match job, each with its `Job.family`. During a service it is 'queued', and
 * starts when the service ends.
 *
 * Both answer 423 (`FONTS_LIVE_MESSAGE`) while a service runs. DELETE /fonts/:id of a match's row answers 409.
 */
/** POST /import/pro7 (multipart "file" .pro/.probundle/.proplaylist/.zip, or JSON { path }) -> Job */
/** POST /import/songselect (multipart "file" or JSON { text, title? }) -> Presentation */
/**
 * POST /import/document (multipart pptx/pdf "file"; optional fields "renderer" native|libreoffice,
 * native by default (an old client's 'pptx-preview' imports natively), and the native import's "extendBackgrounds", "transitionSounds" 1|0) -> Job: 'pptx-native'
 * (editable slides, design/27) or 'document' (page pictures), whose result has { presentationId }.
 */
/**
 * POST /presentations/:id/slides/:slideId/make-editable -> Presentation (text boxes over the page picture), or
 * 202 Job 'pptx-reimport' for a legacy PowerPoint page whose deck is stored (rebuilt natively, design/27 §11)
 */
/** GET /files/:hash -> bytes (range supported). Output/stage need ?token= or header. */
/** POST /outputs/:id/token/rotate -> Output (with token) */
/** POST /actions { id, arg? } (operate) -> LiveAck-like { seq } ; the HTTP bridge for surfaces and tests. */
/** POST /backup/run -> { file } ; GET /backup/list -> { files: string[] } */
/** GET /diagnostics/export -> application/zip */
/** GET /health -> { ok: true, version, uptimeS, seq, mode } */

/**
 * GET /output/config (output or stage token): what a role window needs that is not live state.
 * The token's Output record (without its token), all looks, audio and general settings, and the logo media.
 * Hub broadcasts `library.delta` with kind 'settings' when any of these change; windows refetch.
 */
export type OutputConfigRes = {
  output: Output;
  looks: Look[];
  audio: AudioSettings;
  general: General;
  logo?: Media;
  fonts: Font[];
  /** Generated backgrounds: absent from an older hub, which reads as off. */
  motion?: MotionSettings;
};

/**
 * 'Re-import from PowerPoint' (design/27 §11 "Round trip and migration", M4 item F; the hub's
 * `pptx/reimport.ts`): the native import is run again on the presentation's stored deck and merged into it as
 * a new revision. Refused while the presentation is live-locked (423) and when it has no stored deck (400
 * `no_pptx`).
 *
 * POST /presentations/:id/pptx-reimport  PptxReimportReq -> 202 Job (kind 'pptx-reimport', light; its result
 *   is a PptxReimportResult)
 * GET  /presentations/:id/pptx-reimport  -> PptxReimportPlan (what a re-import would do; nothing is written)
 */
export type PptxReimportReq = {
  /** Only these slides (ids): 'Make editable' or 'Reset slide' on one slide. Absent: every slide. */
  slideIds?: string[];
  /**
   * Slides regenerated even though they were edited ('Reset slide from PowerPoint'): their imported objects
   * are replaced; the operator's own objects (no `origin`) stay, on top.
   */
  reset?: string[];
  /** Made-editable slides the dialog was told to keep as they are. */
  keep?: string[];
  /**
   * Q57.d ('Reset slide from PowerPoint'): 'off' converts the slide again WITHOUT the picture step, so the shapes of a
   * slide drawn into pictures come back as shapes (the ones over a converter limit as today's boxes). Accepted only with
   * `slideIds` (a whole Re-import makes the pictures again, Q67); absent: the import as it is.
   */
  rasters?: 'off';
  /**
   * B5 Part A, "Make shapes editable" (Q62, Q91): the id of a picture of shapes (an image of origin role 'raster') on the one
   * slide of `slideIds`, turned back into its shapes in its place; every other object and edit of the slide stays. Only
   * with exactly one `slideIds` and without `reset`, `keep` and `rasters`; refused (400 'off') while `RASTER_EDIT_ON` is false.
   */
  unpicture?: string;
};

/**
 * What became of a "Make shapes editable" (`PptxReimportReq.unpicture`): the shapes the picture is again, or why it stays a
 * picture: 'limit' (a shape over the converter limits, Q91), 'objects' or 'points' (the slide would pass 200 objects or
 * 65,536 stored points), 'changed' (the PowerPoint file or the converter no longer makes this picture), 'gone' (no such
 * picture, or the switch is off). `placed`: 'imported' when the picture was resized or turned and the shapes came back
 * where they were imported.
 */
export type PptxUnpictured =
  | { shapes: number; placed: 'same' | 'moved' | 'imported' }
  | { refused: 'limit' | 'objects' | 'points' | 'changed' | 'gone' | 'whole' };

/**
 * How a re-import treats a slide of the presentation (design/27 §11):
 * - 'native': a slide of a native import; regenerated while its objects still match `Slide.pptx.digest`;
 * - 'page': a legacy picture slide (`imported`); replaced by the native slide;
 * - 'made-editable': a legacy slide made editable (its bottom object the page picture); its page picture
 *   and the text boxes equal to extracted text are replaced, unless kept;
 * - 'other': any other slide (typed in ordo, or one the deck no longer has); kept as it is.
 */
export type PptxReimportKind = 'native' | 'page' | 'made-editable' | 'other';

/** What a re-import does to one slide. */
export type PptxReimportAction = 'regenerate' | 'keep-edited' | 'replace' | 'keep';

export type PptxReimportPlanSlide = {
  slideId: string;
  /** 1-based position in the presentation's authoring order (as the editor numbers slides). */
  number: number;
  kind: PptxReimportKind;
  action: PptxReimportAction;
  /** Objects the operator added in ordo (no `origin`, or on top of a legacy page), kept on top. */
  userObjects: number;
};

export type PptxReimportPlan = {
  presentationId: string;
  /** The stored deck (`Presentation.source.fileId`). */
  fileId: string;
  slides: PptxReimportPlanSlide[];
};

/** The `pptx-reimport` job's result (read defensively by the operator, as every job result is). */
export type PptxReimportResult = {
  presentationId: string;
  /** The revision the re-import saved; absent when it changed nothing (nothing is saved then). */
  rev?: number;
  regenerated: number;
  /** Edited native slides left as they are (their objects no longer match the digest). */
  keptEdited: number;
  /** Legacy page and made-editable slides replaced by native slides. */
  replaced: number;
  /** Objects the operator added, kept on top of their slides. */
  userObjects: number;
  /** B5 Part A: the answer to `PptxReimportReq.unpicture`; absent for any other re-import. */
  unpictured?: PptxUnpictured;
};

/** The states of a server tool the hub may use (design/27 M9, the hub's `tools.ts`). */
export const HUB_TOOL_STATES = ['checking', 'available', 'absent', 'off', 'broken'] as const;

/**
 * GET /capabilities (edit role, the library process; design/27 M9 "LibreOffice optional"): what this hub's
 * server tools allow, so the operator offers only what works. Parsed with `.catch` defaults everywhere, so an
 * operator reads whatever a newer or older hub sends; the tool's version is never in the public `/health`.
 * - `libreoffice`: 'available' (with its version), 'absent' (not installed), 'off' (`ORDO_LIBREOFFICE=off`),
 *   'broken' (installed but its version command fails), 'checking' (the hub is still asking, just after start).
 * - `pdf`: pdftoppm (poppler-utils) is there: PDF import.
 * - `documents`: the extensions `POST /import/document` accepts.
 * - `prerender`: the hub's EFFECTIVE answer about pictures of heavy slides (store-2): `state` 'on' or 'off' (an
 *   operator never reads the domain constant to decide for the hub: a tab of another build would disagree) and the
 *   hub's `setting` (ORDO_PRERENDER: 'auto', 'on' or 'off'). A hub from before gives no field, which reads as
 *   `{ state: 'off' }`. The picture PUT is closed (503 `prerender_off`) only for `setting` 'off'. `moving` (B2,
 *   optional): the hub's effective ORDO_PRERENDER_MOVING, whether slides with something moving get pictures (and a browser
 *   parse keeps them whole, `wholeAnchored`); a hub from before sends none, and a missing field reads as off.
 * - `pptx.pictures`: 'Pictures (LibreOffice)'; `pptx.reference`: 'Show original' drawn by LibreOffice;
 *   `pptx.referencePdf`: reference pictures from PowerPoint's own PDF export (poppler-utils only);
 *   `pptx.art`: LibreOffice draws what ordo cannot (the `pptx-lo` follow-up). Without it the import lists
 *   what it could not draw (`Slide.pptx.missing`).
 *
 * POST /presentations/:id/pptx-reference with a JSON body needs `pptx.reference` (else 501
 * `libreoffice_unavailable`); as multipart with one PDF (field `file`, optional field `showPicture`: a JSON
 * array of slide ids) it needs `pptx.referencePdf` (else 501 `pdf_unavailable`). POST /import/document answers
 * 501 `libreoffice_unavailable` for `renderer=libreoffice` without LibreOffice, 501 `pdf_unavailable` for a
 * PDF without pdftoppm, and 415 `unsupported` with a save-as hint for .ppt, .pps, .odp and .key files. Both
 * answer 503 with `Retry-After` while LibreOffice is still being checked (`libreoffice_checking`) or does not
 * answer (`libreoffice_not_answering`, state 'broken'): it may be there in a minute.
 */
export const HubCapabilities = z.object({
  libreoffice: z
    .object({
      state: z.enum(HUB_TOOL_STATES).catch('absent'),
      version: z.string().max(100).optional().catch(undefined),
    })
    .catch({ state: 'absent' }),
  pdf: z.boolean().catch(false),
  documents: z.array(z.string().max(8)).max(16).catch(['pptx', 'pdf']),
  pptx: z
    .object({
      pictures: z.boolean().catch(false),
      reference: z.boolean().catch(false),
      referencePdf: z.boolean().catch(false),
      art: z.boolean().catch(false),
    })
    .catch({ pictures: false, reference: false, referencePdf: false, art: false }),
  prerender: z
    .object({
      state: z.enum(['on', 'off']).catch('off'),
      setting: z.enum(['auto', 'on', 'off']).optional().catch(undefined),
      moving: z.enum(['on', 'off']).optional().catch(undefined),
    })
    .catch({ state: 'off' }),
  /**
   * C4 (track B): whether the hub decodes a deck's embedded faces (`hub`, ORDO_EMBEDDED_FONTS) and wants the browser
   * parse to decode them too and name them in its scene (`browser`, ORDO_BROWSER_FONTS under it). Absent from a hub
   * before it; a bad value is absent (its own `.catch`, so it never resets a sibling).
   */
  embeddedFonts: z.object({ hub: z.boolean(), browser: z.boolean() }).optional().catch(undefined),
  /** The hub adds and removes font matches (POST /fonts/matches). Absent (an older hub, the demo): none are offered. */
  fontMatches: z.literal(true).optional().catch(undefined),
});
export type HubCapabilities = z.infer<typeof HubCapabilities>;

/** What a hub before M9 can do (it answers GET /capabilities with 404): it always had LibreOffice. */
export const LEGACY_CAPABILITIES: HubCapabilities = {
  libreoffice: { state: 'available' },
  pdf: true,
  documents: ['pptx', 'pdf'],
  pptx: { pictures: true, reference: true, referencePdf: false, art: true },
  prerender: { state: 'off' },
};

export const ROUTES = {
  outputConfig: '/output/config',
  me: '/auth/me',
  pin: '/auth/pin',
  logout: '/auth/logout',
  setup: '/auth/setup',
  snapshot: '/library/snapshot',
  presentations: '/presentations',
  plans: '/plans',
  media: '/media',
  fonts: '/fonts',
  fontMatches: '/fonts/matches',
  themes: '/themes',
  folders: '/folders',
  settings: '/settings',
  live: '/live',
  liveSummary: '/live/summary',
  manifest: '/cache/manifest',
  jobs: '/jobs',
  actions: '/actions',
  health: '/health',
  capabilities: '/capabilities',
} as const;
