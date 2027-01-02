import type { CountdownSpec, Presentation, Slide, SlideObject } from '@ordo/domain';
import { ErrorBoundary, PaneError } from '../../../components/ErrorBoundary.tsx';
import { useAppMode } from '../../../components/appMode.ts';
import { Icon } from '../../../components/Icons.tsx';
import { MotionPanel } from '../MotionPanel.tsx';
import { type EditorState, undo } from '../editorStore.ts';
import { ObjectPanel } from '../ObjectPanel.tsx';
import { CountdownPanel } from '../CountdownPanel.tsx';
import { PresentationPanel } from '../PresentationPanel.tsx';
import { SlidePanel } from '../SlidePanel.tsx';
import { setDrawerOpen, setTab, type PanelTab } from './editorUi.ts';

/** What opens them in Decks is called so. */
const DECKS_TITLE: Partial<Record<PanelTab['id'], string>> = {
  object: 'Format options',
  slide: 'Slide options',
};

/** The panel beside the canvas: the object, the slide, its motion or the presentation. */
export function SidePanel({
  chosenCountdown,
  coarse,
  countdown,
  ed,
  obj,
  openCountdown,
  p,
  panelTabs,
  readOnly,
  slide,
  tab,
}: {
  chosenCountdown: string | undefined;
  coarse: boolean;
  countdown: CountdownSpec | undefined;
  ed: EditorState;
  obj: SlideObject | undefined;
  openCountdown: () => void;
  p: Presentation;
  panelTabs: readonly PanelTab[];
  readOnly: boolean;
  slide: Slide | undefined;
  tab: 'object' | 'slide' | 'motion' | 'presentation';
}) {
  const { decks } = useAppMode();
  return (
    <aside className={coarse ? 'props' : 'props ed-slideover-drawer'} aria-label="Side panel">
      <div className="row ed-drawer-hdr">
        {/* With the top bar's tabs showing (a wide window) it names its panel; else its own tabs. */}
        {!coarse && (
          <strong className="ed-drawer-title grow">
            {(decks && DECKS_TITLE[tab]) || panelTabs.find((t) => t.id === tab)?.label}
          </strong>
        )}
        <div className="ed-seg-bar ed-drawer-tabs" style={{ flex: 1 }}>
          {panelTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`small ${t.on ? 'on' : ''}`}
              aria-pressed={t.on}
              disabled={t.off}
              title={t.off ? t.offTitle : t.title}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        {!coarse && (
          <button
            type="button"
            className="small ghost icon-btn"
            aria-label="Close panel"
            title="Close panel"
            onClick={() => setDrawerOpen(false)}
          >
            <Icon name="close" size={13} />
          </button>
        )}
      </div>
      <ErrorBoundary
        key={`${tab}:${ed.objectId ?? ''}`}
        name={`editor ${tab} panel`}
        resetKey={slide}
        fallback={(retry) => <PaneError what="This panel" retry={retry} undo={() => undo()} />}
      >
        {tab === 'object' && obj && <ObjectPanel o={obj} readOnly={readOnly} />}
        {tab === 'object' && !obj && slide && countdown && chosenCountdown && (
          <CountdownPanel slide={slide} spec={countdown} readOnly={readOnly} />
        )}
        {tab === 'object' && !obj && !chosenCountdown && (
          <span className="muted">Select an object on the slide.</span>
        )}
        {tab === 'slide' && slide && (
          <SlidePanel
            slide={slide}
            p={p}
            readOnly={readOnly}
            notes={coarse}
            onOpenCountdown={openCountdown}
          />
        )}
        {tab === 'motion' && slide && <MotionPanel key={slide.id} slide={slide} p={p} readOnly={readOnly} />}
        {tab === 'presentation' && <PresentationPanel p={p} readOnly={readOnly} title={coarse} />}
      </ErrorBoundary>
    </aside>
  );
}
