/**
 * B4 song tools (Split reveal, Convert to song, the bilingual band): the one switch of the feature, read by the
 * converter's version (`@ordo/pptx-scene` `converterVersion`: the converter marks translation boxes), the editor's
 * actions and the lyric-only band. A compile-time constant like `PRERENDER_ON`: false until the song-tools track's
 * switch commit, so this scaffolding changes nothing. Readers take it as an injected default
 * (`opts.songTools ?? SONG_TOOLS_ON`) and are tested both ways; a test never edits it.
 */
export const SONG_TOOLS_ON = false;
