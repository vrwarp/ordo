import { confirmDialog } from '../../../components/Confirm.tsx';
import { reloadLatest, useEditor } from '../editorStore.ts';

/** Take the version someone else saved; unsaved edits are lost with it, so that asks first. */
async function reloadTheirs(): Promise<void> {
  if (
    useEditor.getState().dirty &&
    !(await confirmDialog(
      'Discard your unsaved changes?',
      'The version someone else saved takes their place.',
      'Reload theirs',
      true,
    ))
  )
    return;
  await reloadLatest();
}

/** The lines above the editor's work area: the live lock, and a version someone else saved meanwhile. */
export const BANNER_MARGIN = '8px 12px 0';
export function EditorBanners(props: {
  /** The service that runs shows a version of this deck. */
  live: boolean;
  /** What this person's own access says over the deck, in place of the service's words (design/34 §4.2). */
  own?: React.ReactNode;
  /** Where the words of the running service are fixed. */
  toLive: boolean;
  /** The version someone else saved, or undefined. */
  theirs: number | undefined;
  dirty: boolean;
  onKeepEditing: () => void;
}) {
  const style = { margin: BANNER_MARGIN };
  return (
    <>
      {props.own}
      {props.live && !props.own && (
        <div className="banner" style={style} role="status" data-live-banner>
          The service that is live keeps an earlier version of this. What you change here is for next time.
          {props.toLive && (
            <>
              {' '}
              <a href="#/live">Fix words on Live</a>
            </>
          )}
        </div>
      )}
      {props.theirs !== undefined && (
        <div className="banner blue row" style={style}>
          <span className="grow">
            Someone else saved this presentation (version {props.theirs}) since you opened it. Saving combines
            your changes with theirs.
          </span>
          <button type="button" className="small" onClick={() => void reloadTheirs()}>
            {props.dirty ? 'Reload theirs (discard mine)' : 'Reload theirs'}
          </button>
          <button type="button" className="small" onClick={props.onKeepEditing}>
            Keep editing
          </button>
        </div>
      )}
    </>
  );
}
