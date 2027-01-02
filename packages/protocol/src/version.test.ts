import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_VERSION } from './index.ts';

/**
 * The hub sends `bye version` to a window whose APP_VERSION differs from its own (design/13 "Versioning"),
 * and that is the only thing that reloads an operator, output or stage tab left open across a hub upgrade.
 * Every client runs the same reducer, cue expansion, schemas and planner as the hub on the same states and
 * deltas, so a change to what they compute needs a new APP_VERSION: with the old one a stale tab keeps
 * applying the old meaning to new states, with nothing to detect it (M5: the slide video on the media
 * layer, slide-owned audio).
 *
 * This test fingerprints those shared sources (comments and whitespace ignored). When it fails:
 * - if a client would compute anything differently from the same state, event, message or stored
 *   document (a reducer or cue rule, a schema field a stale editor would strip, what the planner draws),
 *   bump APP_VERSION and record the new digest with it;
 * - otherwise (a refactor with the same results), record the new digest with the same version.
 */
// 0.6.0 again with phones P0 (design/28): schemas.ts: PhoneSettings, a settings key a stale client ignores.
// 0.7.0 for PR #27 (wave r2a and phones P0), the one bump at merge: main published 0.6.0 without the decoration
// drawer or geometry units, and its cached pages must reload rather than draw these slides the old way. The
// digest is unchanged (it leaves the APP_VERSION line out).
// 0.8.0 for adaptive stage presets and speaker notes scale: PropsRule.stagePreset and PropsRule.notesScale in
// schemas.ts, which a stale client would strip when saving looks.
// 0.8.1 for the Pulpit Lectern's own hello: protocol index.ts Hello.view ('lectern'), which a stale 0.8.0 stage
// tab never sends, so the hub would still take its lectern for a newer Stage Display; stale stage and lectern
// tabs reload on the hub's bye version. Re-recorded at 0.8.1 for plan.ts slideVisible's stage-preview notes (the
// planner's own slides carry no notes, so no plan changes).
// Main's version kept through wave r2b's sub-waves (main published 0.8.0 with PR #28, merged into sub-wave 1
// before the wave PR opened, and 0.8.1 with PR #30, merged into the wave PR; that pull request's one bump, 0.9.0, is
// its last commit), with the merged digest recorded at main's version.
// Sub-wave 1: golive-prepare (design/29 M8) adds the POST /live/prepare request and answer types, which no older
// client sends or reads; units-live adds OutputHealth's optional unitsMade, unitsLate and unitCacheBytes, which an
// older hub's parse strips; prerender-model (design/29) adds schemas.ts Slide.prerender, draw, cut and meta.draw,
// optional fields nothing writes yet (an older client strips them), content.ts slideContent's picture form (used
// only when a caller passes a picture file: none does yet), live.ts ResolvedPlaylist.prerenders and prerenderKeys
// (listed only from the hub's picture rows: none yet), and in live.ts, live-state and protocol index.ts the
// prerender.add (hub only) and prerender.use events, state.prerendered and state.drawOverride, which no client
// sends before the sub-waves that use them. Each track re-recorded on its branch; the sub-wave's integrator
// recorded the merged digest once, after its last merge, and again after main's PR #28 was merged in.
// The main merge's repair made PR #30's two shared changes on the wave while it was still at 0.8.0 (Hello.view
// and plan.ts slideVisible's stage-preview notes, the same code as main's 0.8.1 above). With PR #30 merged in,
// the shared sources are the wave's as they were (the digest leaves the APP_VERSION line out), so the merged
// digest is the wave's, recorded at 0.8.1.
// 0.9.0 for PR #29 (wave r2b's parts 1, 1b and 1c: editable PowerPoint tables, Go live during a service, a GO
// never waits for drawing), that pull request's one bump, its last commit. Main published 0.8.1 without them, so an
// operator, output or stage tab still running 0.8.1 from its cache must reload (the hub's bye version) rather
// than go on without them: without sub-wave 1's shared changes above, or sending the hub PowerPoint scenes
// parsed as 0.8.1 parsed them (design/27, "CONVERTER_VERSION stays 2 through sub-wave 1c too"). The digest is
// unchanged (it leaves the APP_VERSION line out).
// 0.9.1 for QuickQ 20 MIDI support: schemas.ts adds MidiMapping.kind 'noteOff' and SurfaceSettings.midiDefaultOutput,
// which a stale 0.9.0 operator tab would reject or strip when saving surface settings.
// 0.9.2 for Lighting & MIDI triggers: schemas.ts adds MidiPreset, MidiTrigger, Media.midi, PlaylistItem.midi,
// Section.midi, Slide.midi, ActionId 'midiPreset', and SurfaceSettings.midiPresets; live.ts and cues.ts resolve
// 4-scope background/item/section/slide MIDI cues onto Cue.
// 0.10.0 for wave r2b's sub-wave 2 (part 2: crowded slides drawn whole on the Audience screens, the running service
// kept by name, the editor's line art and shadows drawn whole, dense decks imported, the hub's disk watched), its own
// pull request and its one bump, its last commit (the owner, 2026-11-20: a bump per merged milestone; the next is
// 0.11.0). Main published 0.9.2 without them (0.9.0 was PR #29's, 0.9.1 and 0.9.2 are the two entries above, merged into
// this pull request with main's PRs #31 to #39), so an operator, output or stage tab still running 0.9.2 from its cache
// reloads on the hub's bye version rather than go on without them. The sub-wave changes two shared sources, recorded in
// the digest once, after the merge (the digest leaves the APP_VERSION line out, so the bump itself leaves it as it was):
// live-by-ref adds four optional `resolvedId` fields to the protocol (hello, live.resync, live.state, live.delta), so
// older and newer builds read each other's messages as before (a missing field is what they sent before); live-frame
// adds `SlideDesc.full` to the renderer's plan.ts (the slide before the live clamp's cut, only for a slide past a count;
// the descriptor of any other slide is unchanged). The two sides changed different shared sources (main's: schemas.ts,
// cues.ts, live.ts, and the APP_VERSION line of the protocol's index.ts, which the digest leaves out; the sub-wave's: the
// rest of the protocol's index.ts and plan.ts), so the digest is each side's changes together.
// schemas.ts is as 0.9.2 has it (the sub-wave stores no new field), so a rollback to 0.9.2 reads every stored
// presentation and look 0.10.0 writes, and the older-build fixtures (0.8.1 and 0.5.0) stand. A rollback does not restore
// a service that was running: an older hub reads the by-name snapshot as invalid and starts idle (design/29 r2b.9, Q6.a).
// shape-raster (Q53, Q66, Q68), recorded on its branch at the UNCHANGED version 0.10.0: schemas.ts gains the optional
// `ObjectOrigin.raster` (the provenance of a picture of shapes, written only for an object of origin role 'raster': an older
// build strips the key on a re-save and draws an ordinary picture, and the older-build fixtures stand) and cues.ts reads a
// native slide's `pptx.artText` for a slide that holds such a picture (`importedText`: the words of the picture for the cue
// label, the Stage and search). The sub-wave's one bump to 0.11.0, the last commit of the pull request, covers it, and the
// integrator records the merged digest once after the last merge.
// 0.12.0 for ADR 0015 (closed-manifest live adjustments and PlaylistItem overrides): schemas.ts adds optional
// PlaylistItem.sections, hiddenSlides, and skipped plus ActionId 'skipNextItem'; cues.ts applies
// sections/hiddenSlides/skipped and steps over skipped items in nextShownCue/prevShownCue; live.ts and
// live-state add item.skip, item.arrange, item.hideSlides, and slide.editText events, skipNextItem action
// mapping, and auto-unskip on explicit go.
// 0.12.1 for countdown timer presets (PropsRule.countdownPreset, PropsRule.countdownCorner, and
// TimerSpec.preset/corner in schemas.ts, which a stale client would strip when saving looks or playlists).
// 0.12.2 for loop single-unit navigation and standby arming in live-state (nextManualCue, prevManualCue,
// custom armed preservation across intra-loop advances, and Next firing armed when exiting a loop).
// 0.12.3 for song title slides and audience lyric blanking: schemas.ts adds Presentation.meta.titleSlide,
// ActionId 'toggleBlankText', and GeneralSettings.ccliLicense/defaultTitleSlide; cues.ts and plan.ts
// materialize optional song title slides; live.ts and live-state add blankText state/event and clearSlide
// toggle restore.
// 0.12.4 for tri-state clearSlide cycling (Blank slide -> Hold blank -> Show slide) in live-state actions.ts.
// 0.12.5 for ADR 0016 (Hub H.264 remux, client WebCodecs pre-transcode, non-destructive trim): schemas.ts adds
// optional Media.sourceDurationMs and GeneralSettings.clientVideoTranscode (default true).
// B1 'Pictures on', recorded at the UNCHANGED version 0.12.5: live-state's slide.editText of a pictured slide
// records its picture rows in state.stalePictures and prerender.add skips a stale row (Q152; a stale client would
// show the old picture of fixed words). The release's one bump to 0.13.0, the last commit of its pull request,
// covers it and records the digest.
// 0.13.0 for B1 'Pictures on' (ADR 0017), that pull request's one bump, its last commit. Main published 0.12.5
// without it, so an operator, output or stage tab still running 0.12.5 from its cache reloads on the hub's bye
// version rather than go on without the picture chain or the stale-picture rows above. The digest is unchanged
// (it leaves the APP_VERSION line out).
// B2 'moving slides get pictures' (ADR 0018), recorded on its track's branch at the UNCHANGED version 0.13.0: content.ts
// adds `picturedForm` and `PICTURE_MEDIA_PREFIX`, the form an output's link builds for a composite picture (only a B2
// output calls it; `slideContent` and every reader are unchanged), and the B2 hub sends `prerender.moving` with its
// capabilities. The release's one bump to 0.14.0, the last commit of its pull request, covers it, and the integrator
// records the merged digest after each merge.
// B3 embedded fonts (track F), recorded at the UNCHANGED version 0.13.0: schemas.ts adds the optional Font.scope and
// Font.embed (owner OQ1; `.catch(undefined)`, a 0.13.0 build strips them; the hub keeps scoped rows in `deck_fonts`,
// which 0.13.0 never reads, deepen round 2). The release's one bump to 0.14.0, the last commit of its pull request,
// covers it; the integrator records the merged digest after the merge.
// B5 (track E), recorded at the UNCHANGED version 0.13.0: schemas.ts adds the optional ImageObject.reflection and
// ImageObject.innerShadow (owner OQ1; `.catch(undefined)`, a 0.13.0 build strips them on a re-save and draws the picture
// plain, nothing else lost). The release's one bump, the last commit of its pull request, covers it; the integrator
// records the merged digest after the merge.
// B2-B5 integration, after merging B5 (track E) onto B2, B3 WordArt, B3 embedded fonts and B4: the tracks' shared
// sources together, recorded once at the UNCHANGED version 0.13.0 (the release's one bump covers it).
// 0.14.0 for B2-B5 (moving slides get pictures, WordArt drawn bent, embedded fonts, song tools, editable pictured
// shapes with picture reflection and inner shadow), that pull request's one bump, its last commit. A tab still
// running 0.13.0 from its cache reloads on the hub's bye version rather than go on without the composite form,
// prerender.moving or the four new optional fields above. The digest is unchanged (it leaves the APP_VERSION line out).
// 0.15.0 for C1-C4, the editor tools and charts (ADR 0018 Addenda G and H, "As built: 0.15.0"), that pull request's one
// bump, its last commit. No shared source changed (charts use the existing ShapeObject.chart); a tab still running
// 0.14.0 from its cache reloads on the hub's bye version rather than go on without 0.15.0's drawers, the prepare
// worker or the key rows' new switch marks. The digest is unchanged (it leaves the APP_VERSION line out).
// d/svc item 7 (W46, `FRAMES_OVER_NOTICE_ON`), recorded at the UNCHANGED version 0.15.0 (the 0.13.0 precedent for
// unitsMade/unitsLate): protocol index.ts adds OutputHealth's optional framesOver and framesOverCue, which a 0.15.0
// output never sends and a 0.15.0 hub's parse strips; a 0.15.0 operator ignores them. The release's one bump to 0.16.0,
// the last commit of its pull request, covers it; the integrator records the merged digest after each merge.
// d/imp (SO-1 playlist headers, SO-2 item media, SO-3 ProPresenter hot keys), recorded by the 0.16.0 integrator at the
// UNCHANGED version 0.15.0 (the track left the record to the merge): schemas.ts adds the PlaylistItem kind 'header'
// (a 0.15.0 build's validatePlaylist skips such an item with one line), the optional PlaylistItem.showMedia,
// Slide.label and hotKey, Section.color and hotKey, and Look.layers.media.itemMedia (`.catch(undefined)` or optional:
// a 0.15.0 build strips them on a re-save); cues.ts makes no cue of a header and copies hotKey, sectionHotKey and
// showMedia onto Cue (live.ts); live-state steps over headers in skipNextItem, item.skip and goTo's unskip, counts
// goToItem's n over the items that are not headers (the same index when there is none), and adds hotKeyAction (read
// only under HOTKEYS_ON); plan.ts shows an item's media on a look that hides the layer but allows it (`mediaShown`,
// only under ITEM_MEDIA_ON). A playlist with no header and no new field computes as 0.15.0 does. The digest is
// d/svc's and d/imp's changes together (d/fx, d/ed1 and d/ed2 change no shared source); the release's one bump to
// 0.16.0, the last commit of its pull request, covers both.
// d/imp's pptweb N4 (`STORED_FIT_HOLD_ON`), recorded by the 0.16.0 integrator at the UNCHANGED version 0.15.0 (the
// track left the record to the merge): schemas.ts adds the optional TextStyle.fitHold (an older build strips it on a
// re-save and fits the box as before), and live-state's slide.editText drops it from the edited box (`withoutFitHold`;
// a box without the mark is unchanged). d/fx changes no shared source. The release's one bump to 0.16.0, the last
// commit of its pull request, covers it.
// 0.16.0 for the whole 0.16.0 roadmap (ADR 0020), that pull request's one bump, its last commit: it covers d/svc's and
// d/imp's shared changes recorded above at 0.15.0. A tab still running 0.15.0 from its cache reloads on the hub's bye
// version rather than go on without playlist headers, item media, hot keys, stored fit holds or the frames-over notice.
// The digest is unchanged (it leaves the APP_VERSION line out).
// ProPresenter 7 import fidelity, recorded on its branch at the UNCHANGED version 0.15.0: schemas.ts adds the optional
// TextStyle.outline.join and .cast (a run's outline too), TextStyle.paintSpan and TextStyle.overflow. A 0.15.0 build strips
// them on a re-save and draws round corners, the glyphs' own shadow, a gradient over the box and unclipped text; nothing
// else is lost. The pull request's one bump, its last commit, covers it: a tab still running 0.15.0 must reload.
// Font matches, recorded on their branch at the UNCHANGED version 0.15.0: schemas.ts adds FontStandIn and the optional
// Font.standIn (`.catch(undefined)`; the hub keeps such rows in a table of their own, which 0.15.0 never reads). A 0.15.0
// tab strips it and draws the row as the family's own face. The pull request's one bump, its last commit, covers it.
// 0.16.0 for ProPresenter import fidelity and font matches (the two entries above), that pull request's one bump, its
// last commit. A tab still running 0.15.0 reloads on the hub's bye version. The digest is unchanged (it leaves the
// APP_VERSION line out).
// The merge of main's #73 (ProPresenter import fidelity and font matches, shipped as 0.16.0) into the roadmap release
// (both entries above, each recorded at 0.16.0 on its own side), recorded by the integrator at the UNCHANGED version
// 0.16.0: both sides changed shared sources (schemas.ts, cues.ts, live-state, plan.ts and index.ts here; #73's TextStyle
// outline.join/.cast, paintSpan, overflow and Font.standIn there), so neither side's digest is the merged sources'. The
// roadmap release's bump to 0.17.0, the last commit of its pull request, covers both.
// 0.16.1 for the fixes from the stress test of 0.15.0 and 0.16.0: live-state arms the default cue again after
// item.skip, item.hideSlides and item.arrange unless the operator picked one; a video or image item's GO clears the
// slide layer; slide.editText edits with the domain's editText (runs and paragraph styles follow) and, for the slide
// on air, waits in the new state.pendingTextEdits (live.ts, invariants.ts) until the slide has left; plan.ts adds a
// signature of the slide's words to the slide key, so a screen draws a fixed slide again; the protocol's
// health.summary gains the optional hub.unsaved (ADR 0019). A tab still running 0.16.0 would arm, layer and key
// differently from the hub on the same events, so it must reload on the hub's bye version.
// The merge of main's #74 (0.16.1, the entry above) into the roadmap release, recorded by the integrator at main's
// version 0.16.1: both sides changed shared sources (live-state index.ts and invariants.ts, domain live.ts, protocol
// index.ts and plan.ts on both sides), so neither side's digest is the merged sources'. live-state's slide.editText
// edits with #74's editText and waits for the slide on air, and also drops the import mark (`withoutFitHold`) from
// the edited box; nothing else of either side changes. The roadmap release's bump to 0.17.0, the last commit of its
// pull request, covers both.
// Decks (design/31), recorded on its branch at the UNCHANGED version 0.16.0: schemas.ts adds the optional Slide.secondOf and
// Presentation.meta.look (`.catch(undefined)`). A 0.16.0 build strips them on a re-save: a second version of a slide loses
// its note of whose it is, and a deck's look is read from its boxes again; nothing drawn changes. The pull request's one
// bump, its last commit, covers it: a tab still running 0.16.0 must reload.
// Everyday editing in Decks (design/31 W13), recorded on its branch at the UNCHANGED version 0.16.0: schemas.ts adds the
// optional TextRun.link, `link` and `alt` of an object, ImageObject.adjust, Slide.layout and Presentation.meta.layouts and
// .guides (`.catch(undefined)`). A 0.16.0 build strips them on a re-save: links, descriptions, a picture's brightness and a
// deck's own layouts are lost there, nothing else. The pull request's one bump, its last commit, covers it.
// 0.17.0 for Decks (design/31), on top of main's roadmap release (#76): the two entries above, whose optional fields are the
// only change to these sources; and #76's own change to them, which main recorded at 0.16.1 without the bump it announced.
// A tab still running 0.16.1 strips both sides' fields when it saves, so it must reload on the hub's bye version.
// Generated backgrounds (design/32, ADR 0023), recorded on their branch at the UNCHANGED version 0.16.1: schemas.ts adds
// GeneratedSpec, the optional Media.generated (`.catch(undefined)`; a 0.16.1 build strips it and shows the still, an
// ordinary picture) and MotionSettings; plan.ts puts the recipe on a background's desc (keys unchanged). The pull
// request's one bump, its last commit, covers it.
// Rebased on the roadmap release (#76) and on Decks (#78, 0.17.0), digest recorded on the merged sources.
// 0.18.1 for themes from an imported file (design/31 section 4.7): schemas.ts adds the optional Presentation.meta.themes,
// DeckLayout.theme and Slide.theme, and raises meta.layouts to 240. A tab still running 0.18.0 would drop a deck's themes, and
// all its layouts when there are more than 60, on its next save, so it must reload on the hub's bye version.
// 0.19.0 for songs in a deck (design/31 W14): schemas.ts adds the optional Slide.song (`.catch(undefined)`), and cues.ts
// clears a song's background on the deck's slides after it. A tab still running 0.18.1 would drop the field on its next save,
// and the deck's songs with it (their slides stay as ordinary ones), so it must reload on the hub's bye version.
// 0.20.0 for Bible verses in boxes (design/33): schemas.ts adds the optional TextObject.passage and
// ScriptureSlideSource.follows. A tab still running 0.19.0 would drop the marks on its next save, so it must reload on the
// hub's bye version.
// 0.21.0 for accounts, private decks and the booth computer (design/34): accounts.ts is new, Hello gains the optional `app`,
// changes and the library snapshot the optional `access`, and live.ts ResolvedPlaylist.degraded the optional `itemId`; goLive.ts
// leaves out the items it is told to. A tab still running 0.20.0 says no app, so what is made in Booth there would become
// private, and it knows neither a view-only deck nor why it is refused: it reloads on the hub's bye version. A hub without
// accounts sends none of these, and everything computes as in 0.20.0.
// Re-recorded at 0.21.0: index.ts takes OrdoApp from account-names.ts, so that the pages carry no schema of the accounts API
// they do not use. The same enum: nothing is computed or sent differently.
// Again at 0.21.0, before it was published: Hello gains the optional `person`, whose a page of Decks is.
// 0.21.1 for the light of generated backgrounds (design/32 "The light", ADR 0023): schemas.ts adds the optional
// GeneratedSpec.words, and recipes of `v` 2 come into use. A tab still running 0.21.0 would drop the place of the words when
// it makes a background, and shows a new one as a still, so it must reload on the hub's bye version.
// 0.22.0: whoever has Decks makes teams, and their managers look after them (design/34 §4.3; docs/prd/12). None of the shared
// sources changed, so the digest is 0.21.1's; the minor version says that Decks and the hub do something new, and a page of
// 0.21.1 reloads to have it.
// Follow-up object lock (PR 77), first recorded on its branch at 0.16.1, then at 0.17.0 for the merge of Decks and at
// 0.18.0 for the merge of generated backgrounds (#79, #81, #82): schemas.ts adds the optional object `lock` ('all',
// 'position' or 'none'; `.catch(undefined)`), the user's lock, never drawn. Re-recorded here at main's UNCHANGED version
// 0.18.1 for the merge of main's themes and layouts from an imported file (#85) and #86-#89 into that branch: both sides'
// optional fields together (`lock` beside meta.themes, DeckLayout.theme and Slide.theme), nothing else of either side
// changes. A 0.18.1 tab strips `lock` on a re-save (the user's locks are lost) and draws the same. The bump to 0.19.0,
// the last commit of this pull request, covers it.
// Re-recorded on claude/followup-0-17-0 at main's UNCHANGED version 0.21.0 for the merge of main's songs in a deck (#91),
// Bible verses in boxes (#94), accounts (#92) and #93, #95-#98 into that branch: both sides' optional fields together (`lock`
// beside Slide.song, TextObject.passage, ScriptureSlideSource.follows and the accounts fields), nothing else of either side
// changes. A 0.21.0 tab strips `lock` on a re-save (the user's locks are lost) and draws the same. The bump to 0.22.0,
// the last commit of this pull request, covers it.
// Re-recorded on claude/followup-0-17-0 at main's UNCHANGED version 0.21.1 for the merge of main's light of generated
// backgrounds (#99): both sides' optional fields together (`lock` beside GeneratedSpec.words), nothing else of either side
// changes. A 0.21.1 tab strips `lock` on a re-save and draws the same. The bump to 0.22.0, the last commit of this pull
// request, covers it.
// Re-recorded on claude/followup-0-17-0 at main's UNCHANGED version 0.22.0 for the merge of main's teams (#100) and #101:
// main changed no shared source, so the digest is the branch's of 0.21.1 (`lock` beside GeneratedSpec.words). A 0.22.0 tab
// strips `lock` on a re-save and draws the same. The bump to 0.23.0, the last commit of this pull request, covers it.
// 0.23.0 for fixed backgrounds, object locks and Select one (PR 77, ADR 0028): schemas.ts adds the optional object `lock`
// ('all', 'position' or 'none'; `.catch(undefined)`), the user's lock, never drawn. A tab still running 0.22.0 would drop
// the user's locks on its next save, so it must reload on the hub's bye version. Digest recorded at the merged sources.
// 0.24.0: whoever can edit a deck or folder shares and moves it, and its owner is told (design/34 §4.2; docs/prd/13). None of the
// shared sources changed, so the digest is 0.23.0's; a page of 0.23.0 would not offer what the hub now allows, and reloads.
// 0.24.1 for generated background artist controls (PR 103): schemas.ts adds optional GeneratedSpec fields (per-layer
// amounts, speed, density, scale, accent, tone, zoneAmt, swell, plus new light/finish/symbolStyle ids). A 0.24.0 tab
// would reject or drop the new optional fields on re-save, so it reloads on the hub's bye version.
// 0.25.0 for the finder of generated backgrounds (design/32): a recipe may say where its shadow and shape stand (`place`),
// and there is the light `underwings`. A tab still running 0.24.1 would draw such a picture in the middle, or not at all.
// 0.26.0 for imported text drawn as PowerPoint draws it (design/27 §6): schemas.ts adds the optional fields
// `TextStyle.pptText`, `fitScale.ptPx` and `FontStandIn.scale`. A 0.25.0 tab would strip them on a re-save, and the text would
// go back to its old drawing, so it reloads on the hub's bye version. Digest recorded at the merged sources.
// 0.27.0 for the movement of light and shadow (design/32 "Movement"): a recipe may say which way a building or a
// landscape passes (`pan`). A tab still running 0.26.0 would drop it on saving, and draw the shadow at rest.
// 0.28.0: decks belong to a team, and Delete is the trash (design/35). None of the shared sources changed; a tab left open takes
// `team:` owners for people and the level `team` for nothing, so it has to reload.
// 0.29.0: phones edit decks, songs and plans (design/28 §17): drafts on the hub, a playlist's service time, history and copy,
// and Booth's view level. A 0.28.0 tab drops the time from the playlists it saves, so it reloads on the bye version.
// 0.30.0: slide transitions and animations (design/36): `Transition.style`, `Slide.build`, `PlaylistItem.clicks`, the clicks of a cue
// and `LiveState.step`. A 0.29.0 tab would count a click as the next slide and strip the fields it saves, so it reloads.
// 0.31.0 for black that comes back and Update show (design/31 §4.8): the live state has `blackout` and `held`, `goLive` may keep
// what is on the screens, and there is the action `toggleBlack`. A 0.30.0 window would refuse such a state, or show the slide
// while the operator's screen says it is black. Digest recorded at the merged sources.
// 0.32.0 for charts, diagrams and metafiles drawn as PowerPoint draws them (design/27): chart.ts adds the optional fields of
// a chart in three dimensions (`view`, `gapDepth`), of dates (`days`, `dayTicks`), `scale` and `effect`. A 0.31.0 tab would
// draw such a chart flat or not at all and strip the fields it saves, so it reloads. Digest recorded at the merged sources.
// 0.33.0 for loops in the playlist (design/37): schemas.ts adds the item kind 'loop' (0.32.0 leaves the item out of a service
// and refuses to save its playlist), cues.ts its cues, live-state the turn from entry to entry and the music that waits for a
// video, and plan.ts asks the cue and not the deck whether a loop is on.
// 0.34.0 for drawn countdowns (design/38): `Media.countdown`, the timer kind 'countdownFor', a timer item's `mediaId` and
// `Slide.backgroundBefore`. A 0.33.0 tab would strip the fields it saves and refuse a playlist with the new timer, so it reloads.
// 0.35.0 for `LiveState.countdownTurn`, which the reducer raises for each countdown that comes up: a 0.34.0 screen would
// draw another picture than the others.
// 0.36.0 for the guard rails of several people at once (design/39 step 0): live.ts `goLive.replaces`, without which the hub
// refuses to put a playlist in the place of the running one. The hub now saves what was changed live, and a 0.35.0 tab would
// save it too, over what somebody else changed since, so it reloads.
// Decks unread until something needs them (design/29 M8), in the same version: live-state and cues.ts
// keep the cues of decks nobody has read and copy `presentations` without reading them; every state is the same.
// 0.37.0 for the stage timer (design/16 "Stage timer"): `LiveState.stageTimer` and the `stageTimer.*` events, which a
// 0.36.0 hub or tab refuses.
// 0.38.0 for the folders of playlists (design/40): `Playlist.folderId` and `LibrarySnapshot.playlistFolders`, which an
// older page neither shows nor asks for; it also imports without saying what to do with what is there.
// 0.39.0 for `AudioSettings.musicFadeMs`, which a 0.38.0 tab would strip when it saves the audio settings. In the same
// version music playlists (design/41): the settings document `music`, a loop's `musicId`, `musicCarries` and `part`, songs one
// after the other in the reducer (`AudioContent.song`, `LiveState.music`), and `music.next` and `music.play`.
// 0.40.0 for Guest Decks and Trusted <-> Untrusted bridges: `GuestSettings` in schemas.ts and dropoff/pair/edit-pass routes.
// 0.41.0 for running without the hub (design/42): `service` on live messages, `live.endTaken`, `live.adopt`'s `taken`.
// Slides taken into a running service, slides shown once and the way back (`take`, `aside`, `back`), fixes kept with it, services sent
// home (`HeldService`) and pairing an iPad (`rtc.signal`'s `pair`).
// 0.41.1 for `used` on the fallback bus (design/17): a window left open on 0.41.0 would still take a loop that ran on at the
// hub for a hub that has what was done at the operator, and show it for a moment.
// 0.42.0 for music out of ProPresenter (design/41 §6): a song of a music playlist may wait for its `file`, which a 0.41.1 tab
// would strip when it saves the playlist, and the song could not be found again.
// 0.43.0 for music that slides and items start (design/41 §7): a 0.42.0 tab would drop it from what it saves, and would not
// know that the music goes on.
// 0.44.0 for the stage timers of playlist items (design/16): a 0.43.0 tab would drop them from what it saves, and would
// show the audience's countdown on the stage.
// 0.45.0 for a stage look's own colours of the stage timer (`PropsRule.timerColors`): a 0.44.0 tab would drop them from what
// it saves.
// 0.46.0 for songs with chords (design/45): `Section.chart`, `meta.time` and `meta.capo`; and for the band (design/44):
// `Presentation.pdf` and `pdfs`, `PlaylistItem.band` and `Playlist.band`. A 0.45.0 tab would strip them when it saves. The
// events `item.band`, `rehearse` and `rehearse.audience`; an order of sections for the song that is on.
// 0.46.0 again with schemas.ts split into schemas/ (moved, not changed): each of its files is read here now.
// 0.46.0 again with live-state's index.ts split into its parts (moved, not changed): the same.
// 0.48.0 for sections and triggers (design/47): `PlaylistItem` has `part`, `trigger` and the kind 'trigger' (the kind 'action' is
// gone), slides, sections, songs and files have no lights or music, `MidiPreset.step`, `Output.ownLayout` and the settings
// `serviceParts`; the events `trigger.run` and `lights.step`, and `LiveState.ran` and `stageLook`. A 0.47.0 tab would strip them
// when it saves, and send the lights by its own rules.
// 0.49.0 for backgrounds that run on (ADR 0042): entering an item clears no background (`Cue.clearOnEntry` and a
// playlist item's `keepBackground` are gone), and a slide can show the next slide's (`Slide.backgroundFromNext`,
// `nextBackground.ts`, read here now). A 0.48.0 tab would clear where the others do not, and strip the field when it saves.
// Recorded again at the same version for what a rehearsal skipped: bandLive.ts adds `skips` to the record that the hub
// alone writes as a service ends. No client computes a state otherwise, and an older one reads past the new list.
// 0.49.1 for the name banner above the words (plan.ts `planFrame`): a 0.49.0 tab would draw it over them, where the others do
// not. The digest holds the band's fixes of the same day as well (bandLive.ts).
// 0.50.0 for a Bible passage over what is live (design/49): `LiveState.passage`, the events `passage.show`, `passage.part` and
// `passage.end`, and the action `biblePassage`. A 0.49.1 screen would refuse such a state, or show the slide under it.
// 0.51.0 for QR codes: `ShapeObject.qr`, the text a code opens. A 0.50.0 editor would strip it when it saves, and the code's
// link could not be changed any more.
// 0.52.0 for deck templates and the slide master (design/50, design/31 W13): `meta.template`, `meta.fromTemplate`, `TextObject.prompt`
// and the setting `newItems`. A 0.51.0 editor would strip what an empty box asks for when it saves, and list templates as decks.
// 0.53.0 for colours chosen in a chart: `ChartFill.was` and `ChartLine.was`, which of the chart's own colours a chosen one stands in
// for. A 0.52.0 editor would strip them when it saves, and the chosen colour could not go back, nor be told from the chart's own.
// 0.54.0: a playlist is called a plan, in the schemas, the events (`goLive` has `planId`), the live state (`resolved.plan`) and
// the routes. A 0.53.0 tab would ask for what is not there any more, and find no plans.
// 0.55.0 for colours linked to a deck's theme: `Rgba.theme`, the theme colour that one was taken as. A 0.54.0 editor would strip it
// when it saves, and the colour would stay behind when the deck gets another theme.
const RECORDED = {
  version: '0.55.0',
  digest: '2ed30de079154d69c5756a683af9d08dc39abf9f3629779aa7e5e751c4ebaea0',
};

