import { type ComponentType, createElement, type ReactNode, useEffect, useState } from 'react';

/*
 * A component whose module loads the first time it renders (deepen 2, BND): the editor-tools galleries, sections and
 * bar actions that only a selection or an insert needs (editorParts.tsx), kept out of the editor's chunk so the
 * editor opens on less code. Until its module has loaded a part renders nothing, then the component with the same
 * props; once loaded it renders at once, in the same render (so a server render after `preload()` shows it). No
 * Suspense: nothing above it waits, and a failed load (the network gone) renders nothing and is tried again by the
 * next mount or `preload()`, never an error that would take the editor down.
 */

export interface LazyPart<P> {
  (props: P): ReactNode;
  /** Loads the module (once; again after a failure). */
  preload(): Promise<void>;
  /** Whether the module has loaded. */
  loaded(): boolean;
}

export function lazyPart<P extends object>(load: () => Promise<ComponentType<P>>): LazyPart<P> {
  let comp: ComponentType<P> | undefined;
  let pending: Promise<void> | undefined;
  const preload = (): Promise<void> => {
    pending ??= load().then(
      (c) => {
        comp = c;
      },
      (e: unknown) => {
        pending = undefined;
        throw e;
      },
    );
    return pending;
  };
  // biome-ignore lint/correctness/noComponentHookFactories: called once per part at module level (as React.lazy is), never during a render, so each part is one stable component
  function Part(props: P): ReactNode {
    const [, loaded] = useState(0);
    useEffect(() => {
      if (comp) return;
      let live = true;
      preload().then(
        () => live && loaded((n) => n + 1),
        (e: unknown) => console.error('editor: a part of the editor did not load', e),
      );
      return () => {
        live = false;
      };
    }, []);
    return comp ? createElement(comp, props) : null;
  }
  return Object.assign(Part, { preload, loaded: () => comp !== undefined });
}
