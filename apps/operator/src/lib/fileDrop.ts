import { useEffect, useRef, useState } from 'react';

export type DroppedFiles = { decks: File[]; documents: File[]; pictures: File[]; other: File[] };

/** What dropped files are to Decks: its own deck files, PowerPoint and PDF files, pictures, and the rest. */
export function sortFiles(files: readonly File[]): DroppedFiles {
  const out: DroppedFiles = { decks: [], documents: [], pictures: [], other: [] };
  for (const f of files)
    (/\.ordo$/i.test(f.name)
      ? out.decks
      : /\.(pptx|ppsx|potx|pptm|pdf)$/i.test(f.name)
        ? out.documents
        : f.type.startsWith('image/')
          ? out.pictures
          : out.other
    ).push(f);
  return out;
}

export const DECK_FILES = '.pptx,.ppsx,.potx,.pptm,.pdf,.ordo';

const carriesFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/**
 * Files dropped anywhere on the page, save where something on it takes them itself; true while some are over it. A
 * page that does not take them now (`onFiles` undefined) still keeps the browser from opening the file in its place.
 */
export function useFileDrop(
  onFiles: ((files: File[], e: DragEvent) => void) | undefined,
  /** False leaves files dropped on the page to the browser. */
  on = true,
): boolean {
  const [over, setOver] = useState(false);
  const now = useRef(onFiles);
  now.current = onFiles;
  useEffect(() => {
    if (!on) return;
    let leaving: ReturnType<typeof setTimeout> | undefined;
    const onOver = (e: DragEvent) => {
      if (!carriesFiles(e)) return;
      clearTimeout(leaving);
      const mine = !e.defaultPrevented;
      e.preventDefault();
      if (mine && e.dataTransfer) e.dataTransfer.dropEffect = now.current ? 'copy' : 'none';
      setOver(mine && !!now.current);
      // No `dragleave` tells a page from its parts; a drag over it says so many times a second.
      leaving = setTimeout(() => setOver(false), 400);
    };
    const onDrop = (e: DragEvent) => {
      clearTimeout(leaving);
      setOver(false);
      if (!carriesFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      const files = [...(e.dataTransfer?.files ?? [])];
      if (files.length) now.current?.(files, e);
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('drop', onDrop);
    return () => {
      clearTimeout(leaving);
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [on]);
  return over;
}
