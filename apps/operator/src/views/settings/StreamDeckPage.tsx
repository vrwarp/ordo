import type { ActionId, StreamDeckPage as DeckPage, StreamDeckKey } from '@ordo/domain';
import {
  type DeckView,
  deckPageNameProblem,
  defaultDeckPages,
  keyFace,
  PAGE_KEY_PREFIX,
  pageTarget,
  renameDeckPage,
  StreamDeckDriver,
} from '@ordo/surfaces';
import { useState } from 'react';
import { confirmDialog } from '../../components/Confirm.tsx';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Field, NumberField, Select, TextField } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { keyed } from '../../lib/keys.ts';
import { surfaces, useSurfaces } from '../../services/surfaces.ts';
import { toast } from '../../state/toasts.ts';
import { ActionArg } from './ActionArg.tsx';
import { ACTION_OPTIONS } from './actions.ts';
import { SaveBar, useOtherSurfacePages, useSettingsDraft } from './useSettingsDraft.tsx';

type KeyMode = 'none' | 'action' | 'section' | 'nextItem' | 'page';

function modeOf(k: StreamDeckKey | undefined): KeyMode {
  if (!k) return 'none';
  if (k.dynamic) return k.dynamic;
  if (k.action) return 'action';
  return pageTarget(k) === undefined ? 'none' : 'page';
}

/** The decks there are, by number of keys, with their columns. */
const DECKS: readonly { keys: number; columns: number; name: string }[] = [
  { keys: 6, columns: 3, name: 'Mini, 6 keys' },
  { keys: 8, columns: 4, name: 'Plus or Neo, 8 keys' },
  { keys: 15, columns: 5, name: 'Stream Deck, 15 keys' },
  { keys: 32, columns: 8, name: 'XL, 32 keys' },
];

/** The deck to edit for when none is connected, as the page opens: the smallest one with room for every key set, 15 keys by default. */
function deckFor(pages: DeckPage[]): number {
  const used = Math.max(0, ...pages.flatMap((p) => Object.keys(p.keys).map((k) => Number(k) + 1)));
  if (!used) return 15;
  return (DECKS.find((d) => d.keys >= used) ?? DECKS.at(-1)!).keys;
}

const MAX_AHEAD = 100;
const AHEAD = Array.from({ length: MAX_AHEAD }, (_, i) => i);
/** What the keys show here in place of the live service. */
const SAMPLE_VIEW: DeckView = {
  sections: AHEAD.map((pos) => ({ short: `Section ${pos + 1}`, label: 'of the live item', pos })),
  nextItems: AHEAD.map((i) => `Item ${i + 1} ahead`),
  black: false,
  logo: false,
  mediaPlaying: false,
  connected: true,
};

/** The first name of the kind “Page 2” or “Audio copy 2” that no page has. */
function freeName(pages: DeckPage[], base: string, from: number): string {
  for (let n = from; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!deckPageNameProblem(pages, -1, name)) return name;
  }
}

