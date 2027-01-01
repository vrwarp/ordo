# PRD 03: Presentation editor

A per-slide editor in the ProPresenter style, used in the venue or from home through the
edit PIN. The editor is part of the operator app but is disabled for presentations that
belong to the live playlist.

## Presentations

- A presentation has a title, a type (song, slides), optional metadata
  (author, CCLI number, copyright, key, tempo), a default background, a default theme, an
  ordered list of sections, and each section an ordered list of slides.
- Song presentations are created from lyrics text: pasted or imported, split into sections
  by labels (`Verse 1`, `Chorus`, `Bridge`, `Tag`, `Pre-Chorus`, `Ending`) and into slides
  by blank lines or a lines-per-slide setting (default 2 to 4, per presentation).
- Slides presentations (sermon, announcements) are free-form.
- A loop belongs to a playlist (design/37). It holds decks, videos and pictures and starts over until
  cleared or the next GO. A slide or picture has the loop's time (default 8 s) or its own; a video
  moves on when it ends. The same deck can be in a loop and be played by hand.

## Sections and arrangements

- Sections are labeled groups. The lyric parser recognizes common labels and their short
  forms (V1, C, B, PC, T, E) in English.
- An arrangement is an ordered list of section references (for example V1 C V2 C B C C).
  The default arrangement is the authoring order. Playlists reference a presentation plus
  an arrangement; adding a presentation to a playlist offers the saved arrangements or a
  new one for this service only.
- Editing a section's slides changes every arrangement that uses it.

## Slide editor

Canvas at the output's logical size (1920x1080 by default, resolution-independent
coordinates in the data model), with the slide's background shown behind.

Objects, in z-order, each selectable, movable, resizable, rotatable (tables do not turn: they have no rotate
handle, and a turn stored in an imported table is kept and drawn):

| Object   | Properties                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Text box | Position, size, text, font family, size, weight, style, color, alignment (horizontal and vertical), line height, letter spacing, outline (width, color), shadow (offset, blur, color), padding, fill color and opacity, corner radius                                                                                                                                                                                                                                                                                          |
| Image    | Position, size, media reference, fit (contain, cover, stretch), opacity, corner radius                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Shape    | Rectangle, ellipse, line, PowerPoint shapes (geometry shown read-only); fill (solid color or gradient), stroke (width, color, dash, arrowheads on open lines), shadow, opacity, corner radius                                                                                                                                                                                                                                                                                                                                  |
| Table    | Position, size; each cell's text and its formatting (font, size, bold, italic, underline, color, alignment), cell fill (solid color or none), rows and columns added and deleted; merged cells, borders and column widths shown as imported. 0.16.0: one Insert and one Delete menu, Merge / Unmerge / Distribute only when they apply, lettered and numbered row and column handles with a menu (mouse and touch), Tab in the last selected cell adds a row, row and column counts and "Split cell…" with counts in the panel |

- A shape can hold words: double-click it and type. The two move, resize and go as one, and the words wrap in the shape at their size.
- A QR code is drawn from a link (Insert, QR code), always black on white and square; its link can be changed later.
- Multiple text boxes per slide. The first text box of a song slide is the lyric box and
  is what the lower-third and stage looks read.
- Themes: a named set of default object styles plus a default lyric box geometry. Songs
  inherit the theme; a per-slide override is stored as the difference and shown with a
  marker. "Reset to theme" removes overrides. Applying a theme to a presentation rewrites
  nothing until the user confirms. Saving a theme with another look (or bringing back an earlier
  version of it) changes no song by itself: Library, Themes says how many songs use it and offers to
  update them. Accepted, each song gets what Apply gives it and is saved as a new version; songs that
  could not be updated (only to be viewed, edited by someone, changed meanwhile, unsaved changes here) are
  named with the reason.
- Fonts: the family picker lists fonts uploaded to the hub and Google Fonts added via
  search ([prd/05](05-library-media-import.md)). Every output loads the same font files.
