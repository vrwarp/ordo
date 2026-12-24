/**
 * 0.18 ES2 (review editor-1): an object made in ordo carries an origin only to store its group (Group gives an
 * object without one `{ src: 'ordo', group }`, `ORDO_SRC`). It is still the volunteer's own: a re-import keeps it on
 * top, it is not in a slide's import digest and the translation select never lists it. `importedObject` is the one
 * test of "came from the import" for those readers (never 0.15.0 data: no released build wrote `src: 'ordo'`).
 */
export const ORDO_SRC = 'ordo';

/** Whether an object came from an import: it has an origin that is not only an ordo group's. */
export function importedObject(o: { origin?: { src?: unknown } | undefined }): boolean {
  return !!o.origin && o.origin.src !== ORDO_SRC;
}