/** Sources whose meaning every client shares with the hub, relative to the repository root. */
const SHARED = [
  'packages/live-state/src/index.ts',
  'packages/live-state/src/triggers.ts',
  'packages/live-state/src/actions.ts',
  'packages/live-state/src/invariants.ts',
  'packages/live-state/src/carry.ts',
  'packages/live-state/src/countdown.ts',
  'packages/live-state/src/cues.ts',
  'packages/live-state/src/goTo.ts',
  'packages/live-state/src/guards.ts',
  'packages/live-state/src/items.ts',
  'packages/live-state/src/music.ts',
  'packages/live-state/src/optimistic.ts',
  'packages/live-state/src/passage.ts',
  'packages/live-state/src/reduce.ts',
  'packages/live-state/src/screen.ts',
  'packages/live-state/src/sound.ts',
  'packages/live-state/src/state.ts',
  'packages/live-state/src/take.ts',
  'packages/live-state/src/textEdits.ts',
  'packages/domain/src/band.ts',
  'packages/domain/src/bandLive.ts',
  'packages/domain/src/bandRoom.ts',
  'packages/live-state/src/stageTimers.ts',
  'packages/domain/src/chart.ts',
  'packages/domain/src/content.ts',
  'packages/domain/src/cues.ts',
  'packages/domain/src/live.ts',
  'packages/domain/src/livePassage.ts',
  'packages/domain/src/music.ts',
  'packages/domain/src/nextBackground.ts',
  'packages/domain/src/schemas.ts',
  'packages/domain/src/schemas/actions.ts',
  'packages/domain/src/schemas/charts.ts',
  'packages/domain/src/schemas/decor.ts',
  'packages/domain/src/schemas/media.ts',
  'packages/domain/src/schemas/midi.ts',
  'packages/domain/src/schemas/motion.ts',
  'packages/domain/src/schemas/objects.ts',
  'packages/domain/src/schemas/outputs.ts',
  'packages/domain/src/schemas/plans.ts',
  'packages/domain/src/schemas/prerender.ts',
  'packages/domain/src/schemas/presentations.ts',
  'packages/domain/src/schemas/primitives.ts',
  'packages/domain/src/schemas/settings.ts',
  'packages/domain/src/schemas/slides.ts',
  'packages/domain/src/schemas/songs.ts',
  'packages/domain/src/schemas/sources.ts',
  'packages/domain/src/schemas/tables.ts',
  'packages/domain/src/schemas/text.ts',
  'packages/domain/src/schemas/timers.ts',
  'packages/domain/src/schemas/triggers.ts',
  'packages/domain/src/stageLook.ts',
  'packages/domain/src/stageTimer.ts',
  'packages/domain/src/three-names.ts',
  'packages/domain/src/triggers.ts',
  'packages/protocol/src/index.ts',
  'packages/renderer/src/plan.ts',
];

