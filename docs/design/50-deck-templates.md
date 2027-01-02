# Design 50: Deck templates

Status: built (2027-01-01), all six steps of §8. The journeys are in [prd/18](../prd/18-deck-templates.md), and `e2e/decks-templates.spec.ts` goes
through them. §11 says what differs from the plan.

Packages and apps involved:

- `packages/domain`: `meta.template` (`schemas/presentations.ts`) and the setting (`schemas/settings.ts`).
- `packages/protocol`: who a new item is for, in `POST /presentations`.
- `apps/hub`: `routes-decks.ts`, `access.ts` (`made`), `routes-settings.ts`.
- `apps/operator`: `decks/` (Home, the new windows, `deckFile.ts`), the editor's header, `views/settings/DecksPage.tsx`.

It builds on the layouts of [design/31](31-decks-app.md) §4.4 and §4.7, the access rules of [design/34](34-accounts-and-access.md) and
[design/35](35-team-owned-decks.md), and the three layout fixes of §8, which come first.

## 1. What it is for

Somebody made 36 templates for ordo by hand. They could only be finished decks: there was no way to keep one as a template, and its
maker had not found the layouts. A church makes few templates, and everybody is meant to use them. So:

- Anyone can make a template from a deck, and everyone can start a deck from it.
- What is made from it goes on looking like it, new slides included.
- A church can give its templates to another church, as files.

## 2. Decided

By the owner, 2027-01-01:

1. Within the church first. Files between churches, and templates that come with ordo, after that.
2. **Everyone in Decks can use and edit a new template.** If that becomes a problem, it is changed.
3. **An admin sets the default sharing**, for templates and for decks.
4. **A deck records the template and the version it was made from**, and does not change with it.

## 3. What a template is

**A deck with a mark**: `Presentation.meta.template: true`. Editing, sharing, teams, history and the trash are then those of a deck.

- **A mark of its own, not the tag `template`**, which design/28 §2.10 planned for phones and which is not built. Tags are free text: a
  deck that somebody tagged "template" for their own reasons would leave everybody's lists at the update. Phones use the
  mark too when that part is built.
- **The hub keeps the mark.** It is set when the template is made, and a save or an earlier version put back cannot add or remove it.
  Otherwise a page opened before the update would turn a template into a deck by saving it.
- **A new deck is a copy.** Changing a template changes no deck made from it, as in Google Slides and PowerPoint.
- **A deck records where it came from**: `meta.fromTemplate: { id, rev }`, the template and its version. Nothing is shown and nothing follows it
  yet; it is there from the first release because it cannot be found out later (§9).
  - The hub writes it when a deck is made from a template, and keeps it as it keeps the mark.
  - It has no name in it: a deck can be shared further than its template.
  - A copy of the deck keeps it. A template made from the deck, and a deck file, do not have it.
  - The template may be gone. Then the record means nothing, and the deck is as it was.
- **A template is in no deck list**: not in My decks, Everyone, a team's page or the search for decks, and not in what Booth offers for a
  playlist. It is in the trash like any deck.

## 4. What people see

### 4.1 Starting a deck

"Start a new deck" on Home shows Blank, then templates, then ordo's own starters, in one row. **All templates** opens a page with a search and
the templates in groups: Everyone, each team, Only me, and ordo's.

- A click on a template shows its slides, with **Create deck** (since 2027-01-02, by the owner; before, a click made the deck). That makes a
  deck in the folder that is open, and opens it. It never opens the template. Blank deck makes one at once.
- The row has seven cards. **Show more templates** opens it downward, to four rows at most; what is over that is on the page of all templates.
- **What was used last comes first**, in the row and in each group of the page. Of the church's templates the decks somebody made from them
  tell it, on every device; for ordo's own, which leave no origin in a deck, the browser keeps it.
- **A deck that is left as it was made goes to the trash by itself**, with a message and **Keep it**. So does one whose tab was closed, when Decks
  is opened again in that browser. It stays when anything in it was saved, when it was shared, moved, shown, practiced, printed, commented on
  or put in a playlist, or while it is open elsewhere. This is not for copies, imports or new templates. In a folder whose owner is
  somebody else it stays too, since only who may delete a deck can throw it away.
