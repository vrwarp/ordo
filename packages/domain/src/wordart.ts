/**
 * B3 WordArt (design/27 M8 `prstTxWarp`): text drawn bent along its preset. The one switch of the feature, read by
 * the converter's version (`@ordo/pptx-scene` `converterVersion`), the warp painter's loader and the picture key.
 * A compile-time constant like `PRERENDER_ON`: false until the WordArt track's switch commit, so this scaffolding
 * changes nothing. Every reader takes it as an injected default (`opts.wordart ?? WORDART_ON`) and is tested both
 * ways; a test never edits it.
 */
export const WORDART_ON = false;
