/**
 * B5 Part A, "Make shapes editable" (Q62, Q91): a picture of shapes turned back into the shapes it was drawn from,
 * where they fit the converter's limits. The one switch of the feature, read by the re-import route
 * (`unpictureRefusal`: 400 'off'), its job (`unpictureJob`: answers 'gone', nothing changes) and the operator's button
 * (`canUnpicture`: hidden). A compile-time constant like `PRERENDER_ON`; readers take it as an injected default and are
 * tested both ways; a test never edits it. On since the B5 track's switch commit. Off returns to the behaviour of
 * before: Reset slide is unchanged either way, and nothing stored depends on it.
 */
export const RASTER_EDIT_ON = true;