- The deck has the template's name and the coming Sunday, "Romans (Jan 10)", as "Make a copy" names one (`nameForNextUse`). Whoever starts
  from it every week can tell the decks apart. ordo's own starters keep the names they give today.
- Searching the decks also says how many templates match, with a link to them.
- Each card has a menu: Use, Look at the slides, Edit template, Save as new template, Share, Save as file (§7), Delete. What somebody may not do is
  not in it.

### 4.2 Saving one

**File > Save as template…**, and the same in a deck's menu on Home. The deck stays as it is; the template is a new item. The window asks:

| Field              | At first                                                           |
| ------------------ | ------------------------------------------------------------------ |
| Name               | The deck's, without its date                                       |
| Who can use it     | The church's default (§6): "Everyone in Decks can use and edit it" |
| Keep speaker notes | Off. Only asked when there are any                                 |
| Keep hidden slides | Off. Only asked when there are any                                 |

"Who can use it" offers the three choices of §6 and each team of the person. A template for a team lives in that team.

**What must not come along.** The deck may be private, and the template is everybody's a moment later. Notes and hidden slides are left
out unless asked for. Always left out: comments, earlier versions, links, the folder, second versions of a slide (`secondOf`), what a
countdown replaced (`backgroundBefore`), and **the PowerPoint file it was imported from**. That file still has every note and hidden slide,
whatever the boxes say. The window shows the slides that will be in the template, so that a name or a prayer request on one is seen in time.

**Words on the slides stay** as sample text. Whoever wants a prompt instead clears the box, and it asks again.

### 4.3 Editing one

**Edit template** opens it in the editor for decks. There is no second editor, since a template has the same two parts as a deck:

| Part                                               | What it does                                 | Where                      |
| -------------------------------------------------- | -------------------------------------------- | -------------------------- |
| The layouts, "Every slide" among them (the master) | How every slide looks, those added later too | **Edit layouts**           |
| The slides                                         | What a new deck has in it at the beginning   | The slides, as in any deck |

- **A band across the top** says what this is: "Template. Changes show in decks made from now on." When others have it: "Everyone in Decks uses it."
  It has the buttons **Use template**, **Edit layouts** and **Save as new template**. When others have the template, Use template comes first and is
  the large one: whoever came here to write a deck of their own has the way out in front of them.
- **It opens on the slides**, since that is what people get, with the layouts one click away. Somebody who wants to change one word of a sample does
  not land in the master.
- **Present, Send to Booth and the links for an audience are not offered.** Practice and print are.

**What belongs to the master says so.** A click on a bar or a logo that a layout draws does nothing today. It then says "This is on every slide", or
"This is on the layout Title", with **Edit layouts**, which opens that layout. This is so in every deck, and it is how people find the master.

**Making one from nothing**: a blank deck, its theme, its layouts, a few sample slides, Save as template. **New template** on the page of all
templates is a shorter way: it makes a blank template, only for its maker until they share it, and opens its layouts. A half-finished one
should not be in everybody's list.

**The mistake to help with** is the one our tester made: the same bar pasted on every slide, so that the slide somebody adds has none.
Save as template looks for an object that is the same and in the same place on most slides and on no layout. It then says "This is on 6 of 7
slides, but new slides won't have it" and offers **Put it on every slide**, which moves it to the master and takes away the copies. One
undo step, and never done unasked.

**The same template, or a new one.** Changes go into the open template as one works, as Decks saves every deck. To keep it as it was, there is
**Save as new template**, in the band and in the File menu: it asks for a name and who can use it, and opens the new one. Whoever can only use
a template has it too, on its card.

- Whoever presses it after changing something has changed the first one already. The window then has a box, **Put “Sermon” back as it was when
  you opened it**, on at first. It is not offered when somebody else has changed the template meanwhile, since their work would go too.
- A deck started while somebody changes the template has the template as it was at that moment. Nothing is published. With few templates and few
  who edit them this is enough; History brings back what was there before.

## 5. Who may do what

The rules are those of decks (design/34 §4.2, design/35 §3); only the first share is new.

