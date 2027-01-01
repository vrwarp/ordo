import { fileUrl } from '@ordo/client';
import { isTemplate, type Media } from '@ordo/domain';
import { confirmDialog } from '../components/Confirm.tsx';
import type { MenuItem } from '../components/Menu.tsx';
import { accessTo, mayEdit } from '../lib/access.ts';
import { fetchOriginal, originalOf, pptxEnding } from '../lib/originalFile.ts';
import { upsertLocal, useLibrary } from '../state/library.ts';
import { dismissToast, errorText, toast } from '../state/toasts.ts';
import { useUnsaved } from '../state/unsaved.ts';
import { useGuestMode } from './guest/guestMode.ts';
import { ask, type OpenAs } from './dialogs.ts';
import { editHash, printHash } from './route.ts';
import { accessFor, madeWords, openToAll, teamFor } from './templates.ts';

/** Handing a deck out (design/31 W6, W11; J12, J13): print or PDF, a PowerPoint file, a deck file. */
const lookup = () => {
  const all = new Map(useLibrary.getState().data.media.map((m) => [m.id, m]));
  return (id: string): Media | undefined => all.get(id);
};

/** The deck as saved, its open draft saved first; undefined when that fails (the editor says why). */
export async function savedDeck(id: string) {
  const draft = useUnsaved.getState().items[`pres:${id}`];
  if (draft && !(await draft.save())) return undefined;
  return useLibrary.getState().data.presentations.find((p) => p.id === id);
}

export function giveFile(file: Blob, name: string): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  // Characters no file system takes.
  a.download = name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ').trim() || 'deck';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Runs `work` with its progress in one message on screen; an error becomes a message too. */
async function withProgress<T>(
  what: string,
  work: (tell: (frac: number) => void) => Promise<T>,
): Promise<T | undefined> {
  let id = toast(`${what}…`, 'info', 0);
  let last = 0;
  try {
    return await work((f) => {
      const pct = Math.floor(f * 10) * 10;
      if (pct <= last) return;
      last = pct;
      dismissToast(id);
      id = toast(`${what}… ${pct}%`, 'info', 0);
    });
  } catch (e) {
    toast(`${what} did not work: ${errorText(e)}`, 'error', 10_000);
    return undefined;
  } finally {
    dismissToast(id);
  }
}

async function asPowerPoint(id: string): Promise<void> {
  const p = await savedDeck(id);
  if (!p) return;
  const file = await withProgress('Creating PowerPoint file', async (tell) =>
    (await import('./pptxExport.ts')).deckToPptx(p, lookup(), tell),
  );
  if (!file) return;
  giveFile(file, `${p.title}.pptx`);
  toast('Exported PowerPoint file with each slide as an image and your notes as text.', 'ok', 8000);
}

export async function asDeckFile(id: string, withoutFonts?: ReadonlySet<string>): Promise<void> {
  const p = await savedDeck(id);
  if (!p) return;
  // A template is made to be given away: its maker chooses which of the church's fonts go along.
  if (isTemplate(p) && !withoutFonts) {
    const fonts = (await import('./deckFile.ts')).uploadedFamilies(p, useLibrary.getState().data.fonts);
    if (fonts.length) return ask({ do: 'file-fonts', id, fonts });
  }
  const r = await withProgress('Creating deck file', async (tell) =>
    (await import('./deckFile.ts')).saveDeckFile(p, lookup(), useLibrary.getState().data.fonts, tell, {
      withoutFonts,
    }),
  );
  if (!r) return;
  giveFile(r.file, `${p.title}.ordo`);
  toast(
    r.pictured
      ? `Saved. ${r.pictured === 1 ? '1 slide was saved as an image' : `${r.pictured} slides were saved as images`} and can’t be edited in the file.`
      : 'Saved. Open it from Import on another ordo hub.',
    'ok',
    10_000,
  );
}

