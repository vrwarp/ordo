import { api } from '@ordo/client';
import {
  formatSongCredits,
  keysLike,
  parseKey,
  parseLyrics,
  type Presentation,
  sectionSlideTexts,
  songFromParsed,
} from '@ordo/domain';
import { useMemo, useState } from 'react';
import { keyed } from '../../lib/keys.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Check, NumberField, TextField } from '../../components/fields.tsx';
import { SongLines } from '../../components/SongChart.tsx';
import { defaultTheme } from '../../lib/defaultTheme.ts';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** New song from pasted lyrics with a live section/slide preview before saving (prd/03, prd/05). */
export function NewSongDialog({ onClose, folderId }: { onClose: () => void; folderId?: string }) {
  const general = useLibrary((s) => s.data.settings.general);
  const themes = useLibrary((s) => s.data.themes);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [ccli, setCcli] = useState('');
  const [copyright, setCopyright] = useState('');
  const [titleSlide, setTitleSlide] = useState(Boolean(general.defaultTitleSlide));
  const [text, setText] = useState('');
  const [chosenKey, setKey] = useState<string>();
  const [lps, setLps] = useState(general.defaultLinesPerSlide || 2);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => parseLyrics(text), [text]);
  const theme = defaultTheme(themes, general);
  const effTitle = title.trim() || parsed.title || 'Untitled song';
  const effMeta = {
    author: author.trim() || parsed.author,
    ccli: ccli.trim() || parsed.ccli,
    copyright: copyright.trim() || parsed.copyright,
    key: chosenKey ?? parsed.key,
    tempo: parsed.tempo,
    tags: [] as string[],
  };
  const charted = parsed.sections.some((s) => s.chart);
  const guess = parseKey(parsed.key);
  const creditsPreview = formatSongCredits(effMeta, general.ccliLicense);

  const save = async (open: boolean) => {
    setBusy(true);
    try {
      const p: Presentation = songFromParsed(
        {
          ...parsed,
          author: effMeta.author,
          ccli: effMeta.ccli,
          copyright: effMeta.copyright,
          key: effMeta.key,
          keyGuessed: false,
        },
        {
          title: effTitle,
          linesPerSlide: lps,
          theme,
          source: { kind: 'paste' },
          titleSlide,
        },
      );
      if (folderId) p.folderId = folderId;
      const saved = await api<Presentation>('/presentations', { method: 'POST', json: p });
      upsertLocal('presentations', saved);
      toast(`Saved “${saved.title}”.`, 'ok');
      onClose();
      if (open) navigate({ name: 'edit', id: saved.id });
    } catch (e) {
      toast(`Could not save: ${errorText(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };
  const slides =
    parsed.sections.reduce((n, s) => n + sectionSlideTexts(s, lps).length, 0) + (titleSlide ? 1 : 0);
  return (
    <Dialog
      title="New song from lyrics"
      onClose={onClose}
      width={980}
      footer={
        <>
          <span className="muted small grow">
            {parsed.sections.length > 0 &&
              `${count(parsed.sections.length, 'section')}, ${count(slides, 'slide')}${effMeta.ccli ? ` · CCLI ${effMeta.ccli}` : ''}`}
          </span>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={busy || !parsed.sections.length} onClick={() => save(false)}>
            Save
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !parsed.sections.length}
            onClick={() => save(true)}
          >
            Save and edit
          </button>
        </>
      }
    >
      <div className="grid2" style={{ gap: 16 }}>
        <div className="col" style={{ gap: 8 }}>
          <TextField label="Title" value={title} placeholder={parsed.title} onChange={setTitle} />
          <div className="grid2" style={{ gap: 8 }}>
            <TextField
              label="Author or artist"
              value={author}
              placeholder={parsed.author ?? 'Optional'}
              onChange={setAuthor}
            />
            <TextField
              label="CCLI song number"
              value={ccli}
              placeholder={parsed.ccli ?? 'Optional'}
              onChange={setCcli}
            />
          </div>
          <TextField
            label="Copyright"
            value={copyright}
            placeholder={parsed.copyright ?? 'e.g. 2020 Publisher'}
            onChange={setCopyright}
          />
          <textarea
            rows={14}
            aria-label="Lyrics"
            autoFocus
            placeholder={
              'Paste lyrics, or a chart: ChordPro, or chords on a line over the words. Label sections with Verse 1, Chorus, Bridge (or V1, C, B).\nBlank lines split slides.'
            }
            value={text}
            onChange={(e) => setText(e.target.value)}
            style={{ fontFamily: 'inherit' }}
          />
          <div
            className="row wrap"
            style={{ gap: 12, alignItems: 'center', justifyContent: 'space-between' }}
          >
            <NumberField label="Lines per slide" value={lps} min={1} max={12} onChange={setLps} />
            <Check
              label="Title slide"
              title="A first slide with the title, author and CCLI numbers"
              value={titleSlide}
              onChange={setTitleSlide}
            />
          </div>
        </div>
        <div className="col" data-song-preview style={{ maxHeight: 560, overflow: 'auto', gap: 8 }}>
          <h4>Preview</h4>
          {parsed.order.length > 0 && (
            <span className="muted small">
              Arrangement: {titleSlide ? `Title · ${parsed.order.join(' · ')}` : parsed.order.join(' · ')}
            </span>
          )}
          {parsed.sections.length > 0 && !charted && (
            <span className="muted small" data-words-only>
              Words only: there are no chords in this text.
            </span>
          )}
          {charted && parsed.keyGuessed && guess && (
            <label className="row small" data-key-guess>
              No key is named. Its chords look like
              <select
                aria-label="Key"
                value={effMeta.key}
                onChange={(e) => setKey(e.target.value)}
                style={{ width: 'auto' }}
              >
                {keysLike(guess).map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
            </label>
          )}
          {titleSlide && (
            <div style={{ paddingTop: 8, borderTop: '1px solid var(--line)' }}>
              <b>Title slide</b>
              <div
                className="fallback-text"
                style={{
                  background: '#000',
                  borderRadius: 4,
                  fontSize: 12,
                  marginTop: 6,
                  padding: '10px 8px',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13 }}>{effTitle}</div>
                {creditsPreview && (
                  <div className="muted" style={{ fontSize: 10.5, marginTop: 4, whiteSpace: 'pre-line' }}>
                    {creditsPreview}
                  </div>
                )}
              </div>
            </div>
          )}
          {parsed.sections.map((s) => (
            <div key={s.label} style={{ paddingTop: 8, borderTop: '1px solid var(--line)' }}>
              <b>{s.label}</b> <span className="tag">{s.short}</span>{' '}
              {!s.stanzas.length && <span className="muted small">Band only: it is on no screen</span>}
              {s.chart && <SongLines lines={s.chart} />}
              <div className="grid2" style={{ marginTop: 6 }}>
                {keyed(sectionSlideTexts(s, lps), (t) => t).map(({ key, value: t }) => (
                  <div
                    key={key}
                    className="fallback-text"
                    style={{ background: '#000', borderRadius: 4, fontSize: 12 }}
                  >
                    {t}
                  </div>
                ))}
              </div>
            </div>
          ))}
          {!parsed.sections.length && <span className="muted">Sections appear here as you paste.</span>}
        </div>
      </div>
    </Dialog>
  );
}