| Shared as                       | Start a deck from it | Edit it, and share it | Delete it, give it away   |
| ------------------------------- | -------------------- | --------------------- | ------------------------- |
| Everyone can edit (the default) | Everyone in Decks    | Everyone in Decks     | Its maker                 |
| Everyone can use                | Everyone in Decks    | Its maker             | Its maker                 |
| Only me                         | Its maker            | Its maker             | Its maker                 |
| A team                          | Its people           | Its people            | As for what the team owns |

- "Everyone" is a share like any other, so the Share window changes it later. It says "can use" in place of "can view".
- **What this costs.** Whoever can edit can also change who has it, as for a deck. Its maker is told, with Undo, as today. One person
  can spoil a template for all: History brings it back, and only its maker deletes it, into the trash for 30 days.
- **The pictures in it** are open to whoever may open the template, by the rule for decks. A deck made from one goes on having its
  pictures and its fonts when the template is deleted.
- **When its maker leaves**, an admin hands the template over with their files.
- **A hub without accounts** has everything for everyone: no question who, and no setting.
- **Guests** see ordo's own starters only.

## 6. The default sharing

Settings → Decks, for admins: **Who can open what people make**.

| Setting       | At first                            | Choices                                                             |
| ------------- | ----------------------------------- | ------------------------------------------------------------------- |
| New templates | Everyone can edit                   | Everyone can edit · Everyone can use · Only the person who made it  |
| New decks     | Only the person who made it, as now | Everyone can edit · Everyone can view · Only the person who made it |

- **Only for what is made afterward.** Nothing that exists changes, and the page says so with the number: "41 templates stay as they are". Changing
  those too is left out until somebody asks; each maker would have to be told.
- **A start, not a limit.** People choose otherwise in the window or with Share.
- **A place goes first.** What is made in a folder or a team has the access of that place.
- **For new decks** it counts for a blank deck, one from a template, and an import. It does **not** count for "Make a copy", which promises a
  private one, for a guest's deck that is accepted, or for what Booth makes.
- **People are told.** When new decks are not private, the line above "Start a new deck" says "Everyone in Decks can edit new decks", and
  the message after an import does too. People expect a new deck to be their own: a sermon draft must not be open by surprise.
- **The hub applies it**, not the page: a page that does not know the setting gets the right shares. It is a key of its own in the settings
  (`newItems`), which only an admin may write, as with `guests`. An admin without Booth must be able to save it too, which the
  settings route does not promise today.
- Each change is in the access log.

The advice is to leave decks private. Templates exist to be shared; decks hold drafts.

## 7. Templates as files

The deck file (`.ordo`) has the slides, layouts, themes, pictures, clips and uploaded fonts of a deck today. Templates use the same file, so
there is one format to keep.

- **The mark** is in the file. Opening one asks **Add to templates** or **Make a deck**, and for a template who can use it, as in §4.2. A
  church whose ordo is older opens it as a deck.
- **What saving it leaves out** is the same as in §4.2.
- **Layouts from PowerPoint** have to be completed first. A slide with shapes that are in files on the hub goes into the deck file as a picture. A
  layout is written as it is, without those files, and could lose the shapes at the other church. They are put into the file, or drawn into one picture
  under the boxes.
- **Fonts.** The file has the fonts the church uploaded, and not every license lets them be passed on. Saving lists them, with a box for each.
  Opening a file names each font that is missing and what stands in for it: "The font Gotham is not in the file. Titles are shown in Inter."
- **Opening is as safe as today**: every picture and font goes through the hub's ordinary checks.
- **Several templates in one file** come later, when somebody has a set to give away.

**Templates that come with ordo** are such files in the release, listed under ordo's own and never written to a hub's library. They may only
have pictures and fonts that we may give to others. Eight to twelve good ones are better than 36. Which ones is decided when the church has used some.

## 8. Building it

First, apart from this design: the layouts are easier to find, a background on "Every slide" reaches the slides, and a layout can have boxes and prompts
of its own. A template saved before that could not do what it is for.

Each step is a release that can stay in use:

1. **Templates in the church**: the mark, Save as template, the row and the page, Edit template with its band, everyone can edit.
2. **The default sharing** in Settings → Decks.
3. **The check for pasted things** (§4.3). The 36 decks can then be saved as templates without being made again by hand.
4. **Files between churches.**
5. **Templates with ordo**, and "Add from template" on phones (design/28 §2.10).
6. **Templates in Booth**: its "New" offers Booth's templates and everyone's. What is made there is Booth's.

