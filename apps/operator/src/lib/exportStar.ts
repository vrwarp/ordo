/*
 * The one helper of `tslib` that the Stream Deck packages ask for. They are CommonJS, so a bundle takes the whole of
 * `tslib` with it (11.5 kB of which the booth computer runs these lines); vite.config.ts gives them this instead.
 */
type Module = Record<string, unknown>;

export function __exportStar(from: Module, to: Module): void {
  for (const name in from)
    if (name !== 'default' && !Object.hasOwn(to, name))
      Object.defineProperty(to, name, { enumerable: true, get: () => from[name] });
}
