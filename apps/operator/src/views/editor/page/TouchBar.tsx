import type { Presentation, Slide, Theme, SlideObject } from '@ordo/domain';
import {
  type Dispatch,
  type MouseEvent,
  type ReactNode,
  type RefObject,
  type SetStateAction,
  useRef,
} from 'react';
import { fmtShortcut } from '../../../components/ContextMenu.tsx';
import { backWords } from './back.ts';
import { type Route, routeHash } from '../../../lib/route.ts';
import { barWord, HubSaidAround } from '../../../components/HubSaid.tsx';
import { useHubSaid } from '../../../state/hubSaid.ts';
import { Icon } from '../../../components/Icons.tsx';
import { Menu } from '../../../components/Menu.tsx';
import type { AppMode } from '../../../components/appMode.ts';
import { PeopleHere } from '../DeckTools.tsx';
import { copySelection, cutSelection, groupSelection } from '../actions.ts';
import { ungroupSelection } from '../actions/groups.ts';
import { change, type EditorState, redo, save, undo } from '../editorStore.ts';
import { newShape, newText, type ZOrder } from '../ops.ts';
import { CommentsButton } from '../CommentsPanel.tsx';
import type { Closed } from '../deckAccess.ts';
import type { EditorTools } from '../editorTools.ts';
import { InsertReason } from '../InsertIsland.tsx';
import type { InsertKindId } from '../insertKinds.ts';
import { OPEN_CANVAS } from './editorUi.ts';
import { useSideScroll } from './sideScroll.ts';

