/**
 * Shared by the private tests (design/34 §6): a hub in one process or two, with one person's private things on it, each
 * with a name that is nowhere else, so that a test can look for them in any answer.
 */
import { type Media, newId, type Presentation } from '@ordo/domain';
import JSZip from 'jszip';
import type { HubConfig } from '../src/config.ts';
import { vi } from 'vitest';
import type { Library } from '../src/library.ts';
import { Store } from '../src/store.ts';
import { accountsHub, accountsTwoProcesses, addPerson, type PersonClient } from './accounts-helpers.ts';
import { type Client, song, type TestHub } from './helpers.ts';
import type { TwoProcesses } from './phones-helpers.ts';
import { bigSlide, fullOf, makePng, textObject, uploadSlideFile } from './prerender-helpers.ts';

export type AnyHub = TestHub | TwoProcesses;
export const MODES = [
  ['one process', accountsHub],
  ['two processes', accountsTwoProcesses],
] as const satisfies readonly (readonly [string, (o?: Partial<HubConfig>) => Promise<AnyHub>])[];

export const closeHub = (h: AnyHub | undefined) => h && ('base' in h ? h.close() : h.cleanup());
export const libraryOf = (h: AnyHub): { lib: Library; cfg: HubConfig } => ('base' in h ? h.lib : h);

let pictures = 0;
/** A picture of its own bytes each time. */
export const newPicture = () =>
  makePng(16 + (++pictures % 200), 9 + Math.floor(pictures / 200), { seed: 60 });

export async function sendMedia(c: Client, bytes: Buffer, name: string): Promise<Media> {
  const body = new FormData();
  body.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), name);
  return c.json<Media>('/media', { method: 'POST', body });
}

/** A deck as a client sends it: one slide with these words and, if given, a picture. */
export function deckOf(
  title: string,
  o: { text?: string; mediaId?: string; id?: string } = {},
): Presentation {
  const p = song(title);
  const slide = {
    id: newId(),
    objects: [textObject(newId(), o.text ?? 'Words')],
    ...(o.mediaId ? { backgroundMediaId: o.mediaId } : {}),
  };
  const section = { id: newId(), label: 'Slides', short: 'S', slides: [slide] };
  return {
    ...p,
    ...(o.id ? { id: o.id } : {}),
    kind: 'slides',
    sections: [section],
    arrangements: [{ id: newId(), name: 'Default', sectionIds: [section.id] }],
  } as unknown as Presentation;
}

/** Every id, name and hash of what is private. A stand-in of the same shape names things nobody has. */
export type Things = {
  deck: string;
  title: string;
  oldTitle: string;
  words: string;
  slide: string;
  folder: string;
  folderName: string;
  media: string;
  mediaName: string;
  picture: string;
  font: string;
  fontFamily: string;
  fontFile: string;
  head: string;
  page: string;
  key: string;
  comment: string;
  commentText: string;
  link: string;
  job: string;
  jobFile: string;
  upload: string;
  uploadName: string;
  /** "Present on another computer", for the deck. */
  pair: string;
  /** The deck that a guest's submission became when Maria took it. */
  taken: string;
};