"This is on every slide" (§4.3) needs no template and can come with step 1 or before it.

Step 1 makes what §6 sets, so the hub reads the default from the beginning, and step 2 adds only the key and its page.

**Tests.**

- The stranger test (`private.test.ts`) gets a template in each row of §5, its pictures included.
- A template from a private deck with notes, a hidden slide, comments and a PowerPoint file: another person finds none of them, in the
  template, its history or its files.
- Changing the default changes no share that exists. A copy of a private deck stays private with every setting.
- A save without the mark, and an earlier version put back, leave a template a template.
- A deck made from a template has its id and version, a copy of the deck too; a template made from it, and a deck file, have none.
- No list of decks and no picker in Booth has one.
- In the browser: save, start a deck as somebody else, add a slide and see the master on it; change the template, and the deck stays as it was.

## 9. Not in this design

- **A deck that takes on a template's look.** Useful, and much larger: the slides' layouts must be matched to those of the template.
- **Decks that follow their template.** A change on Saturday night must not move a deck for Sunday. "This template has changed. Update this
  deck?" can come later, from the record of §3. To leave alone what people changed it must compare with the version the deck was made from, and the
  hub does not keep every version for good: it would have to keep those that decks name, or compare with the deck's own layouts.
- **Publishing a template** in versions. If changes that are seen at once become a problem, this is the answer.
- **A page of templates on the internet** for all churches. Files do for now.

## 10. Open

1. **Does New template start private?** §4.3 says yes, since it is empty, though the church's default is everyone.
2. **May everyone who can edit a template also delete it?** §5 says no, as for decks.

## 11. As built

The mark, what a template leaves out (`templateFrom`) and the origin are in `packages/domain/src/templates.ts`. In Decks: `decks/templates.ts`,
`TemplatesPage.tsx`, `SaveTemplateDialog.tsx`, the editor's `TemplateBar.tsx`, and `ops/pasted.ts` for what was pasted on each slide.

- **Who a new item is for** is `POST /presentations?for=edit|view|mine`, or `?place=<team>`. Without it `openNew` (`enforce.ts`) takes the church's
  default, for imports too. A template lies in no folder.
- **The PowerPoint file**: a template has no reference to it at all, on no slide. A slide that showed a picture of its page has it as an ordinary
  picture. Paragraphs that the file hides are blotted out.
- **The setting** is `settings.newItems`, saved by `PUT /new-items`, which any admin may use. It is in Booth under Settings → Decks, and in Decks under
  People and teams → **New decks**, for an admin without Booth.
- **Templates that come with ordo** are drawn in code (`decks/ordoTemplates.ts`) and are no files: a look, a few shapes on "Every slide" and
  prompts. So nothing is downloaded, no picture or font has a license to ask about, and a test holds each to what this design asks of a template.
  There are ten. A deck made from one records no origin.
- **Under ordo's own** the page lists the simple starting decks too (`starters.ts`), which Home leaves out when the church's templates need the room:
  the strip has seven cards, the blank one, what was used last, then at most three of the church's, and ordo's first. Opened, it has the others.
- **A started deck** (`decks/untouched.ts`) is noted in the browser until it is changed. `POST /presentations/:id/discard` puts it in the trash, and
  the hub keeps it if it is not version 1 any more or somebody has to do with it. A tab that has it open holds a Web Lock against the others.
- **On the cards** an empty box shows what it asks for, or a template of prompts would look empty.
- **"Put it back"** saves what this page had when the template was opened, as a new version. After a reload of the page there is nothing to put back.
- **"Make a copy" is not offered for a template**: Use template makes a deck of it, and Save as new template another template.
- **Practice is not offered** in a template, as Present is not. Print is.
- **A background** that is on most slides and on no layout is offered for "Every slide" too, like a pasted bar.
- **Layouts with shapes in files** go into a deck file as one picture under their boxes, on the layout's background.
- **Booth** has "From a template…" beside New presentation, from `GET /templates`: Booth's and everyone's. Templates are edited in Decks only.
- **On a phone** a template starts a deck, and its slides are in the sheet of New slide, each as it looks there. Making and editing one needs a computer
  or a tablet.
- **Not built**: several templates in one file.
