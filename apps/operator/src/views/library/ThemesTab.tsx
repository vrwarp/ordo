import { api } from '@ordo/client';
import { DEFAULT_THEME, newId, type Theme } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Disclosure } from '../../components/Disclosure.tsx';
import { BoxEditor, SegmentedControl } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { SplitPane } from '../../components/SplitPane.tsx';
import { TextStyleEditor } from '../../components/TextStyleEditor.tsx';
import { useResetScroll } from '../../hooks.ts';
import { defaultTheme } from '../../lib/defaultTheme.ts';
import { removeLocal, upsertLocal, useLibrary } from '../../state/library.ts';
import { saveSettingsFields } from '../../state/settingsDrafts.ts';
import {
  closeThemeEditor,
  discardThemeDraft,
  openThemeEditor,
  replaceThemeBase,
  saveThemeDraft,
  updateThemeDraft,
  useThemeDrafts,
} from '../../state/themeDrafts.ts';
import { offerTheme } from '../../state/themeOffers.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { nearBox, PLACEMENTS } from '../../lib/placements.ts';
import { ThemeCanvas } from './ThemeCanvas.tsx';
import { ThemeOfferBanner } from './ThemeOffer.tsx';
import { ThemeRevisionsDialog } from './ThemeRevisionsDialog.tsx';

const SAMPLES = [
  { label: '1 line', text: 'Hallelujah, praise the Lord, oh my soul!' },
  {
    label: '2 lines',
    text: 'Way maker, miracle worker, promise keeper\nLight in the darkness, my God that is who You are',
  },
  {
    label: '3 lines',
    text: 'Your love never fails, it never gives up\nNever runs out on me\nOn and on and on and on it goes',
  },
  {
    label: '4 lines',
    text: 'Amazing grace how sweet the sound\nThat saved a wretch like me\nI once was lost but now am found\nWas blind but now I see',
  },
] as const;
type SampleLabel = (typeof SAMPLES)[number]['label'];