/** The source without comments, the APP_VERSION line and layout. */
function normalize(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1')
    .replace(/^export const APP_VERSION = .*$/m, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function digest(): string {
  const h = createHash('sha256');
  for (const rel of SHARED) {
    h.update(`${rel}\n`);
    h.update(normalize(readFileSync(new URL(`../../../${rel}`, import.meta.url), 'utf8')));
  }
  return h.digest('hex');
}

describe('APP_VERSION', () => {
  it('changes with the meaning of the sources every client shares with the hub', () => {
    const now = digest();
    expect(
      { version: APP_VERSION, digest: now },
      `The shared client sources changed (digest ${now}). If a client would compute anything differently, bump APP_VERSION in packages/protocol/src/index.ts; then record the version and digest in RECORDED (see the comment above it).`,
    ).toEqual(RECORDED);
  });

  it('fingerprints every live-state source and every schema, not only their indexes', () => {
    for (const rel of ['packages/live-state/src/', 'packages/domain/src/schemas/'])
      for (const name of readdirSync(new URL(`../../../${rel}`, import.meta.url)))
        if (name.endsWith('.ts') && !name.endsWith('.test.ts')) expect(SHARED).toContain(`${rel}${name}`);
  });

  it('ignores comments and layout', () => {
    expect(normalize('const a = 1; // note\n/* block\n */  const  b = "http://x";')).toBe(
      'const a = 1; const b = "http://x";',
    );
  });
});
