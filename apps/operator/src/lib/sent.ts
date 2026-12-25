/**
 * What was sent and not answered for one item, oldest first. The hub may have stored the first that reached it, and refuses
 * the later ones for it, so none is dropped as long as the hub is away for some minutes. They share what did not change.
 */
const SENT_MAX = 500;
export const addSent = <T>(was: readonly T[] | undefined, sent: T): T[] => {
  const all = was?.includes(sent) ? [...was] : [...(was ?? []), sent];
  return all.length > SENT_MAX ? [all[0]!, ...all.slice(1 - SENT_MAX)] : all;
};
/** Of these, what is worth keeping over a reload: a deck may be some megabytes. */
export const sentToKeep = <T>(all: readonly T[] | undefined): T[] | undefined =>
  all?.length ? (all.length > 3 ? [all[0]!, ...all.slice(-2)] : [...all]) : undefined;
