import { fmtShortcut } from '../../components/ContextMenu.tsx';
import { groupSelection } from './actions.ts';
import { groupCommandFor, ungroupSelection } from './actions/groups.ts';
import { useEditor } from './editorStore.ts';
import { useEditorTools } from './editorTools.ts';
import { registerSelectionAction } from './objectSections.ts';
import { getSlide } from './ops.ts';

/*
 * Integration of ed1 EO-5 and ed2 ES2: the multi-selection panel's (`MULTI_PANEL_ON`) Group action, through the
 * panel's action seam (objectSections.ts `registerSelectionAction`). It offers what the floating bar offers for the
 * same selection (`groupCommandFor`): Group for two units or more, Ungroup for exactly one whole group; nothing
 * without `GROUP_CMD_ON` or while read-only. Registered when the editor (EditorView.tsx) is imported.
 */

export function GroupSelectionAction({ ids, readOnly }: { ids: readonly string[]; readOnly: boolean }) {
  const groupCmd = useEditorTools().groupCmd;
  const draft = useEditor((s) => s.draft);
  const slideId = useEditor((s) => s.slideId);
  const slide = draft ? getSlide(draft, slideId) : undefined;
  if (!groupCmd || readOnly || !slide) return null;
  const cmd = groupCommandFor(slide.objects, ids);
  if (cmd === 'group')
    return (
      <button
        type="button"
        className="small"
        data-sel-action="group"
        onClick={() => groupSelection()}
        title={`Group selected objects (${fmtShortcut('G')})`}
      >
        Group
      </button>
    );
  if (cmd === 'ungroup')
    return (
      <button
        type="button"
        className="small"
        data-sel-action="ungroup"
        onClick={() => ungroupSelection()}
        title={`Ungroup selected objects (${fmtShortcut('G', { shift: true })})`}
      >
        Ungroup
      </button>
    );
  return null;
}

/** The registration (its removal, for tests). */
export const unregisterGroupSelectionAction = registerSelectionAction({
  id: 'group',
  order: 10,
  Component: GroupSelectionAction,
});