- Align to slide and Screen placement (Center, Lower third, Tall lower third, Top) move the whole
  selection together (a shape and its text, a table, a group), by what the screens show of a turned box,
  which stays turned; on a 4:3 deck they work inside the deck's own area. They are in the side panel's
  Object tab and, for a selection of several objects, in the floating bar's Align menu.
- Copy and paste: text keeps its formatting between boxes and from Bible Gateway, Word or a web page;
  slide objects paste onto another slide (also in another tab). A slide holds what the screens can draw,
  200 objects and 16 pictures: adding past that is refused with a message instead of the new object
  silently missing on the screens. Something pasted that the editor cannot use is left out, and a part of
  the editor that fails to draw shows a message there while the rest of the app, the live controls
  included, keeps working.
- Selection and grouping (0.16.0): a drag from empty space selects every object wholly inside the box (Shift adds;
  on an iPad a one-finger drag from empty space), Ctrl/Cmd+A selects every object of the slide; Group (Ctrl/Cmd+G)
  makes a group of the selection, Ctrl/Cmd+Shift+G ungroups it or takes a member out; a click on a member of the
  selected group selects it alone, a double-click on its text types, Escape goes back up; a group's corner resize
  scales its text, lines and shadows with it.
- Tables are edited cell by cell: a click on the selected table picks a cell (on an iPad, a tap; a
  double-tap opens the cell's text in the panel), a double-click (or Enter) types in it; while typing, Tab
  moves to the next cell and adds a row after the last one, as in PowerPoint; with a cell picked, Tab and the
  arrow keys pick the next cell (Tab past the last one leaves the slide). Find and replace also finds text in
  tables. A table is never the lyric box.
- While typing in a text box, Tab and Shift+Tab go to the next and the previous text box of the slide (in Decks, in a
  list, they indent and outdent the item). In Decks, with nothing typed in, they select the slide's next and previous
  object, Enter types in a text box, and after the last object Tab goes on to the buttons.
- Undo and redo within an editing session; save creates a presentation revision
  ([prd/05](05-library-media-import.md), version history).
- Keyboard: arrow nudges, Shift for 10 px, Ctrl+D duplicate, Delete, Ctrl+Z, Ctrl+Y,
  Ctrl+S. After editing a text box's words on the slide, Escape ends the editing and the keys act on the
  box again (an arrow moves it, Delete deletes it, a second Escape drops the selection); they never edit
  letters the volunteer cannot see. With Find and replace open the slide keeps every shortcut.
- Typing Chinese, Japanese or Korean: the input method's candidate window opens by the text being typed,
  and Escape or Enter while choosing a candidate belong to the input method (they do not end the editing,
  jump to the next Find match or split a Lyric Script slide).
- Find and replace is a card at the top right of the slide area, never over the slide list or the side
  panel; clicking a match opens its slide and puts the words in editing on the slide with the match
  selected.
- The Background button in the top bar replaces the slide's background as the Slide panel's Replace…
  does: on a slide imported from PowerPoint the picked picture or video shows (the slide's own PowerPoint
  background is replaced), one undo step.
- The Slide panel's Background begins with a switch of three, so what a slide shows is always said. The first
  two remove what the slide had of its own, in one undo step. "Its own" offers the picture and the colour, and
  the slide changes when one is chosen.
  - **Same as before**: the slide has no background of its own and shows the one that is running. Where the
    presentation has a background this reads **Default**, and that one shows.
  - **Same as next**: it shows the background of the slide after it, and after the last slide of the deck that
    of the next item of the playlist.
  - **Its own**: a picture, a video, a colour or a countdown chosen for the slide.
- Contrast choices on a song's lyrics (Clean, Soft shadow, Outline, Outline + shadow), from the bar over the
  text or the side panel, stay as chosen when the song's theme changes.
- Songs open in the Lyric Script on a desktop: each slide's words in a field, by section. Typing there
  keeps the slide's formatting: bold, italic and colors stay on their words, and automatic verse numbers
  and bullets stay automatic (they are never typed into the words). 'Split at cursor' (Alt+Enter) cuts
  only where the caret is: at the end of a slide it starts an empty next slide, and it never cuts a word
  the volunteer did not choose; Auto-split (2 lines) and '---' and Enter split by lines; every split keeps
  the formatting on both slides.
- Alignment guides and snapping to the canvas center, edges and other objects.
- Preview: the editor shows the selected slide as drafted under every look (under the canvas, pills swap
  it for one look's screen, 'Editing' brings it back, and the "All N screens" tray shows every look; and
  the Previews page), drawn as the outputs draw it. Sending a slide from the editor to an
  idle output ("Send to preview") was removed from the editor by the owner's editor rework (#7,
  2026-11-09), deliberately; the hub's `preview` relay and the outputs' handling of it remain, unused by
  the UI. Thumbnails elsewhere are CSS approximations.

