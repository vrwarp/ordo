/**
 * B4 song tools (Split reveal, Convert to song, the bilingual band): the one switch of the feature, read by the
 * converter's version (`@ordo/pptx-scene` `converterVersion`: the converter marks translation boxes), the editor's
 * actions and the lyric-only band. A compile-time constant like `PRERENDER_ON`: on since the song-tools track's
 * switch commit (B4, owner OQ3/OQ4 narrow scope); false returns every reader to the behaviour of 0.13.0. Readers
 * take it as an injected default (`opts.songTools ?? SONG_TOOLS_ON`) and are tested both ways; a test never edits
 * it.
 */
export const SONG_TOOLS_ON = true;
