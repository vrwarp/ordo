import type { BoothLevel, PersonAccess, TeamRow } from '@ordo/protocol';
import { type ReactNode, useId, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { QR_QUIET, qrMatrix, qrPath } from '../../lib/qr.ts';
import { toast } from '../../state/toasts.ts';
import { copyText } from '../auth/links.ts';
import { ADMIN_HINT, BOOTH_LEVELS, DECKS_HINT, found } from './words.ts';

/** One tick or choice, with a line below that says what it gives. */
export function Choice(props: {
  kind?: 'checkbox' | 'radio';
  name?: string;
  label: ReactNode;
  hint?: ReactNode;
  value: boolean;
  disabled?: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="people-choice">
      <input
        type={props.kind ?? 'checkbox'}
        name={props.name}
        checked={props.value}
        disabled={props.disabled}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <span>{props.label}</span>
      {props.hint && <span className="muted small">{props.hint}</span>}
    </label>
  );
}

/** What a person may open (design/32 §4.1). `fixedAdmin`: why the Admin tick cannot be changed. */
export function AccessFields(props: {
  value: PersonAccess;
  onChange: (v: PersonAccess) => void;
  fixedAdmin?: ReactNode;
}) {
  const { value, onChange } = props;
  const name = useId();
  return (
    <fieldset data-access-fields>
      <legend>Can open</legend>
      <Choice
        label="Decks"
        hint={DECKS_HINT}
        value={value.decks || value.admin}
        disabled={value.admin}
        onChange={(decks) => onChange({ ...value, decks })}
      />
      <div role="radiogroup" aria-label="Booth" className="col" style={{ gap: 8 }}>
        <span>Booth</span>
        <div className="people-indent">
          {BOOTH_LEVELS.map((l) => (
            <Choice
              key={l.value}
              kind="radio"
              name={name}
              label={l.label}
              hint={l.hint}
              value={value.booth === l.value}
              onChange={() => onChange({ ...value, booth: l.value satisfies BoothLevel })}
            />
          ))}
        </div>
      </div>
      <Choice
        label="Admin"
        hint={props.fixedAdmin ?? ADMIN_HINT}
        value={value.admin}
        disabled={!!props.fixedAdmin}
        onChange={(admin) => onChange({ ...value, admin })}
      />
    </fieldset>
  );
}

/** More than this many to pick from: a search field above them. */
const MANY = 10;

/** Ticks for people or teams. The ticked ones that a search hides stay ticked, and are counted. */
export function Picks(props: {
  label: string;
  find: string;
  items: readonly { id: string; name: string; note?: string }[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
  empty: ReactNode;
}) {
  const [q, setQ] = useState('');
  const { items, value } = props;
  const shown = items.filter((i) => found(q, i.name, i.note));
  return (
    <fieldset>
      <legend>
        {props.label}
        {value.length > 0 && <span className="muted small"> ({value.length})</span>}
      </legend>
      {!items.length && <span className="muted">{props.empty}</span>}
      {items.length > MANY && (
        <input
          type="search"
          className="people-find"
          aria-label={props.find}
          placeholder={props.find}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      )}
      {items.length > 0 && !shown.length && <span className="muted">Nobody found.</span>}
      <div className="people-picks">
        {shown.map((i) => (
          <label key={i.id} className="check" title={i.note}>
            <input
              type="checkbox"
              checked={value.includes(i.id)}
              onChange={(e) =>
                props.onChange(e.target.checked ? [...value, i.id] : value.filter((v) => v !== i.id))
              }
            />
            <span>{i.name}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function TeamPicks(props: {
  teams: readonly TeamRow[];
  value: readonly string[];
  onChange: (ids: string[]) => void;
}) {
  return (
    <Picks
      label="Teams"
      find="Find a team"
      items={props.teams}
      value={props.value}
      onChange={props.onChange}
      empty="There are no teams yet. You can make them on the Teams page."
    />
  );
}

/** The list could not be read: why, and the way to ask for it again. */
export function LoadFailed(props: { why: string; again: () => void }) {
  return (
    <div className="banner red row wrap" role="alert">
      <span className="grow">{props.why}</span>
      <button type="button" onClick={props.again}>
        Try again
      </button>
    </div>
  );
}

/** A text to pass on, with Copy; it can be selected where a browser does not let the page copy. */
export function CopyField(props: { label: string; text: string; onCopied?: () => void }) {
  return (
    <div className="people-link">
      <input
        readOnly
        aria-label={props.label}
        value={props.text}
        onFocus={(e) => e.currentTarget.select()}
        data-copy-field
      />
      <button
        type="button"
        onClick={() =>
          void copyText(props.text).then((ok) => {
            if (!ok) return toast('Select the text and copy it yourself.', 'warn');
            toast('Copied', 'ok');
            props.onCopied?.();
          })
        }
      >
        <Icon name="copy" /> Copy
      </button>
    </div>
  );
}

/** A QR code, dark on white with its quiet zone, whatever the look of the page. `label`: what it is, for a screen reader. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const m = qrMatrix(text);
  const size = m.length + 2 * QR_QUIET;
  return (
    <svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges" data-qr>
      <rect width={size} height={size} fill="#fff" />
      <path d={qrPath(m)} fill="#000" />
    </svg>
  );
}
