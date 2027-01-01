import { ApiFailure, fileUrl, upload } from '@ordo/client';
import {
  arrangementFor,
  bandSong,
  dataOf,
  keysLike,
  mergeSong,
  newId,
  parseKey,
  parseLyrics,
  type Presentation,
  proposedMarks,
  type Section,
  sectionChart,
  type SongLine,
  type SongPdf,
  startKeys,
  twoLanguages,
  withChartOf,
  wordsPrint,
} from '@ordo/domain';
import { BAND_ROUTES, type BandPaper } from '@ordo/protocol';
import { type ReactNode, useMemo, useRef, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { NumberField, SegmentedControl, Select, TextField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { SongChart } from '../../components/SongChart.tsx';
import { errorText, toast } from '../../state/toasts.ts';
import { refreshBand } from '../../services/band.ts';
import { useBand } from '../../state/band.ts';
import { ChartEditor, editSections } from './ChartEditor.tsx';
import { BandSectionForm } from './SongForBand.tsx';
import './band.css';

type Meta = Presentation['meta'];
export type SongChange = (fn: (p: Presentation) => Presentation, tag?: string) => void;
const TABS = [
  { value: 'read', label: 'Read' },
  { value: 'edit', label: 'Edit chords' },
  { value: 'pdfs', label: 'PDFs' },
  { value: 'more', label: 'Recordings and keys' },
] as const;
export type SongTab = (typeof TABS)[number]['value'];

/** The song with another chart in a section; one that says nothing the slides do not is gone. */
export function withLines(p: Presentation, section: string, lines: readonly SongLine[]): Presentation {
  return {
    ...p,
    sections: p.sections.map((s): Section => {
      if (s.id !== section) return s;
      if (!s.slides.length)
        return { ...s, chart: lines.length ? [...lines] : [{ text: '', chords: [], bars: true }] };
      const { chart: _c, ...rest } = s;
      return lines.some((l) => l.chords.length || l.note || l.key) ? { ...rest, chart: [...lines] } : rest;
    }),
  };
}

/** Everything a song has for the band: its chart, its PDFs, recordings, and the keys it is sung in (prd/16 release A). */
export function SongBandDialog({
  p,
  readOnly,
  change,
  steps,
  onClose,
  first = 'read',
}: {
  p: Presentation;
  readOnly: boolean;
  change: SongChange;
  steps: readonly { key: string; section: Section }[];
  onClose: () => void;
  first?: SongTab;
}) {
  const [tab, setTab] = useState<SongTab>(first);
  const meta = (m: Partial<Meta>, tag?: string) => change((q) => ({ ...q, meta: { ...q.meta, ...m } }), tag);
  const from = parseKey(p.meta.key);
  const sections = useMemo(() => editSections(p.sections, sectionChart), [p.sections]);
  const began = useMemo(() => (from ? startKeys(p.sections, from) : undefined), [p.sections, from]);
  const original = p.meta.original;
  return (
    <Dialog title={`“${p.title}” for the band`} width={820} onClose={onClose}>
      <div className="col" style={{ gap: 12 }} data-song-band>
        <SegmentedControl
          ariaLabel="What the band has of this song"
          value={tab}
          options={TABS.filter((t) => !readOnly || t.value !== 'edit').map((t) => ({ ...t }))}
          onChange={setTab}
        />
        {tab === 'read' && (
          <SongChart p={p} steps={steps} onKey={readOnly ? undefined : (key) => meta({ key }, 'meta:key')} />
        )}
        {tab === 'edit' && (
          <>
            {original && (
              <div className="row small" style={{ gap: 8 }}>
                <span className="muted">From the file “{original.name}”</span>
                <button
                  type="button"
                  className="small"
                  title="Its chords go over the words of the slides again. Undo takes it back."
                  onClick={() => {
                    const guess = parseLyrics(original.text);
                    // A title that was typed: the first line of the text may be sung.
                    const f =
                      guess.title === p.title ? guess : parseLyrics(original.text, undefined, p.title);
                    change((q) => withChartOf(q, f, mergeSong(q, f)));
                    toast('The chords are as in the file again. Undo takes it back.', 'ok');
                  }}
                >
                  Read the file again
                </button>
              </div>
            )}
            <ChartEditor
              sections={sections}
              from={from}
              began={began}
              onLines={(s, lines) => change((q) => withLines(q, s, lines), `chart:${s}`)}
              onSection={(id, label) =>
                change((q) =>
                  label === undefined
                    ? {
                        ...q,
                        sections: q.sections.filter((s) => s.id !== id),
                        arrangements: q.arrangements.map((a) => ({
                          ...a,
                          sectionIds: a.sectionIds.filter((x) => x !== id),
                        })),
                      }
                    : { ...q, sections: q.sections.map((s) => (s.id === id ? { ...s, label } : s)) },
                )
              }
            />
            <AddSection
              has={p.sections}
              onAdd={(s) =>
                change((q) => {
                  const order = q.arrangements.length ? q.arrangements : [arrangementFor(q)];
                  const intro = /^intro/i.test(s.label);
                  return {
                    ...q,
                    sections: [...q.sections, { ...s, slides: [] }],
                    arrangements: order.map((a, i) =>
                      i ? a : { ...a, sectionIds: intro ? [s.id, ...a.sectionIds] : [...a.sectionIds, s.id] },
                    ),
                  };
                })
              }
            />
          </>
        )}
        {tab === 'pdfs' && (
          <Pdfs
            p={p}
            readOnly={readOnly}
            onChange={(fn) => change((q) => ({ ...q, meta: { ...q.meta, pdfs: fn(q.meta.pdfs ?? []) } }))}
          />
        )}
        {tab === 'more' && <More p={p} readOnly={readOnly} meta={meta} />}
      </div>
    </Dialog>
  );
}

function AddSection(p: {
  has: readonly { short: string }[];
  onAdd: (s: { id: string; label: string; short: string; chart: SongLine[] }) => void;
}) {
  const [open, setOpen] = useState(false);
  return open ? (
    <BandSectionForm
      has={p.has}
      ok="Add to the song"
      onDone={(s) => {
        if (s) p.onAdd(s);
        setOpen(false);
      }}
    />
  ) : (
    <button type="button" className="small" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(true)}>
      + A section only the band sees
    </button>
  );
}

const inKey = (key: string | undefined) => (key ? `in ${key}` : 'key not said');

/** A song's PDFs and photographed sheets, tried and made small when they are added (PDF-1 to PDF-5). */
function Pdfs({
  p,
  readOnly,
  onChange,
}: {
  p: Presentation;
  readOnly: boolean;
  onChange: (fn: (all: SongPdf[]) => SongPdf[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const instead = useRef<string>(undefined);
  const [busy, setBusy] = useState<string>();
  const [error, setError] = useState<string>();
  const now = wordsPrint(p.sections);
  const all = p.meta.pdfs ?? [];
  const add = async (files: File[]) => {
    if (!files.length) return;
    setError(undefined);
    const pdfs = files.filter((f) => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
    // Pictures together are the pages of one sheet.
    const papers = pdfs.length ? pdfs.map((f) => [f]) : [files];
    for (const paper of papers) {
      const name = paper[0]!.name.replace(/\.[^.]+$/, '');
      setBusy(name);
      const form = new FormData();
      for (const f of paper) form.append('file', f, f.name);
      try {
        const got = await upload<BandPaper>(BAND_ROUTES.files, form);
        const was = all.find((x) => x.id === instead.current);
        // Somebody may have moved a mark on an iPad since this page asked.
        if (was) await refreshBand();
        const doc =
          was && useBand.getState().docs.find((d) => !d.gone && d.kind === 'marks' && d.id === was.id);
        const marks = (doc && dataOf(doc, 'marks')?.marks) ?? was?.marks;
        onChange((list) => {
          const made: SongPdf = {
            id: newId(),
            ...(was ? { first: was.first ?? was.id } : {}),
            name: was?.name ?? name,
            ...got,
            key: got.key ?? was?.key,
            words: now,
            // The places of the older one, until somebody has looked (MARK-3).
            ...(marks?.length ? { marks: marks.filter((m) => m.page < got.files.length), unsure: true } : {}),
          };
          return was ? list.map((x) => (x.id === was.id ? made : x)) : [...list, made];
        });
      } catch (e) {
        setError(
          `“${name}” was not added. ${e instanceof ApiFailure && e.status === 404 ? 'PDFs need the hub.' : errorText(e)}`,
        );
      }
    }
    instead.current = undefined;
    setBusy(undefined);
  };
  const set = (id: string, x: Partial<SongPdf>) =>
    onChange((list) => list.map((q) => (q.id === id ? { ...q, ...x } : q)));
  const band = useMemo(() => bandSong(p).sections, [p]);
  return (
    <div className="col" style={{ gap: 12 }} data-song-pdfs>
      <span className="muted small">
        A PDF is shown as it is: it stays in its key, and has no capo. Everyone chooses for themselves whether
        to see it or the chords.
      </span>
      {all.map((x) => {
        const places = new Set((x.marks ?? proposedMarks(x, band) ?? []).map((m) => m.section)).size;
        return (
          <div key={x.id} className="band-pdf" data-pdf={x.name}>
            <a href={fileUrl(x.ref)} target="_blank" rel="noreferrer" title="Open the file itself">
              <img
                src={fileUrl(x.files[0]!)}
                alt={`First page of ${x.name}`}
                style={{ aspectRatio: x.ratios[0] }}
              />
            </a>
            <div className="col grow" style={{ gap: 6, minWidth: 0 }}>
              <TextField
                ariaLabel="Name of the PDF"
                value={x.name}
                disabled={readOnly}
                commitOnBlur
                onChange={(name) => name.trim() && set(x.id, { name: name.trim() })}
              />
              <Select
                ariaLabel={`Key of ${x.name}`}
                value={x.key ?? ''}
                disabled={readOnly}
                options={[
                  { value: '', label: 'Which key is it in?' },
                  ...[
                    ...new Set([
                      ...keysLike(parseKey(x.key ?? p.meta.key) ?? parseKey('C')!),
                      ...(x.key ? [x.key] : []),
                    ]),
                  ].map((k) => ({ value: k, label: k })),
                ]}
                onChange={(key) => set(x.id, { key: key || undefined })}
              />
              <span className="muted small">
                {x.files.length === 1 ? '1 page' : `${x.files.length} pages`}, {inKey(x.key)}
                {places ? `, ${places === 1 ? '1 section' : `${places} sections`} found` : ''}
              </span>
              {x.words !== undefined && x.words !== now && (
                <span className="small band-warn" role="note">
                  Older than the words.{' '}
                  {!readOnly && (
                    <button type="button" className="small" onClick={() => set(x.id, { words: now })}>
                      It is still right
                    </button>
                  )}
                </span>
              )}
              {!readOnly && (
                <span className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="small"
                    onClick={() => {
                      instead.current = x.id;
                      input.current?.click();
                    }}
                  >
                    Put a newer one here
                  </button>
                  <button
                    type="button"
                    className="small danger"
                    onClick={() => onChange((l) => l.filter((q) => q.id !== x.id))}
                  >
                    Remove
                  </button>
                </span>
              )}
            </div>
          </div>
        );
      })}
      {error && (
        <div className="banner red small" role="alert">
          {error}
        </div>
      )}
      {!readOnly && (
        <div className="row" style={{ gap: 8 }}>
          <input
            ref={input}
            type="file"
            hidden
            multiple
            accept="application/pdf,.pdf,image/*"
            data-pdf-input
            onChange={(e) => {
              const files = [...(e.target.files ?? [])];
              e.target.value = '';
              void add(files);
            }}
          />
          <button type="button" disabled={!!busy} onClick={() => input.current?.click()}>
            <Icon name="plus" size={13} /> Add a PDF or photographs
          </button>
          {busy && (
            <span className="muted small" role="status">
              Trying “{busy}”…
            </span>
          )}
        </div>
      )}
    </div>
  );
}

const web = (s: string) => {
  const t = s.trim();
  try {
    return new URL(/^https?:\/\//i.test(t) ? t : `https://${t}`).href;
  } catch {
    return undefined;
  }
};

/** Recordings to practise with, the keys the song is sung in, its beat, and which language has the chords. */
function More({
  p,
  readOnly,
  meta,
}: {
  p: Presentation;
  readOnly: boolean;
  meta: (m: Partial<Meta>, tag?: string) => void;
}) {
  const m = p.meta;
  const links = m.links ?? [];
  const variants = m.variants ?? [];
  const keys = keysLike(parseKey(m.key) ?? parseKey('C')!);
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [who, setWho] = useState('');
  const [whoKey, setWhoKey] = useState<string>();
  const two = useMemo(
    () => twoLanguages({ ...bandSong({ ...p, meta: { ...m, chordLine: undefined } }) }),
    [p, m],
  );
  const good = web(url);
  const choice = (k: string | undefined, none: string) => [
    { value: '', label: none },
    ...[...new Set([...keys, ...(k ? [k] : [])])].map((x) => ({ value: x, label: x })),
  ];
  return (
    <div className="col" style={{ gap: 16 }} data-song-more>
      <Part title="Recordings">
        {links.map((l) => (
          <div key={l.id} className="row wrap" style={{ gap: 8 }} data-link={l.name}>
            <a href={l.url} target="_blank" rel="noreferrer" className="grow ellipsis">
              {l.name}
            </a>
            <Select
              ariaLabel={`Key of ${l.name}`}
              value={l.key ?? ''}
              disabled={readOnly}
              options={choice(l.key, 'Key?')}
              onChange={(key) =>
                meta({ links: links.map((x) => (x.id === l.id ? { ...x, key: key || undefined } : x)) })
              }
            />
            <label className="row small" style={{ gap: 4 }}>
              <input
                type="checkbox"
                checked={!!l.otherOrder}
                disabled={readOnly}
                onChange={(e) =>
                  meta({
                    links: links.map((x) =>
                      x.id === l.id ? { ...x, otherOrder: e.target.checked || undefined } : x,
                    ),
                  })
                }
              />
              In another order
            </label>
            {l.dead && <span className="small band-warn">Somebody said that it does not open</span>}
            {!readOnly && (
              <button
                type="button"
                className="ghost small icon-btn"
                aria-label={`Remove ${l.name}`}
                onClick={() => meta({ links: links.filter((x) => x.id !== l.id) })}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
        ))}
        {!readOnly && (
          <form
            className="row wrap"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!good) return;
              const host = new URL(good).hostname.replace(/^www\./, '');
              meta({ links: [...links, { id: newId(), name: name.trim() || host, url: good }] });
              setUrl('');
              setName('');
            }}
          >
            <input
              aria-label="Address of the recording"
              placeholder="https://"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              style={{ flex: '2 1 14rem' }}
            />
            <input
              aria-label="Name of the recording"
              placeholder="Name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              style={{ flex: '1 1 8rem' }}
            />
            <button type="submit" disabled={!good}>
              Add
            </button>
          </form>
        )}
      </Part>
      <Part title="Keys it is sung in" note="Offered for each service, beside the song’s own.">
        {variants.map((v, i) => (
          <div key={`${v.name}-${v.key}`} className="row" style={{ gap: 8 }} data-variant={v.name}>
            <b style={{ inlineSize: '3rem' }}>{v.key}</b>
            <span className="grow">{v.name}</span>
            {!readOnly && (
              <button
                type="button"
                className="ghost small icon-btn"
                aria-label={`Remove ${v.name}`}
                onClick={() => meta({ variants: variants.filter((_, j) => j !== i) })}
              >
                <Icon name="close" size={12} />
              </button>
            )}
          </div>
        ))}
        {!readOnly && (
          <form
            className="row wrap"
            style={{ gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              if (!who.trim() || !whoKey) return;
              meta({ variants: [...variants, { name: who.trim(), key: whoKey }] });
              setWho('');
            }}
          >
            <input
              aria-label="Who or when"
              placeholder="For Jo, at Christmas"
              value={who}
              onChange={(e) => setWho(e.target.value)}
              style={{ flex: '1 1 12rem' }}
            />
            <Select
              ariaLabel="Its key"
              value={whoKey ?? ''}
              options={choice(undefined, 'Key')}
              onChange={setWhoKey}
            />
            <button type="submit" disabled={!who.trim() || !whoKey}>
              Add
            </button>
          </form>
        )}
      </Part>
      <Part title="Beat">
        <div className="row wrap" style={{ gap: 12 }}>
          <NumberField
            label="Tempo"
            value={m.tempo ?? 0}
            min={0}
            max={300}
            suffix="bpm"
            disabled={readOnly}
            onChange={(n) => meta({ tempo: n || undefined }, 'meta:tempo')}
          />
          <Select
            ariaLabel="Time"
            value={m.time ?? ''}
            disabled={readOnly}
            options={[
              { value: '', label: 'Time?' },
              ...[...new Set(['4/4', '3/4', '6/8', '2/4', '12/8', '2/2', ...(m.time ? [m.time] : [])])].map(
                (x) => ({
                  value: x,
                  label: x,
                }),
              ),
            ]}
            onChange={(time) => meta({ time: time || undefined })}
          />
          <NumberField
            label="Length"
            value={m.seconds ?? 0}
            min={0}
            max={7200}
            suffix="seconds"
            disabled={readOnly}
            onChange={(n) => meta({ seconds: n || undefined }, 'meta:seconds')}
          />
        </div>
      </Part>
      {two && (
        <Part title="Two languages">
          <Select
            ariaLabel="Which line carries the chords"
            value={m.chordLine ? String(m.chordLine) : ''}
            disabled={readOnly}
            options={[
              { value: '', label: 'Chords where they were written' },
              { value: '1', label: 'Chords over the first line of each pair' },
              { value: '2', label: 'Chords over the second line of each pair' },
            ]}
            onChange={(v) => meta({ chordLine: v === '1' ? 1 : v === '2' ? 2 : undefined })}
          />
        </Part>
      )}
    </div>
  );
}
const Part = (p: { title: string; note?: string; children: ReactNode }) => (
  <section className="col" style={{ gap: 8 }}>
    <h4 style={{ margin: 0 }}>{p.title}</h4>
    {p.note && <span className="muted small">{p.note}</span>}
    {p.children}
  </section>
);
