/**
 * d/svc item 7 (0.16.0 track SS, design/29 W46): the operator says when a slide was too slow to draw. A frame past its
 * time budget is dropped (the slide keeps the part it draws at once, design/14 "The underlay frame"); 0.15.0 wrote one
 * diagnostics line and counted it, and said nothing on the operator's screen. On: the output's health carries the
 * count and the cue it last happened on (`OutputHealth.framesOver`, `framesOverCue`, optional), and the operator's top
 * bar says "Slide 12 of 'Easter' was too slow to draw, so a simpler version of it is shown." while that cue is live
 * (the item's name and the slide's number from its own resolved state; the slide's text never). Off: the output sends
 * neither field and the operator shows nothing (0.15.0). A compile-time constant read by the output and the operator
 * as an injected default and tested both ways; a test never edits it.
 */
export const FRAMES_OVER_NOTICE_ON = true;