export function ThemesTab() {
  const themes = useLibrary((s) => s.data.themes);
  const general = useLibrary((s) => s.data.settings.general);
  const defaultThemeId = defaultTheme(themes, general).id;

  const editingId = useThemeDrafts((s) => s.editingId);
  const entries = useThemeDrafts((s) => s.entries);
  const [historyTheme, setHistoryTheme] = useState<Theme | null>(null);
  const [sample, setSample] = useState<SampleLabel>('2 lines');

  // One theme is always open: the default one until another is chosen.
  useEffect(() => {
    if (!editingId && themes.length > 0) {
      const target = themes.find((t) => t.id === defaultThemeId) ?? themes[0];
      if (target) openThemeEditor(target);
    }
  }, [editingId, themes, defaultThemeId]);

  const editingTheme = themes.find((t) => t.id === editingId) ?? themes[0];
  const activeEntry = editingId ? entries[editingId] : undefined;
  const draft = activeEntry?.draft ?? editingTheme ?? null;
  const dirty = Boolean(activeEntry?.dirty);
  const saving = Boolean(activeEntry?.saving);

  const setDraft = (next: Theme) => {
    if (!draft) return;
    if (!editingId || editingId !== draft.id) openThemeEditor(draft);
    updateThemeDraft(draft.id, next);
  };

  const makeDefault = async (themeId: string) => {
    try {
      await saveSettingsFields('general', { defaultThemeId: themeId });
      toast('New songs use this theme now.', 'ok');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const createTheme = async () => {
    try {
      const base = defaultTheme(themes, general);
      const t = await api<Theme>('/themes', {
        method: 'POST',
        json: { ...base, id: newId(), name: 'New theme' },
      });
      upsertLocal('themes', t);
      openThemeEditor(t);
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const duplicateTheme = async (source: Theme) => {
    try {
      const t = await api<Theme>('/themes', {
        method: 'POST',
        json: { ...source, id: newId(), name: `${source.name} copy` },
      });
      upsertLocal('themes', t);
      openThemeEditor(t);
      toast(`Duplicated as “${t.name}”.`, 'ok');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const saveTheme = async () => {
    if (!draft) return;
    await saveThemeDraft(draft.id);
  };

  const revertTheme = async () => {
    if (!draft || !dirty) return;
    if (
      !(await confirmDialog(
        'Discard theme changes',
        `Discard unsaved changes to “${draft.name || 'Untitled'}”?`,
        'Discard',
        true,
      ))
    )
      return;
    discardThemeDraft(draft.id);
  };

  const deleteTheme = async (t: Theme) => {
    if (t.id === DEFAULT_THEME.id) {
      toast('The built-in default theme cannot be deleted.', 'error');
      return;
    }
    const hasUnsaved = Boolean(entries[t.id]?.dirty);
    const next =
      t.id === defaultThemeId
        ? defaultTheme(
            themes.filter((x) => x.id !== t.id),
            {},
          )
        : undefined;
    if (
      !(await confirmDialog(
        'Delete theme',
        `Delete “${t.name}”?${hasUnsaved ? ' Its unsaved changes are discarded too.' : ''}${next ? ` It is the default for new songs; they will use “${next.name}”.` : ''} Songs that use it keep their look.`,
        'Delete',
        true,
      ))
    ) {
      return;
    }
    try {
      await api(`/themes/${t.id}`, { method: 'DELETE' });
      removeLocal('themes', t.id);
      discardThemeDraft(t.id);
      if (editingId === t.id) closeThemeEditor();
      if (next) await saveSettingsFields('general', { defaultThemeId: next.id });
      toast('Theme deleted.', 'ok');
    } catch (e) {
      toast(errorText(e), 'error');
    }
  };

  const inspectorScrollRef = useResetScroll<HTMLDivElement>(draft?.id);

  return (
    <div style={{ height: '100%', minHeight: 0, overflow: 'hidden' }}>
      {historyTheme && (
        <ThemeRevisionsDialog
          id={historyTheme.id}
          themeName={historyTheme.name}
          unsaved={Boolean(entries[historyTheme.id]?.dirty)}
          onClose={() => setHistoryTheme(null)}
          onRestored={(restored) => {
            offerTheme(historyTheme, restored);
            replaceThemeBase(restored);
          }}
        />
      )}

      <SplitPane
        storageKey="library-themes-studio"
        panels={[
          {
            id: 'themes-list',
            size: 248,
            min: 200,
            max: 360,
            content: (
              <div className="studio-sidebar">
                <div className="pl-pane-head" style={{ justifyContent: 'space-between' }}>
                  <span className="prop-section-title" style={{ margin: 0 }}>
                    Themes
                  </span>
                  <button type="button" className="primary small" onClick={() => void createTheme()}>
                    <Icon name="plus" size={13} />
                    New
                  </button>
                </div>
                <div className="pl-pane-scroll">
                  {themes.map((t) => {
                    const isDefault = t.id === defaultThemeId;
                    const isSel = draft?.id === t.id;
                    const isDirtyItem = Boolean(entries[t.id]?.dirty);
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`studio-list-row${isSel ? ' sel' : ''}`}
                        onClick={() => openThemeEditor(t)}
                        onContextMenu={(e) => {
                          openContextMenu(
                            e,
                            [
                              ...(!isDefault
                                ? [
                                    {
                                      label: 'Make default for new songs',
                                      onSelect: () => void makeDefault(t.id),
                                    },
                                  ]
                                : []),
                              { label: 'Duplicate', onSelect: () => void duplicateTheme(t) },
                              { label: 'Version history…', onSelect: () => setHistoryTheme(t) },
                              { kind: 'separator' },
                              {
                                label: 'Delete…',
                                danger: true,
                                disabled: t.id === DEFAULT_THEME.id,
                                onSelect: () => void deleteTheme(t),
                              },
                            ],
                            { ariaLabel: `${t.name} theme actions` },
                          );
                        }}
                      >
                        <div className="col grow" style={{ minWidth: 0, gap: 3 }}>
                          <div className="row" style={{ gap: 6, alignItems: 'center' }}>
                            <span className="ellipsis" style={{ fontWeight: 600, fontSize: 14 }}>
                              {t.name}
                            </span>
                            {isDefault && (
                              <span className="row" title="Default for new songs">
                                <Icon name="star" size={12} style={{ color: '#4ade80' }} />
                              </span>
                            )}
                            {isDirtyItem && <span className="tag amber">unsaved</span>}
                          </div>
                          <span className="muted small ellipsis">
                            {t.text.fontFamily} · {t.text.fontSizePx} px
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ),
          },
          {
            id: 'themes-canvas',
            // An upright tablet: the list and the text settings get narrower, and the picture keeps some room.
            min: 260,
            content: draft ? (
              <div className="pl-pane">
                <div className="pl-pane-head" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                  <div className="row wrap" style={{ gap: 8, alignItems: 'center' }}>
                    <input
                      type="text"
                      value={draft.name}
                      onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                      style={{ fontSize: 14, fontWeight: 600, width: 200, maxWidth: '100%' }}
                      placeholder="Theme name"
                      aria-label="Theme name"
                    />
                    {draft.id === defaultThemeId ? (
                      <span className="tag green row" style={{ gap: 4 }}>
                        <Icon name="star" size={11} />
                        Default for new songs
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="small ghost"
                        onClick={() => void makeDefault(draft.id)}
                      >
                        Make default for new songs
                      </button>
                    )}
                  </div>

                  <div className="row wrap" style={{ gap: 6 }}>
                    <button type="button" className="small ghost" onClick={() => void duplicateTheme(draft)}>
                      <Icon name="copy" size={13} />
                      Duplicate
                    </button>
                    <button
                      type="button"
                      className="small ghost"
                      onClick={() => setHistoryTheme(editingTheme ?? draft)}
                    >
                      <Icon name="history" size={13} />
                      Version history
                    </button>
                    <button
                      type="button"
                      className="small danger ghost"
                      disabled={draft.id === DEFAULT_THEME.id}
                      onClick={() => void deleteTheme(draft)}
                      aria-label="Delete theme"
                      title={
                        draft.id === DEFAULT_THEME.id
                          ? 'The built-in theme cannot be deleted'
                          : 'Delete theme'
                      }
                    >
                      <Icon name="trash" size={13} />
                    </button>
                    <button
                      type="button"
                      className="small ghost"
                      disabled={!dirty || saving}
                      onClick={() => void revertTheme()}
                    >
                      Revert
                    </button>
                    <button
                      type="button"
                      className="primary small"
                      style={{ minWidth: 72 }}
                      disabled={!dirty || saving}
                      onClick={() => void saveTheme()}
                    >
                      {saving ? 'Saving…' : dirty ? 'Save' : 'Saved'}
                    </button>
                  </div>
                </div>

                <ThemeOfferBanner key={draft.id} themeId={draft.id} />

                <div className="studio-well col" style={{ padding: 18, gap: 16 }}>
                  <div className="row wrap" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="prop-section-title" style={{ margin: 0 }}>
                      Lyrics on a 1920×1080 slide
                    </span>
                    <SegmentedControl<SampleLabel>
                      size="xs"
                      ariaLabel="Sample"
                      value={sample}
                      onChange={setSample}
                      options={SAMPLES.map(({ label }) => ({ value: label, label }))}
                    />
                  </div>

                  <ThemeCanvas
                    box={draft.lyricBox}
                    text={draft.text}
                    onChangeBox={(lyricBox) => setDraft({ ...draft, lyricBox })}
                    sample={SAMPLES.find((x) => x.label === sample)!.text}
                  />

                  <div className="col theme-placement" style={{ gap: 8 }}>
                    <span className="prop-section-title">Screen placement</span>
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(104px, 1fr))',
                        gap: 8,
                      }}
                    >
                      {PLACEMENTS.map((p) => {
                        const isSelected = nearBox(draft.lyricBox, p.box);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            className={`col ${isSelected ? 'on' : ''}`}
                            aria-pressed={isSelected}
                            style={{
                              padding: '10px 8px',
                              textAlign: 'center',
                              alignItems: 'center',
                              gap: 2,
                              height: 'auto',
                            }}
                            onClick={() => setDraft({ ...draft, lyricBox: { ...p.box } })}
                          >
                            <span style={{ fontWeight: 600, fontSize: 13 }}>{p.label}</span>
                            <span className="muted small">{p.desc}</span>
                          </button>
                        );
                      })}
                    </div>
                    <BoxEditor
                      value={draft.lyricBox}
                      rotation={false}
                      onChange={(lyricBox) => setDraft({ ...draft, lyricBox })}
                    />
                  </div>
                </div>
              </div>
            ) : (
              <div className="pl-pane center muted">No themes yet. Press New.</div>
            ),
          },
          ...(draft
            ? [
                {
                  id: 'themes-inspector',
                  size: 380,
                  min: 280,
                  max: 520,
                  content: (
                    <div className="studio-sidebar">
                      <div
                        ref={inspectorScrollRef}
                        className="pl-pane-scroll col"
                        style={{ padding: 14, gap: 18 }}
                      >
                        <TextStyleEditor
                          key={draft.id}
                          value={draft.text}
                          onChange={(text) => setDraft({ ...draft, text })}
                        />
                        <Disclosure title="New text boxes">
                          <div className="col" style={{ gap: 14, paddingTop: 10 }}>
                            <span className="muted small">
                              The text of boxes, tables and shapes added to slides that have this theme.
                            </span>
                            <TextStyleEditor
                              key={draft.id}
                              value={draft.textBoxDefaults}
                              onChange={(textBoxDefaults) => setDraft({ ...draft, textBoxDefaults })}
                            />
                          </div>
                        </Disclosure>
                      </div>
                    </div>
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  );
}