/** The editor's top bar under a finger: one row, with menus. Booth's scrolls sideways where it does not fit. */
export function TouchBar({
  add,
  addBtn,
  app,
  canGroup,
  closed,
  comments,
  deckLocked,
  duplicate,
  ed,
  grouped,
  insertPanel,
  insertWhy,
  modeSwitch,
  obj,
  back,
  onBackClick,
  p,
  pasteFromUi,
  readOnly,
  remove,
  saveWord,
  saidOff,
  viewing,
  scriptStudio,
  setComments,
  setFinding,
  setImagePick,
  setInsertPanel,
  setRevisions,
  setVideoPick,
  slide,
  theme,
  tools,
  z,
}: {
  add: (o: SlideObject) => void;
  addBtn: RefObject<HTMLButtonElement | null>;
  app: AppMode;
  canGroup: boolean;
  closed: Closed | undefined;
  comments: boolean;
  deckLocked: boolean;
  duplicate: () => void;
  ed: EditorState;
  grouped: boolean;
  insertPanel: { initial?: InsertKindId } | undefined;
  insertWhy: string | undefined;
  modeSwitch: ReactNode;
  obj: SlideObject | undefined;
  /** The library, or the page it was opened from. */
  back: Route;
  onBackClick: (e: MouseEvent<HTMLAnchorElement>) => void;
  p: Presentation;
  pasteFromUi: (plainOnly?: boolean) => Promise<void>;
  readOnly: boolean;
  remove: () => void;
  saveWord: string;
  /** What it says is not about the connection (`HubSaidAround`). */
  saidOff: boolean;
  /** The deck is open to look at only. */
  viewing: boolean;
  scriptStudio: boolean;
  setComments: Dispatch<SetStateAction<boolean>>;
  setFinding: Dispatch<SetStateAction<boolean>>;
  setImagePick: Dispatch<SetStateAction<boolean>>;
  setInsertPanel: Dispatch<SetStateAction<{ initial?: InsertKindId } | undefined>>;
  setRevisions: Dispatch<SetStateAction<boolean>>;
  setVideoPick: Dispatch<SetStateAction<boolean>>;
  slide: Slide | undefined;
  theme: Theme;
  tools: EditorTools;
  z: (to: ZOrder) => void;
}) {
  const bar = useRef<HTMLDivElement>(null);
  useSideScroll(bar);
  const now = useHubSaid();
  const said = saidOff ? undefined : now;
  // As wide as ever, so nothing in the row moves.
  const pill = viewing
    ? 'View only'
    : !said
      ? saveWord
      : said === 'offline'
        ? ed.dirty
          ? 'Not saved'
          : 'Saved'
        : saveWord.replace(/ · .*/, '');
  const saveButton = (
    <button
      type="button"
      className={!app.decks && (ed.dirty || ed.saving) ? 'primary' : 'ed-saved-pill'}
      aria-label={pill}
      disabled={deckLocked || !ed.dirty || ed.saving}
      onClick={() => void save()}
      title={fmtShortcut('S')}
    >
      {pill}
    </button>
  );
  return (
    <div className="toolbar ed-toolbar-touch" ref={app.decks ? undefined : bar}>
      <a className="btn small ghost" href={routeHash(back)} onClick={onBackClick}>
        <Icon name="chevronLeft" size={13} /> {app.decks ? 'Decks' : backWords(back).label}
      </a>
      {app.decks ? (
        <input
          aria-label="Deck title"
          className="ed-title"
          value={p.title}
          disabled={deckLocked}
          onChange={(e) => change((q) => ({ ...q, title: e.target.value }), 'pres:title')}
        />
      ) : (
        <b className="ellipsis ed-title">{p.title}</b>
      )}
      {app.decks && <PeopleHere />}
      {(!app.decks || scriptStudio) && modeSwitch}
      {app.decks ? (
        <span className="ed-touch-said">
          {saveButton}
          {/* The row is full on an upright tablet: what is said of the connection hangs under it. */}
          <HubSaidAround
            word={said ? barWord(said, ed.dirty ? 'some' : 'none') : ''}
            off={saidOff}
            view={viewing}
          >
            {said && <span className="hub-word">{barWord(said, 'none')}</span>}
          </HubSaidAround>
        </span>
      ) : (
        saveButton
      )}
      <button
        type="button"
        aria-label="Undo"
        disabled={readOnly || !ed.canUndo}
        onClick={() => undo()}
        title={`Undo (${fmtShortcut('Z')})`}
      >
        <Icon name="undo" size={16} />
      </button>
      <button
        type="button"
        aria-label="Redo"
        disabled={readOnly || !ed.canRedo}
        onClick={() => redo()}
        title={`Redo (${fmtShortcut('Y')})`}
      >
        <Icon name="redo" size={16} />
      </button>
      {tools.insert ? (
        <>
          <button
            ref={addBtn}
            type="button"
            aria-haspopup="dialog"
            aria-expanded={!!insertPanel}
            className={insertPanel ? 'on' : ''}
            disabled={!!insertWhy}
            title={insertWhy}
            onClick={() => setInsertPanel((v) => (v ? undefined : {}))}
          >
            Add
            <Icon name="chevronDown" size={12} />
          </button>
          <InsertReason why={insertWhy} />
        </>
      ) : (
        <Menu
          label="Add"
          disabled={!!insertWhy}
          title={insertWhy}
          items={[
            { label: 'Text', onSelect: () => add(newText(theme, undefined, app.decks)) },
            { label: 'Image…', name: 'Image', onSelect: () => setImagePick(true) },
            { label: 'Video…', name: 'Video', onSelect: () => setVideoPick(true) },
            { label: 'Rectangle', onSelect: () => add(newShape('rect')) },
            { label: 'Oval', onSelect: () => add(newShape('ellipse')) },
            { label: 'Line', onSelect: () => add(newShape('line')) },
          ]}
        />
      )}
      <Menu
        label="Edit"
        disabled={readOnly || !slide || scriptStudio}
        title={scriptStudio ? OPEN_CANVAS : undefined}
        items={[
          ...(obj
            ? [
                { label: 'Cut', onSelect: () => void cutSelection() },
                { label: 'Copy', onSelect: () => void copySelection() },
              ]
            : []),
          { label: 'Paste', onSelect: () => void pasteFromUi(false) },
          ...(obj
            ? [
                { label: 'Bring to front', onSelect: () => z('front') },
                { label: 'Bring forward', onSelect: () => z('forward') },
                { label: 'Send backward', onSelect: () => z('backward') },
                { label: 'Send to back', onSelect: () => z('back') },
                { label: 'Duplicate', onSelect: duplicate },
                { label: 'Delete', danger: true, onSelect: remove },
                ...(tools.groupCmd && canGroup ? [{ label: 'Group', onSelect: groupSelection }] : []),
                ...(grouped ? [{ label: 'Ungroup', onSelect: ungroupSelection }] : []),
              ]
            : []),
        ]}
      />
      <span className="spacer" />
      {app.decks ? (
        <>
          <CommentsButton deckId={p.id} open={comments} onClick={() => setComments((v) => !v)} />
          <Menu
            label="More"
            align="right"
            items={(() => {
              const pres = app.presentItems?.(p.id, slide?.id) ?? [];
              if (pres[0]) pres[0] = { ...pres[0], heading: 'Present' };
              const deck = [
                ...(app.keep?.(p.id) ?? []),
                { label: 'Share a link…', onSelect: () => app.share?.(p.id) },
                ...(app.downloads?.(p.id) ?? []),
                { label: 'Find and replace…', onSelect: () => setFinding((v) => !v) },
                ...(closed ? [] : [{ label: 'Version history', onSelect: () => setRevisions(true) }]),
              ];
              if (deck[0]) deck[0] = { ...deck[0], heading: 'Deck' };
              return [...pres, ...deck];
            })()}
          />
        </>
      ) : (
        <>
          <button
            type="button"
            onClick={() => setFinding((v) => !v)}
            title={`Find and replace (${fmtShortcut('F')})`}
          >
            Find…
          </button>
          <button
            type="button"
            aria-label={`Version ${ed.base?.rev ?? p.rev}, version history`}
            title="Version history"
            disabled={!!closed}
            onClick={() => setRevisions(true)}
          >
            Version {ed.base?.rev ?? p.rev}
          </button>
        </>
      )}
      {app.present && (
        <button type="button" className="primary" onClick={() => app.present?.(p.id, slide?.id)}>
          Present
        </button>
      )}
    </div>
  );
}