## On an iPad

The worship lead can do all of this from home on an iPad in Safari, with the edit or operate PIN:
library and search, the editor, playlists and arrangements, imports, media and fonts, and a Previews
page showing each slide on the main screen, the lobby lower third, the livestream key and the stage
display. The iPad never runs a service: there is no live view, Go live or output launch on it ("Go live
from the booth computer"); while a service runs, a "Live now" chip names it and its presentations are locked.
It installs to the home screen as a web app. See [design/15](../design/15-operator-app.md), "iPad
editing".

## On the booth computer and a laptop

The desktop editor puts the slide first: the slide list and the stage, with the Object, Slide and
Presentation panels in a side panel opened from the top bar or from the floating bar beside the selected
object. It fits the windows a church uses, down to a 1024x768 booth computer:

- The top bar's Object, Slide and Presentation tabs are the same, in the same place, with the side panel open
  or closed; the open panel's tab is lit, and pressing it again closes it.
- Nothing moves because of a click elsewhere: the slide list and the top bar's buttons keep their place when a
  panel opens, an object is selected or the canvas shows one screen's picture, and the top bar's buttons also
  when the view changes (canvas, Lyric Script, Speaker Notes). What does not apply is off and says why.
- Full screen gives the slide the whole screen; the panels, menus and dialogs work in it.
- Every top-bar control can be clicked: on a narrow window Object, Slide and Presentation are one Panels
  menu and the title gives way; if that is still too wide (a song at 1024 px), the right-hand tools move to
  a second row. Nothing is cut off, and nothing slides out of view when a control gets the keyboard focus.
- The floating bar stays inside the stage, wrapping to a second row when the side panel leaves it little room,
  and never covers the selected box's handles.
- The font list says it is the font ('Font'), and says 'Mixed' when the selected words use several fonts.
- The color picker stays idle while open (also on None), offers the deck's own colors first (also from
  an imported deck's tables, decorations, charts and gradients), and a gradient stop dragged past another
  keeps moving.
- On an iPad every control of the editor is a 44 px touch target, the color picker's swatches and gradient
  pins apart.

## Slide imports into the editor

- PPTX and PDF import produce one image slide per page. Each imported slide keeps a
  reference to the source file and page. An image slide from PPTX can be converted to an
  editable slide: the hub's text extraction supplies text boxes with approximate position
  and size, and the original rendered image is kept as the background until the user
  removes it. Fonts will not match the original; the UI says so.
- Lyrics import (SongSelect text or ChordPro) creates a song presentation with sections.

## Deferred (data model leaves room)

- Per-object build animations, vertical text.
- Built since (no longer deferred): auto-shrink to fit (`TextStyle.autofit: 'shrink'`), right-to-left text (bidi
  paragraph directions, renderer text2d.ts) and bulleted lists with per-line styling (domain bullets.ts).

## Acceptance

- Reproduce the venue's current song look and sermon title slide look pixel-close to
  ProPresenter at 1080p.
- A worship lead builds a full playlist from home in under 30 minutes using imports and
  arrangements, without the booth computer.
