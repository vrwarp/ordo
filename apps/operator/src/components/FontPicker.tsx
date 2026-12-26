import { api } from '@ordo/client';
import { type Font, realFonts, standInNames, visibleFonts } from '@ordo/domain';
import type { GoogleFontFamily, Job } from '@ordo/protocol';
import { useContext, useEffect, useMemo, useState } from 'react';
import { create } from 'zustand';
import { drawnWithText, isOwnCopy } from '../lib/fontMatches.ts';
import { fontFamilies } from '../services/fonts.ts';
import { useLibrary } from '../state/library.ts';
import { errorText, toast } from '../state/toasts.ts';
import { DeckSwatchesSource } from './deckSwatches.ts';
import { Dialog } from './Dialog.tsx';
import { Select } from './fields.tsx';

/** The value of the placeholder option a mixed selection shows (never a family: families are not empty). */
const MIXED = '';
/** The list's last entry: the search of Google Fonts. */
const GOOGLE = '__google';

/** The select's accessible name: its label, with "(mixed)" while the selection mixes fonts (design/15). */
export function fontLabel(label: string, mixed: boolean | undefined): string {
  return mixed ? `${label} (mixed)` : label;
}

/**
 * Family picker: library fonts plus system fallbacks, with Google Fonts search and add (prd/05).
 * `label` names the select (aria-label; default "Font"). `mixed`: the selected text has more than one font,
 * shown as "Mixed" (not one of them) and named "Font (mixed)"; picking a family applies it to all of it.
 */
export function FontPicker(props: {
  value: string;
  onChange: (family: string) => void;
  compact?: boolean;
  label?: string;
  mixed?: boolean;
  /** The tag is shown elsewhere (`FontTagLine`): the select has a narrow place of its own. */
  noTag?: boolean;
}) {
  const fonts = useLibrary((s) => s.data.fonts);
  const [search, setSearch] = useState(false);
  // The open deck's embedded families are offered too ("in this deck", B3); another deck's never are.
  const deck = useContext(DeckSwatchesSource)?.presentation?.id;
  const { value, mixed } = props;
  const options = useMemo(() => {
    const families = fontFamilies(fonts, deck);
    if (value && !families.includes(value)) families.unshift(value);
    return [
      ...(mixed ? [{ value: MIXED, label: 'Mixed' }] : []),
      ...families.map((f) => ({ value: f, label: f, style: { fontFamily: f } })),
      { value: GOOGLE, label: 'Add from Google Fonts…' },
    ];
  }, [fonts, deck, value, mixed]);
  return (
    <span className={`row font-pick${props.compact ? '' : ' wrap'}`} style={{ gap: 4 }}>
      <Select
        ariaLabel={fontLabel(props.label ?? 'Font', mixed)}
        value={mixed ? MIXED : value}
        options={options}
        onChange={(v) => {
          if (v === GOOGLE) setSearch(true);
          else if (v !== MIXED) props.onChange(v);
        }}
        style={{ fontFamily: mixed ? undefined : value, maxWidth: props.compact ? undefined : 180 }}
      />
      {!props.mixed && !props.noTag && (
        <FontTag family={props.value} fonts={fonts} deck={deck} compact={props.compact} />
      )}
      {search && (
        <GoogleFontsDialog
          onClose={() => setSearch(false)}
          onAdded={(family) => {
            props.onChange(family);
            setSearch(false);
          }}
        />
      )}
    </span>
  );
}

/** The picker's tag on a line of its own, where the select shares its row with other controls (`noTag`). */
export function FontTagLine(props: { family: string }) {
  const fonts = useLibrary((s) => s.data.fonts);
  const deck = useContext(DeckSwatchesSource)?.presentation?.id;
  return (
    <div className="font-pick">
      <FontTag family={props.family} fonts={fonts} deck={deck} />
    </div>
  );
}

/**
 * Beside or under the select, for a family that is not on the hub: what the screens draw it with. A match is an answer
 * (neutral: 'Drawn with Geom', or 'From ordo' for the font itself); without one a system font is used, which differs from
 * screen to screen (amber).
 */