const hex = () =>
  [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** The same shape, and nothing of it is on the hub. */
export function nothings(): Things {
  const [id, h] = [() => newId(), hex];
  return {
    ...{
      deck: id(),
      slide: id(),
      folder: id(),
      media: id(),
      font: id(),
      comment: id(),
      link: id(),
      job: id(),
      upload: id(),
      pair: id(),
      taken: id(),
    },
    ...{ picture: h(), fontFile: h(), head: h(), page: h(), key: h() },
    ...{
      title: 'Nothing A',
      oldTitle: 'Nothing B',
      words: 'Nothing C',
      folderName: 'Nothing D',
      mediaName: 'Nothing E',
    },
    ...{ fontFamily: 'Nothing F', commentText: 'Nothing G', jobFile: 'Nothing H', uploadName: 'Nothing I' },
  };
}

/** `submission`: what a guest sent. The inbox is everyone's in Decks; what it became is Maria's. */
export type World = { h: AnyHub; maria: PersonClient; things: Things; submission: string };

/** A guest sends a deck through a drop-off link, as its page does. */
export async function dropOff(
  h: AnyHub,
  link: { id: string; secret: string },
  sent: Record<string, unknown>,
): Promise<{ submission: { id: string; rev: number }; receipt?: string }> {
  const at = `${'base' in h ? h.base : h.url}/api/v1/dropoff/${link.id}`;
  const post = (path: string, json: unknown, cookie = '') =>
    fetch(`${at}${path}`, {
      method: 'POST',
      headers: { 'x-ordo': '1', 'x-ordo-app': 'decks', 'content-type': 'application/json', cookie },
      body: JSON.stringify(json),
    });
  const opened = await post('/open', { secret: link.secret });
  const res = await post('/submit', sent, opened.headers.getSetCookie()[0]?.split(';')[0]);
  if (res.status !== 201) throw new Error(`the drop-off answered ${res.status}: ${await res.text()}`);
  return (await res.json()) as { submission: { id: string; rev: number }; receipt?: string };
}

/** Maria's private things: one of everything the library keeps with a deck. */
export async function makeWorld(h: AnyHub): Promise<World> {
  const { lib, cfg } = libraryOf(h);
  const maria = addPerson(h, { name: 'Maria' });
  const folderName = 'Zwetschgenlager';
  const folder = (
    await maria.json<{ id: string }>('/folders', { method: 'POST', json: { name: folderName } })
  ).id;
  const mediaName = 'Mirabellenfoto';
  const media = await sendMedia(maria, newPicture(), `${mediaName}.png`);
  // Prepared, so that nothing but the tests changes it from here on.
  await vi.waitFor(
    async () => {
      const { state } = await maria.json<Media>(`/media/${media.id}`);
      if (state !== 'ready') throw new Error(`the picture is ${state}`);
    },
    { timeout: 30_000, interval: 50 },
  );
  const oldTitle = 'Quittenentwurf';
  const words = 'Stachelbeerworte';
  const first = { ...deckOf(oldTitle, { text: words, mediaId: media.id }), folderId: folder };
  const made = await maria.json<Presentation>('/presentations', { method: 'POST', json: first });
  // a slide with a file of its own, as a heavy imported one has
  const full = fullOf(bigSlide('heavy', 300, 'Schlehen'));
  await uploadSlideFile(maria, full.pages);
  const title = 'Zwetschgenkuchen';
  const section = made.sections[0]!;
  const saved = await maria.json<Presentation>(`/presentations/${made.id}`, {
    method: 'PUT',
    json: { ...made, title, sections: [{ ...section, slides: [...section.slides, full.standIn] }] },
  });
  const fontFamily = 'Holunderschrift';
  const file = await new Store(cfg.dataDir, lib).putBytes(
    new Uint8Array([...new TextEncoder().encode('holunder'), 1, 2]),
    {
      ext: 'ttf',
      mime: 'font/ttf',
      dir: 'fonts',
    },
  );
  const font = lib.fonts.upsertFont({
    family: fontFamily,
    weight: 400,
    style: 'normal',
    file,
    source: 'upload',
    scope: made.id,
  } as never);
  lib.emit([{ kind: 'font', id: font.id, entity: font }]);
  const commentText = 'Himbeerbemerkung';
  const comments = await maria.json<{ id: string }[]>(`/presentations/${made.id}/comments`, {
    method: 'POST',
    json: { slideId: section.slides[0]!.id, text: commentText },
  });
  const link = await maria.json<{ id: string }>(`/presentations/${made.id}/links`, {
    method: 'POST',
    json: { can: 'comment', notes: true, days: 7 },
  });
  const jobFile = 'Brombeerbericht';
  const form = new FormData();
  const zip = new JSZip();
  zip.file('[Content_Types].xml', '<Types/>');
  zip.file('ppt/presentation.xml', '<broken/>');
  form.append(
    'file',
    new Blob([(await zip.generateAsync({ type: 'uint8array' })) as never]),
    `${jobFile}.pptx`,
  );
  const job = await maria.json<{ id: string }>('/import/document', { method: 'POST', body: form });
  const uploadName = 'Heidelbeerfilm';
  const upload = await maria.json<{ id: string }>('/media/uploads', {
    method: 'POST',
    json: { name: `${uploadName}.mp4`, size: 1000 },
  });
  const pair = await maria.json<{ id: string }>(`/presentations/${made.id}/pair`, {
    method: 'POST',
    json: { notes: true },
  });
  const drop = await maria.json<{ id: string; secret: string }>('/dropoffs', {
    method: 'POST',
    json: { title: 'Guests', days: 7 },
  });
  const { sections } = deckOf('Sent');
  const { submission } = await dropOff(h, drop, { guestName: 'Kim', title: 'Sent by a guest', sections });
  const { presentation } = await maria.json<{ presentation: Presentation }>(
    `/dropoffs/submissions/${submission.id}/accept`,
    { method: 'POST', json: {} },
  );
  return {
    h,
    maria,
    submission: submission.id,
    things: {
      deck: saved.id,
      title,
      oldTitle,
      words,
      slide: section.slides[0]!.id,
      folder,
      folderName,
      media: media.id,
      mediaName,
      picture: media.original.hash,
      font: font.id,
      fontFamily,
      fontFile: file.hash,
      head: full.name,
      page: full.pages.pages[0]!.name,
      key: full.key,
      comment: comments[0]!.id,
      commentText,
      link: link.id,
      job: job.id,
      jobFile,
      upload: upload.id,
      uploadName,
      pair: pair.id,
      taken: presentation.id,
    },
  };
}
