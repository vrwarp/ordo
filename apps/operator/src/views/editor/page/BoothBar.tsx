import type { Look, Presentation, Slide, Theme, SlideObject } from '@ordo/domain';
import type { Dispatch, MouseEvent, ReactNode, SetStateAction } from 'react';
import { fmtShortcut } from '../../../components/ContextMenu.tsx';
import { deckColorCounts } from '../../../components/deckSwatches.ts';
import { backWords } from './back.ts';
import { type Route, routeHash } from '../../../lib/route.ts';
import { Icon } from '../../../components/Icons.tsx';
import { Menu } from '../../../components/Menu.tsx';
import { change, type EditorState, type EditorUiState, redo, save, undo } from '../editorStore.ts';
import { newShape, newText } from '../ops.ts';
import type { Closed } from '../deckAccess.ts';
import { TableInsertPicker } from '../TableInsertPicker.tsx';
import type { EditorTools } from '../editorTools.ts';
import { InsertIsland } from '../InsertIsland.tsx';
import type { InsertKindId } from '../insertKinds.ts';
import { insertBackground, insertColours } from '../shapeInsert.ts';
import { setDrawerOpen, setStageLens, setTab, setZoom, type PanelTab } from './editorUi.ts';

/** Booth's top bar with a mouse. */
export function BoothBar({
  activeLensLook,
  add,
  closed,
  deckLocked,
  drawerOpen,
  ed,
  finding,
  focusMode,
  insertAction,
  insertObjects,
  insertWhy,
  modeSwitch,
  back,
  onBackClick,
  openDrawerTab,
  p,
  panelTabs,
  readOnly,
  saveWord,
  scriptStudio,
  setBgPick,
  setFinding,
  setImagePick,
  setRevisions,
  setVideoPick,
  slide,
  theme,
  toggleFullScreen,
  tools,
  zoom,
}: {
  activeLensLook: Look | undefined;
  add: (o: SlideObject) => void;
  closed: Closed | undefined;
  deckLocked: boolean;
  drawerOpen: boolean;
  ed: EditorState;
  finding: boolean;
  focusMode: boolean;
  insertAction: (kind: InsertKindId, draw?: boolean) => void;
  insertObjects: (objs: SlideObject[], opts?: { edit?: boolean; draw?: boolean }) => void;
  insertWhy: string | undefined;
  modeSwitch: ReactNode;
  /** The library, or the page it was opened from. */
  back: Route;
  onBackClick: (e: MouseEvent<HTMLAnchorElement>) => void;
  openDrawerTab: (target: EditorUiState['tab']) => void;
  p: Presentation;
  panelTabs: readonly PanelTab[];
  readOnly: boolean;
  saveWord: string;
  scriptStudio: boolean;
  setBgPick: Dispatch<SetStateAction<boolean>>;
  setFinding: Dispatch<SetStateAction<boolean>>;
  setImagePick: Dispatch<SetStateAction<boolean>>;
  setRevisions: Dispatch<SetStateAction<boolean>>;
  setVideoPick: Dispatch<SetStateAction<boolean>>;
  slide: Slide | undefined;
  theme: Theme;
  toggleFullScreen: () => Promise<void>;
  tools: EditorTools;
  zoom: 'fit' | 0.5 | 0.75 | 1;
}) {
  return (
    <div className="toolbar ed-toolbar-calm">
      {/* Left: the way back, the title, Save with the version, the views, Undo and Redo. */}
      <a className="btn small ghost" href={routeHash(back)} onClick={onBackClick}>
        <Icon name="chevronLeft" size={13} /> {backWords(back).label}
      </a>
      <input
        aria-label="Presentation title"
        className="ed-inline-title"
        value={p.title}
        disabled={deckLocked}
        onChange={(e) => change((q) => ({ ...q, title: e.target.value }), 'pres:title')}
      />
      <div className="ed-save-rev-group">
        <button
          type="button"
          className={ed.dirty || ed.saving ? 'primary small' : 'ed-saved-pill small'}
          aria-label={saveWord}
          disabled={deckLocked || !ed.dirty || ed.saving}
          onClick={() => void save()}
          title={`Save presentation (${fmtShortcut('S')})`}
        >
          {saveWord}
        </button>
        <button
          type="button"
          className="small ghost ed-rev-btn"
          aria-label={`Version ${ed.base?.rev ?? p.rev}, version history`}
          title="Version history"
          disabled={!!closed}
          onClick={() => setRevisions(true)}
        >
          {`Version ${ed.base?.rev ?? p.rev}`}
        </button>
      </div>

      {modeSwitch}

      <button
        type="button"
        className="small ghost"
        disabled={readOnly || !ed.canUndo}
        onClick={() => undo()}
        title={`Undo (${fmtShortcut('Z')})`}
        aria-label="Undo"
      >
        <Icon name="undo" size={14} />
      </button>
      <button
        type="button"
        className="small ghost"
        disabled={readOnly || !ed.canRedo}
        onClick={() => redo()}
        title={`Redo (${fmtShortcut('Y')})`}
        aria-label="Redo"
      >
        <Icon name="redo" size={14} />
      </button>

      <span className="spacer" />

      {/* Centre: what can be put on the slide. */}
      {!scriptStudio && tools.insert && (
        <InsertIsland
          tools={tools}
          theme={theme}
          blocked={insertWhy}
          backgroundDisabled={readOnly || !slide}
          onAction={insertAction}
          colours={() =>
            (tools.shapes || tools.charts) && slide
              ? insertColours(deckColorCounts(p), insertBackground(p, slide))
              : undefined
          }
          onInsert={(objs, _kind, opts) => insertObjects(objs, opts)}
          onBackground={() => setBgPick(true)}
        />
      )}
      {!scriptStudio && !tools.insert && (
        <div className="ed-insert-island" role="group" aria-label="Insert onto slide">
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !slide}
            onClick={() => {
              setStageLens('canvas');
              add(newText(theme));
            }}
            title="Add text box"
          >
            + Text
          </button>
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !slide}
            onClick={() => {
              setStageLens('canvas');
              setImagePick(true);
            }}
          >
            + Image
          </button>
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !slide}
            onClick={() => {
              setStageLens('canvas');
              setVideoPick(true);
            }}
            title="Add a video that plays in the slide"
          >
            + Video
          </button>
          <Menu
            label="Shapes"
            disabled={readOnly || !slide}
            items={[
              {
                label: 'Rectangle',
                onSelect: () => {
                  setStageLens('canvas');
                  add(newShape('rect'));
                },
              },
              {
                label: 'Oval',
                onSelect: () => {
                  setStageLens('canvas');
                  add(newShape('ellipse'));
                },
              },
              {
                label: 'Line',
                onSelect: () => {
                  setStageLens('canvas');
                  add(newShape('line'));
                },
              },
            ]}
          />
          <TableInsertPicker
            theme={theme}
            disabled={readOnly || !slide}
            onInsert={(t) => {
              setStageLens('canvas');
              add(t);
            }}
          />
          <button
            type="button"
            className="small ghost"
            disabled={readOnly || !slide}
            onClick={() => setBgPick(true)}
            title="Choose slide background media"
          >
            Background
          </button>
        </div>
      )}

      <span className="spacer" />

      {/* Right: the canvas's zoom and panel tabs (folded into one Panels menu on a narrow window), then Find and
              Full screen, which every view has, at the same place. One unit: when the bar does not fit it wraps to a
              second row, kept at the right. */}
      <div className="ed-zone-right">
        {/* The same three tabs, in the panel's order, whether it is open or closed: the open panel's tab is
                pressed (pressing it again closes the panel) and nothing on the bar moves. */}
        {!scriptStudio && (
          <>
            <select
              aria-label="Canvas zoom"
              className="ed-zoom-select"
              value={String(zoom)}
              disabled={!!activeLensLook}
              onChange={(e) => {
                const v = e.target.value;
                setZoom(v === 'fit' ? 'fit' : (Number(v) as 0.5 | 0.75 | 1));
              }}
              title={activeLensLook ? 'Go back to editing to zoom the canvas' : 'Canvas zoom'}
            >
              <option value="fit">Fit</option>
              <option value="0.5">50%</option>
              <option value="0.75">75%</option>
              <option value="1">100%</option>
            </select>
            <div className="ed-drawer-triggers ed-panels-wide" role="group" aria-label="Panels">
              {panelTabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`small ${t.on ? 'on' : 'ghost'}`}
                  aria-pressed={t.on}
                  disabled={t.off}
                  onClick={() => openDrawerTab(t.id)}
                  title={t.on ? `Close the ${t.label} panel` : t.off ? t.offTitle : t.title}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {/* Below ~1,250 px the three tabs are one menu (styles.css), so the bar keeps one calm row on a
                    1024 px booth PC (e2e/editor-fit.spec.ts); the panel then shows the tabs itself. */}
            <div className="ed-drawer-triggers ed-panels-menu">
              <Menu
                label="Panels"
                align="right"
                items={[
                  ...panelTabs.map((t) => ({
                    label: t.label,
                    disabled: t.off,
                    onSelect: () => {
                      setTab(t.id);
                      setDrawerOpen(true);
                    },
                  })),
                  ...(drawerOpen ? [{ label: 'Close panel', onSelect: () => setDrawerOpen(false) }] : []),
                ]}
              />
            </div>
          </>
        )}
        <button
          type="button"
          className={`small ghost ${finding ? 'on' : ''}`}
          onClick={() => setFinding((v) => !v)}
          title={`Find and replace (${fmtShortcut('F')})`}
        >
          Find…
        </button>
        <button
          type="button"
          className={`small ghost ${focusMode ? 'on' : ''}`}
          onClick={() => void toggleFullScreen()}
          title={focusMode ? 'Exit full screen' : 'Full screen'}
          aria-label={focusMode ? 'Exit full screen' : 'Full screen'}
        >
          <Icon name={focusMode ? 'minimize' : 'maximize'} size={14} />
        </button>
      </div>
    </div>
  );
}
