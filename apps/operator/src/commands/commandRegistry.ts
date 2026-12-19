/**
 * Commands a page adds to the Command Palette (⌘K / Ctrl+K) while it is mounted (design-editor-tools §2.4): the
 * editor registers its Insert entries on mount and removes them on unmount; the palette lists them beside its
 * own. A command's `disabled()` is read when it runs, not when it was listed, so the live lock engaging while
 * the palette is open still refuses it (ADR 0007). No React, no editor code: the palette chunk and the editor
 * chunk share this one small module.
 */

export interface RegisteredCommand {
  readonly id: string;
  readonly group: 'Insert';
  readonly title: string;
  readonly subtitle?: string;
  readonly keywords?: string;
  /** `query`: what the palette had typed when the command was chosen (absent elsewhere). */
  run(query?: string): void;
  /** Why it cannot run now (shown as its subtitle), or false. Read at call time. */
  disabled(): string | false;
}

/** At most this many registered commands are kept (a page registers a handful). */
export const MAX_REGISTERED = 64;

let entries: RegisteredCommand[] = [];
const listeners = new Set<() => void>();

const emit = () => {
  for (const l of [...listeners]) l();
};

export const commandRegistry = {
  /** Add `cmds` (an id already listed is replaced); returns their removal. */
  register(cmds: readonly RegisteredCommand[]): () => void {
    const ids = new Set(cmds.map((c) => c.id));
    entries = [...entries.filter((c) => !ids.has(c.id)), ...cmds].slice(0, MAX_REGISTERED);
    const added = new Set(entries.filter((c) => cmds.includes(c)));
    emit();
    return () => {
      const before = entries.length;
      entries = entries.filter((c) => !added.has(c));
      if (entries.length !== before) emit();
    };
  },
  /** What is registered now (a stable array until the next change). */
  list(): readonly RegisteredCommand[] {
    return entries;
  },
  /** Run `id` if it is registered and not disabled now; whether it ran. */
  run(id: string, query?: string): boolean {
    const c = entries.find((x) => x.id === id);
    if (!c || c.disabled()) return false;
    c.run(query);
    return true;
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
};