/** Stream Deck connect and page/key mapping editor (prd/07, design/19). */
export function StreamDeckPage() {
  const { draft, setDraft, save, revert, saving, dirty } = useSettingsDraft('surfaces', 'streamdeck');
  const also = useOtherSurfacePages('streamdeck');
  const deck = useSurfaces((s) => s.deck);
  const own = draft.streamDeckPages;
  const [size, setSize] = useState<number>();
  const [without] = useState(() => deckFor(own));
  const keys = size ?? deck?.keys ?? without;
  const cols = (deck?.keys === keys ? deck.columns : DECKS.find((d) => d.keys === keys)?.columns) ?? 5;
  /** Without pages of its own a deck has the built-in ones; the first change makes them its own. */
  const pages = own.length ? own : defaultDeckPages(keys);
  const [pi, setPi] = useState(0);
  const [ki, setKi] = useState<number | null>(null);
  const page = pages[pi] ?? pages[0]!;
  const at = pages.indexOf(page);

  const setPages = (streamDeckPages: DeckPage[]) => setDraft((prev) => ({ ...prev, streamDeckPages }));
  const show = (i: number) => {
    setPi(i);
    setKi(null);
  };
  const setKey = (slot: number, k: StreamDeckKey | undefined) => {
    const next = { ...page.keys };
    if (k) next[String(slot)] = k;
    else delete next[String(slot)];
    setPages(pages.map((p, i) => (i === at ? { ...p, keys: next } : p)));
  };
  const duplicatePage = (i: number) => {
    const copy = { ...structuredClone(pages[i]!), name: freeName(pages, `${pages[i]!.name} copy`, 1) };
    setPages([...pages.slice(0, i + 1), copy, ...pages.slice(i + 1)]);
    show(i + 1);
  };
  const deletePage = async (i: number) => {
    const p = pages[i]!;
    const n = Object.keys(p.keys).length;
    if (
      n &&
      !(await confirmDialog(
        'Delete page',
        `Delete “${p.name}” with its ${n} key${n === 1 ? '' : 's'}?`,
        'Delete',
        true,
      ))
    )
      return;
    setPages(pages.filter((_, idx) => idx !== i));
    show(0);
  };
  const toBuiltIn = async () => {
    if (
      !(await confirmDialog(
        'Use the built-in pages',
        'Replace every page here with the built-in ones? The keys set here are lost.',
        'Replace',
        true,
      ))
    )
      return;
    setPages([]);
    show(0);
  };

  const cur = ki !== null ? page.keys[String(ki)] : undefined;
  const face = (k: StreamDeckKey | undefined) => keyFace(k, SAMPLE_VIEW, { pages, pageIndex: at });

  return (
    <div className="col" style={{ gap: 12 }}>
      <h2>Stream Deck</h2>
      <div className="row wrap">
        <button
          type="button"
          className={deck ? '' : 'primary'}
          disabled={!StreamDeckDriver.supported}
          onClick={() => void surfaces()?.connectDeck()}
        >
          {deck ? 'Use a different deck' : 'Connect Stream Deck'}
        </button>
        <span className="muted">
          {deck
            ? `${deck.model}: ${deck.keys} keys${deck.dials ? `, ${deck.dials} dials` : ''}`
            : StreamDeckDriver.supported
              ? 'No deck connected.'
              : 'This browser cannot use a Stream Deck. Use Chrome or Edge.'}
        </span>
      </div>
      {!!deck?.dials && (
        <span className="muted small">
          The dials: volume (press to mute), playlist item (press to show it), slide (press for the next one),
          page (press for the first one).
        </span>
      )}
      <div className="row wrap">
        {keyed(pages, (p) => p.name).map(({ key, value: p }, i) => (
          <button
            key={key}
            type="button"
            className={i === at ? 'on' : ''}
            aria-pressed={i === at}
            onClick={() => show(i)}
            onContextMenu={(e) =>
              openContextMenu(e, [
                { label: 'Duplicate page', onSelect: () => duplicatePage(i) },
                { kind: 'separator' },
                {
                  label: 'Delete page…',
                  danger: true,
                  disabled: pages.length === 1,
                  onSelect: () => void deletePage(i),
                },
              ])
            }
          >
            {p.name}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            setPages([...pages, { name: freeName(pages, 'Page', pages.length + 1), keys: {} }]);
            show(pages.length);
          }}
        >
          <Icon name="plus" size={12} />
          Page
        </button>
        <span className="spacer" />
        <Select
          ariaLabel="Stream Deck size"
          value={String(keys)}
          options={[
            ...DECKS.map((d) => ({ value: String(d.keys), label: d.name })),
            ...(DECKS.some((d) => d.keys === keys) ? [] : [{ value: String(keys), label: `${keys} keys` }]),
          ]}
          onChange={(v) => {
            setSize(Number(v));
            setKi(null);
          }}
        />
        <button
          type="button"
          disabled={!own.length}
          title={own.length ? undefined : 'These are the built-in pages'}
          onClick={() => void toBuiltIn()}
        >
          Use the built-in pages
        </button>
      </div>
      <span className="muted small">
        {own.length
          ? 'These pages are the same on every deck.'
          : 'These are the built-in pages for a deck of this size. Change a key to make them your own.'}
      </span>
      <div className="row" style={{ alignItems: 'flex-start', gap: 20 }}>
        <div className="col">
          <div className="row">
            <PageName
              key={`${at}:${page.name}`}
              name={page.name}
              problem={(name) => deckPageNameProblem(pages, at, name)}
              onRename={(name) => setPages(renameDeckPage(pages, at, name))}
            />
            <button
              type="button"
              className="small danger"
              disabled={pages.length === 1}
              title={pages.length === 1 ? 'A deck needs at least one page' : undefined}
              onClick={() => void deletePage(at)}
            >
              Delete page
            </button>
          </div>
          <div className="deck-grid" style={{ gridTemplateColumns: `repeat(${cols}, 72px)` }}>
            {Array.from({ length: keys }, (_, n) => n).map((i) => {
              const k = page.keys[String(i)];
              const f = face(k);
              return (
                <button
                  key={`key-${i}`}
                  type="button"
                  className={`deck-key${ki === i ? ' sel' : ''}`}
                  aria-label={`Key ${i + 1}: ${f.label || 'empty'}`}
                  aria-pressed={ki === i}
                  style={{ background: f.bg, color: f.fg }}
                  onClick={() => setKi(i)}
                  onContextMenu={(e) => {
                    setKi(i);
                    openContextMenu(e, [
                      {
                        label: 'Clear key',
                        danger: true,
                        disabled: !k,
                        onSelect: () => setKey(i, undefined),
                      },
                    ]);
                  }}
                >
                  {f.label}
                  {f.sub && <small>{f.sub}</small>}
                </button>
              );
            })}
          </div>
        </div>
        {ki !== null && (
          <KeyOptions
            key={ki}
            n={ki}
            k={cur}
            bg={face(cur).bg}
            pages={pages}
            onChange={(k) => setKey(ki, k)}
          />
        )}
      </div>
      <SaveBar
        of="surfaces"
        dirty={dirty}
        saving={saving}
        also={also}
        onSave={() => void save()}
        onRevert={() => {
          revert();
          show(0);
        }}
      />
    </div>
  );
}

/** A page's name; keys find their page by it, so it must be a name of its own. */
function PageName(props: {
  name: string;
  problem: (name: string) => string | undefined;
  onRename: (name: string) => void;
}) {
  const [text, setText] = useState(props.name);
  const problem = props.problem(text);
  return (
    <input
      aria-label="Name of the page"
      aria-invalid={!!problem}
      title={problem}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      onBlur={() => {
        if (text === props.name) return;
        if (!problem) return props.onRename(text.trim());
        toast(problem, 'warn');
        setText(props.name);
      }}
    />
  );
}

/** What the selected key does. */
function KeyOptions(props: {
  n: number;
  k: StreamDeckKey | undefined;
  /** The color the deck draws it in. */
  bg: string;
  pages: DeckPage[];
  onChange: (k: StreamDeckKey | undefined) => void;
}) {
  const { k, pages, onChange } = props;
  const mode = modeOf(k);
  const target = (k && pageTarget(k)) ?? 'next';
  return (
    <div className="prop-section col" style={{ width: 340, padding: 0 }}>
      <b>Key {props.n + 1}</b>
      <Select
        label="This key"
        value={mode}
        options={[
          { value: 'none', label: 'Does nothing' },
          { value: 'action', label: 'Does an action' },
          { value: 'section', label: 'Goes to a section of the live item' },
          { value: 'nextItem', label: 'Goes to an upcoming playlist item' },
          { value: 'page', label: 'Switches the page' },
        ]}
        onChange={(m) => {
          if (m === 'none') onChange(undefined);
          else if (m === 'action') onChange({ action: { id: 'next' }, color: k?.color });
          else if (m === 'page') onChange({ label: `${PAGE_KEY_PREFIX}next` });
          else onChange({ dynamic: m, dynamicIndex: 0, color: k?.color });
        }}
      />
      {mode === 'action' && k?.action && (
        <>
          <Select
            label="Action"
            value={k.action.id}
            options={ACTION_OPTIONS}
            onChange={(id: ActionId) => onChange({ ...k, label: undefined, action: { id } })}
          />
          <ActionArg caption action={k.action} onChange={(action) => onChange({ ...k, action })} />
          <TextField
            label="Label (optional)"
            value={k.label ?? ''}
            onChange={(label) => onChange({ ...k, label: label || undefined })}
          />
        </>
      )}
      {(mode === 'section' || mode === 'nextItem') && k && (
        <NumberField
          label={mode === 'section' ? 'Section number' : 'Items ahead'}
          min={1}
          max={MAX_AHEAD}
          value={(k.dynamicIndex ?? 0) + 1}
          onChange={(n) => onChange({ ...k, dynamicIndex: Math.round(n) - 1 })}
        />
      )}
      {mode === 'page' && k && (
        <Select
          label="Page"
          value={pages.find((p) => p.name.toLowerCase() === target.toLowerCase())?.name ?? target}
          options={[
            { value: 'next', label: 'Next page' },
            { value: 'prev', label: 'Previous page' },
            ...pages.map((p) => ({ value: p.name, label: p.name })),
          ]}
          onChange={(name) => onChange({ ...k, label: `${PAGE_KEY_PREFIX}${name}` })}
        />
      )}
      {k && mode !== 'page' && (
        <Field
          group
          label="Color"
          hint={mode === 'section' ? 'The section that is live is always yellow.' : undefined}
        >
          <div className="row" style={{ gap: 8 }}>
            <input
              type="color"
              aria-label="Color"
              value={props.bg}
              onChange={(e) => onChange({ ...k, color: e.target.value })}
            />
            <button
              type="button"
              className="small"
              disabled={!k.color}
              onClick={() => onChange({ ...k, color: undefined })}
            >
              Default
            </button>
          </div>
        </Field>
      )}
    </div>
  );
}