export function FontTag(props: { family: string; fonts: readonly Font[]; deck?: string; compact?: boolean }) {
  const { family, fonts, deck } = props;
  const coming = useFontDownloads((s) => s.families.includes(family));
  if (!family || realFonts(fonts).some((f) => f.family === family && (!f.scope || f.scope === deck)))
    return null;
  if (coming)
    return (
      <span
        className="tag"
        title={`The hub is downloading ${family}; a fallback font is shown until it finishes.`}
      >
        Downloading…
      </span>
    );
  const names = standInNames(visibleFonts(fonts), family);
  const matched = names.length > 0;
  const own = matched && isOwnCopy(family);
  const text = own ? 'From ordo' : matched ? `Drawn with ${names[0]}` : 'System font';
  const title = own
    ? `${family} is drawn with ${drawnWithText(family, names)}`
    : matched
      ? `${family} isn’t on the hub. Screens draw it with ${drawnWithText(family, names)}.`
      : 'Not installed. Screens will use a system fallback font.';
  // In the bar only the warning is worth its place: a match is an answer, and the panel gives it.
  if (props.compact)
    return matched ? null : (
      <span
        className="tag amber"
        style={{ padding: '1px 5px', fontSize: 10 }}
        role="img"
        title={title}
        aria-label={title}
      >
        !
      </span>
    );
  return (
    <span className={matched ? 'tag' : 'tag amber'} title={title}>
      {text}
    </span>
  );
}

export function GoogleFontsDialog(props: { onClose: () => void; onAdded?: (family: string) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<GoogleFontFamily[]>([]);
  /** The words the results are for; undefined until a search has answered. */
  const [found, setFound] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<string | null>(null);
  const [err, setErr] = useState<string>();
  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      setFound(undefined);
      return;
    }
    const t = setTimeout(async () => {
      setBusy(true);
      try {
        const r = await api<GoogleFontFamily[] | { families: GoogleFontFamily[] }>(
          `/fonts/google/search?q=${encodeURIComponent(q.trim())}`,
        );
        setResults(Array.isArray(r) ? r : r.families);
        setFound(q.trim());
        setErr(undefined);
      } catch (e) {
        setErr(errorText(e));
      } finally {
        setBusy(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const add = async (family: string) => {
    setAdding(family);
    try {
      const job = await api<Job | unknown>('/fonts/google', { method: 'POST', json: { family } });
      toast(`Downloading ${family} to the hub…`, 'info');
      if (job && typeof job === 'object' && 'id' in job) void followFontDownload((job as Job).id, family);
      props.onAdded?.(family);
    } catch (e) {
      toast(`Couldn’t add ${family}: ${errorText(e)}`, 'error');
    } finally {
      setAdding(null);
    }
  };
  return (
    <Dialog title="Add from Google Fonts" onClose={props.onClose} width={520}>
      <div className="col">
        <input
          autoFocus
          placeholder="Search Google Fonts (e.g., Montserrat)"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="muted small">
          The hub downloads the font once and serves it locally; services never depend on Google.
        </span>
        {busy && <span className="muted">Searching…</span>}
        {err && <div className="banner red">{err}</div>}
        {!busy && !err && found && !results.length && (
          <span className="muted">No font named “{found}” was found on Google Fonts.</span>
        )}
        <div className="col" style={{ maxHeight: 360, overflow: 'auto' }}>
          {results.map((r) => (
            <div key={r.family} className="row">
              <span className="grow">
                {r.family} <span className="muted small">{r.category}</span>
              </span>
              <button
                type="button"
                className="small"
                disabled={adding !== null}
                onClick={() => add(r.family)}
              >
                {adding === r.family ? 'Adding…' : 'Add'}
              </button>
            </div>
          ))}
        </div>
      </div>
    </Dialog>
  );
}

/** The families the hub is downloading now: a picker that shows one says so. */
const useFontDownloads = create<{ families: string[] }>(() => ({ families: [] }));

const POLL_MS = 1500;
/** After this long a download is still followed, and said to take longer. */
const SLOW_MS = 120_000;

/** Follow the hub's download of `family` to its end, however long it takes, and say how it ended. */
export async function followFontDownload(jobId: string, family: string): Promise<void> {
  useFontDownloads.setState((s) => ({ families: [...s.families, family] }));
  let told = false;
  try {
    for (let waited = 0; ; waited += POLL_MS) {
      await new Promise((r) => setTimeout(r, POLL_MS));
      const j = await api<Job>(`/jobs/${jobId}`).catch((e: unknown) => {
        // The hub no longer knows the job (it was restarted); anything else is a bad moment on the network.
        if ((e as { status?: number }).status === 404) return null;
        return undefined;
      });
      if (j === null) return;
      if (j?.state === 'done') {
        toast(`${family} was downloaded to the hub.`, 'ok');
        return;
      }
      if (j?.state === 'failed') {
        toast(
          `Couldn’t download ${family}: ${j.error ?? 'unknown error'}. Text using it will show in a fallback font.`,
          'error',
        );
        return;
      }
      if (!told && waited >= SLOW_MS) {
        told = true;
        toast(`${family} is taking longer to download. It will be used as soon as it finishes.`, 'info');
      }
    }
  } finally {
    useFontDownloads.setState((s) => {
      const i = s.families.indexOf(family);
      return { families: s.families.filter((_, n) => n !== i) };
    });
  }
}
