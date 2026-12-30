/** Run `f` when the page is idle (within 1 s), or 200 ms on where there is no requestIdleCallback; returns a cancel. */
export function whenIdle(f: () => void): () => void {
  if (typeof requestIdleCallback === 'function') {
    const id = requestIdleCallback(f, { timeout: 1000 });
    return () => cancelIdleCallback(id);
  }
  const t = setTimeout(f, 200);
  return () => clearTimeout(t);
}
