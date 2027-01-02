import { createElement, type FunctionComponent, type ReactNode } from 'react';
import { DialogHost } from '../components/DialogHost.tsx';
import { PageHost, retryPage } from '../components/PageHost.tsx';
import { type Chunk, chunk, hubAnswers, useChunk } from '../pages.ts';
import { type ShowState, useShow } from '../services/show.ts';
import { ask } from './dialogs.ts';
import { useImporting } from './importing.ts';

/**
 * Decks' pages and windows that are loaded when they are first opened, each from the page registry's `chunk`
 * (src/pages.ts) and not React.lazy, which keeps a failed download for as long as the page is open: then no deck opened
 * and Try again changed nothing. Each is a component of its own name, as if it were imported.
 */

/** The shows that go on after this page is loaded again (services/show.ts `resumeShow`, castShow.ts `resumeTv`, pairShow.ts `resumePair`). */
const GOES_ON: readonly ShowState['where'][] = ['other', 'window', 'tv', 'pair'];

/**
 * Whether Decks may reload to load `page` again: not while a show is on, which a reload ends where the slides lie over
 * this page. Two exceptions. A practice goes on afterwards, paused. And the presenter view itself: without it a show can
 * be neither driven nor ended, so it comes back by a reload where the show goes on after one.
 */
export function reloadSafe(
  page: string,
  show: Pick<ShowState, 'deckId' | 'where'> = useShow.getState(),
): boolean {
  if (!show.deckId || show.where === 'practice') return true;
  return page === 'present' && GOES_ON.includes(show.where);
}

/** Try again. What is not saved yet is kept or asked about by the page's own `beforeunload` (App.tsx), as at any reload. */
export const retryIn = (page: string) => (c: Chunk<unknown>) =>
  retryPage(c, { reachable: hubAnswers, reload: () => location.reload(), safe: () => reloadSafe(page) });

const opening = (text: string) => (
  <div className="center">
    <span className="muted">{text}</span>
  </div>
);

/** `alone`: a page without the rest of Decks, for somebody who may have no decks to go back to. */
export function page<M, P extends object>(
  name: string,
  load: () => Promise<M>,
  pick: (m: M) => (props: P) => ReactNode,
  { text = 'Opening…', alone = false }: { text?: string; alone?: boolean } = {},
) {
  const c = chunk(name, () => load().then(pick));
  const retry = retryIn(name);
  return (props: P) => (
    <PageHost
      chunk={c}
      props={props}
      name={name}
      loading={opening(text)}
      retry={retry}
      part={alone ? 'alone' : undefined}
    />
  );
}

/** A window: nothing shows while it loads, and one that could not be loaded says so. `close`: for one without `onClose`. */
export function dialog<M, P extends { onClose?: () => void }>(
  name: string,
  title: string,
  load: () => Promise<M>,
  pick: (m: M) => (props: P) => ReactNode,
  close?: () => void,
  note?: string,
) {
  const c = chunk(name, () => load().then(pick));
  const retry = retryIn(name);
  return (props: P) => (
    <DialogHost
      chunk={c}
      props={props}
      name={name}
      title={title}
      loading={null}
      retry={retry}
      onClose={close}
      note={note}
    />
  );
}

export const EditorView = page(
  'edit',
  () => import('../views/editor/EditorView.tsx'),
  (m) => m.EditorView,
);
export const PhoneEditor = page(
  'edit',
  () => import('./phone/PhoneEditor.tsx'),
  (m) => m.default,
);
export const ImportPage = page(
  'import',
  () => import('./ImportPage.tsx'),
  (m) => m.ImportPage,
);
export const TemplatesPage = page(
  'templates',
  () => import('./TemplatesPage.tsx'),
  (m) => m.TemplatesPage,
);
export const CopyrightPage = page(
  'copyright',
  () => import('./CopyrightPage.tsx'),
  (m) => m.CopyrightPage,
);
export const PeopleHome = page(
  'people',
  () => import('../views/people/PeopleHome.tsx'),
  (m) => m.PeopleHome,
);
export const PrintPage = page(
  'print',
  () => import('./PrintPage.tsx'),
  (m) => m.PrintPage,
);
export const PresenterView = page(
  'present',
  () => import('./PresenterView.tsx'),
  (m) => m.PresenterView,
);
export const PracticePage = page(
  'practice',
  () => import('./PracticePage.tsx'),
  (m) => m.PracticePage,
);

export const Dialogs = dialog(
  'dialogs',
  'Decks',
  () => import('./Dialogs.tsx'),
  (m) => m.Dialogs,
  () => ask(undefined),
);
export const DropoffInbox = dialog(
  'dropoff-inbox',
  'Drop-off',
  () => import('./guest/DropoffInbox.tsx'),
  (m) => m.DropoffInbox,
);
export const PairDialog = dialog(
  'pair-dialog',
  'Present on another computer',
  () => import('./guest/PairDialog.tsx'),
  (m) => m.PairDialog,
);
export const PhoneImport = dialog(
  'phone-import',
  'Import a deck',
  () => import('./phone/PhoneImport.tsx'),
  (m) => m.PhoneImport,
);
/** The files that wait for it are in this page only. */
export const ImportHost = dialog(
  'imports',
  'Import',
  () => import('./ImportHost.tsx'),
  (m) => m.ImportHost,
  () => useImporting.setState({ on: false, waiting: [] }),
  'If the page reloads, choose your files again.',
);

const CLAIM = chunk('./guest/ClaimDialog.tsx', () =>
  import('./guest/ClaimDialog.tsx').then((m) => m.ClaimDialog),
);
/** Offers a guest's decks to who signs in. Nobody asked for it, so one that could not be loaded waits for the next visit. */
export function ClaimDialog() {
  const s = useChunk(CLAIM);
  return s.value ? createElement(s.value as FunctionComponent) : null;
}

/** The pages of a link (main.tsx), without a sign-in and without the rest of Decks. */
export const DropoffPage = page(
  'dropoff',
  () => import('./guest/DropoffPage.tsx'),
  (m) => m.DropoffPage,
  { text: 'Opening drop-off…', alone: true },
);
export const PairPresentPage = page(
  'pair',
  () => import('./guest/PairPresentPage.tsx'),
  (m) => m.PairPresentPage,
  { alone: true },
);
