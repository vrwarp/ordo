import { useAppMode } from '../../components/appMode.ts';
import { importedObject } from '@ordo/domain/objectOrigin.ts';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { FieldTagContext } from '../../components/fieldTag.ts';
import { Icon } from '../../components/Icons.tsx';
import {
  GROUP_LABEL,
  GROUP_ORDER,
  type GroupedSections,
  groupSummary,
  type ObjectSection,
  type ObjectSectionContext,
  type SectionGroup,
} from './objectSections.ts';
import { isLineObject } from './ops/shapes.ts';
import { foldDefault, setFoldOpen, useFoldState, usePanelFolds } from './panelFolds.ts';

/*
 * ed1 EO-2a (`OPTIONS_PANEL_ON`): the options panel's frame. A heading line and notes, the quick row (Rotation |
 * Opacity), then four foldable groups Content / Look / Arrange / Advanced, each a button header (`aria-expanded`,
 * 44 px under a finger: `.fold-head` in styles.css) with a one-line summary of the non-default values inside; a
 * group with nothing applicable is not rendered. Each section keeps its `data-ed-section` anchor (track I).
 */

function Section({ s, ctx }: { s: ObjectSection; ctx: ObjectSectionContext }) {
  return (
    <div className="ed-section-anchor" data-ed-section={s.id} data-field={s.home}>
      <s.Component {...ctx} />
    </div>
  );
}

export function FoldGroup(props: {
  id: string;
  group: SectionGroup;
  summary: readonly string[];
  /** The object came from an imported file (`importedObject`): Look opens itself for its effects (EO-2b). */
  imported?: boolean;
  /** Look is what this object is mostly changed by (a line): it opens with the panel. */
  main?: boolean;
  /** Shown in the header row beside the title (EO-4's Reset to theme). */
  action?: ReactNode;
  children: ReactNode;
}) {
  const { id, group, summary } = props;
  const imported = props.imported ?? false;
  const main = props.main ?? false;
  // In Decks it holds just that, and Arrange is the menu in the title row.
  const { decks } = useAppMode();
  const open = useFoldState(id, group, summary, imported, main);
  // The first-shown state is remembered for the session (a summary emptied later keeps the group as it opened).
  useEffect(() => {
    if (usePanelFolds.getState().folds[id]?.[group] === undefined)
      setFoldOpen(id, group, foldDefault(group, summary, imported, main));
  }, [id, group, summary, imported, main]);
  return (
    <section className="fold-group" data-fold-group={group}>
      <button
        type="button"
        className="fold-head"
        data-action="fold"
        aria-expanded={open}
        onClick={() => setFoldOpen(id, group, !open)}
      >
        <span className="fold-caret">
          <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} />
        </span>
        <span className="fold-title">
          {decks && group === 'arrange' ? 'Position and size' : GROUP_LABEL[group]}
        </span>
        {summary.length > 0 && <span className="fold-summary">{summary.join(', ')}</span>}
      </button>
      {props.action && <div className="fold-action">{props.action}</div>}
      {open && <div className="fold-body col">{props.children}</div>}
    </section>
  );
}

/** The panel with the switch on: frame, quick row and the groups. */
export function GroupedPanel(props: {
  ctx: ObjectSectionContext;
  groups: GroupedSections;
  /** A group's header action (EO-4), if any. */
  actionFor?: (g: SectionGroup) => ReactNode;
}) {
  const { ctx, groups } = props;
  const summaries = Object.fromEntries(
    GROUP_ORDER.map((g) => [g, groupSummary(groups[g], ctx.o)] as const),
  ) as Record<SectionGroup, string[]>;
  const imported = importedObject(ctx.o);
  const line = ctx.o.type === 'shape' && isLineObject(ctx.o);
  return (
    <FieldTagContext.Provider value={true}>
      <div className="col options-panel" style={{ gap: 8 }} data-options-panel>
        {groups.frame.map((s) => (
          <Section key={s.id} s={s} ctx={ctx} />
        ))}
        {groups.quick.length > 0 && (
          <div className="quick-row col" data-quick-row>
            {groups.quick.map((s) => (
              <Section key={s.id} s={s} ctx={ctx} />
            ))}
          </div>
        )}
        {GROUP_ORDER.filter((g) => groups[g].some((s) => s.filled?.(ctx) ?? true)).map((g) => (
          <FoldGroup
            key={g}
            id={ctx.o.id}
            group={g}
            summary={summaries[g]}
            imported={imported}
            main={line}
            action={props.actionFor?.(g)}
          >
            {groups[g].map((s) => (
              <Section key={s.id} s={s} ctx={ctx} />
            ))}
          </FoldGroup>
        ))}
      </div>
    </FieldTagContext.Provider>
  );
}