export async function openDeckFiles(files: readonly File[], folderId?: string, team?: string): Promise<void> {
  for (const f of files) {
    const head = await (await import('./deckFile.ts')).deckFileHead(f);
    // A guest has no church to give a template to: for them it is a deck.
    const as: OpenAs | undefined =
      head?.template && !useGuestMode.getState().active
        ? await new Promise((done) => ask({ do: 'open-template', title: head.title, done }))
        : { as: 'deck' };
    if (!as) continue;
    const whose = as.as === 'template' ? as.who : undefined;
    const r = await withProgress(`Opening ${f.name}`, async (tell) =>
      (await import('./deckFile.ts')).openDeckFile(
        f,
        useLibrary.getState().data.fonts,
        tell,
        as.as === 'template' ? undefined : folderId,
        (families) =>
          confirmDialog(
            'Add its fonts too?',
            `This deck uses fonts not in this library: ${families.slice(0, 8).join(', ')}${families.length > 8 ? '…' : ''}. Adding them makes them available to every deck. Without them, text will use a similar font.`,
            'Add the fonts',
          ),
        false,
        as.as === 'template' ? teamFor(whose) : team,
        as.as === 'template' ? { template: true, who: accessFor(whose) } : {},
      ),
    );
    if (!r) continue;
    upsertLocal('presentations', r.deck);
    if (r.missing)
      toast(
        `${r.deck.title}: ${r.missing} ${r.missing === 1 ? 'image, clip, or font' : 'images, clips, or fonts'} couldn’t be imported.`,
        'warn',
        10_000,
      );
    else if (as.as === 'template') toast(madeWords(r.deck.title, whose), 'ok', 8000);
    else
      toast(`Imported “${r.deck.title}”.${!folderId && !team && openToAll() ? ` ${openToAll()}` : ''}`, 'ok');
    if (r.noFont.length)
      toast(
        `${r.noFont.length === 1 ? `The font ${r.noFont[0]} is` : `The fonts ${r.noFont.join(', ')} are`} not in the file. Words in ${r.noFont.length === 1 ? 'it' : 'them'} are shown in a similar font until you choose another.`,
        'warn',
        12_000,
      );
    if (files.length === 1) location.hash = as.as === 'template' ? '#/templates' : editHash(r.deck.id);
  }
}

async function asSanitizedDeckFile(id: string): Promise<void> {
  const p = await savedDeck(id);
  if (!p) return;
  const includeNotes = await confirmDialog(
    'Save sanitized deck for guests',
    'Hidden slides, conflict copies, and internal metadata will be stripped. Include speaker notes in the guest file?',
    'Include notes',
  );
  const r = await withProgress('Creating sanitized guest deck file', async (tell) =>
    (await import('./deckFile.ts')).saveDeckFile(p, lookup(), useLibrary.getState().data.fonts, tell, {
      sanitizeForGuest: { stripNotes: !includeNotes },
    }),
  );
  if (!r) return;
  giveFile(r.file, `${p.title} (guest).ordo`);
  toast('Saved sanitized guest deck file (.ordo).', 'ok', 8000);
}

/** The file it was imported from, byte for byte: nothing changed here since is in it. */
async function asOriginal(id: string): Promise<void> {
  const p = useLibrary.getState().data.presentations.find((x) => x.id === id);
  const from = p && originalOf(p);
  if (!from) return;
  const file = await withProgress('Downloading the original', (tell) =>
    fetchOriginal(fileUrl(from.hash), tell),
  );
  if (!file) return;
  giveFile(file, `${p.title}.${from.kind === 'pdf' ? 'pdf' : await pptxEnding(file)}`);
  toast('Downloaded the file as it was imported. Changes made in ordo aren’t in it.', 'ok', 8000);
}

/**
 * For whoever may change the deck: the file can have slides that were deleted before the deck was shown to others. A guest's
 * browser keeps no original (`fileUrl` has nothing for it).
 */
function originalItems(id: string): MenuItem[] {
  const lib = useLibrary.getState().data;
  const p = lib.presentations.find((x) => x.id === id);
  const from = p && originalOf(p);
  if (!from || !mayEdit(accessTo(lib, 'presentations', id)) || !fileUrl(from.hash)) return [];
  return [
    {
      label: 'Download the original file',
      onSelect: () => void asOriginal(id),
    },
  ];
}

export const downloadItems = (id: string): MenuItem[] => [
  {
    label: 'Print or save as PDF',
    onSelect: () =>
      void savedDeck(id).then((p) => {
        if (p) location.hash = printHash(id);
      }),
  },
  { label: 'Download as PowerPoint', onSelect: () => void asPowerPoint(id) },
  ...originalItems(id),
  { label: 'Save as a deck file (.ordo)', onSelect: () => void asDeckFile(id) },
  { label: 'Save sanitized deck for guests (.ordo)', onSelect: () => void asSanitizedDeckFile(id) },
];
