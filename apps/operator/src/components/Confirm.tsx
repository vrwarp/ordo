import { useState } from 'react';
import { create } from 'zustand';
import { Dialog } from './Dialog.tsx';

export type ChoiceOption<T extends string = string> = {
  value: T;
  label: string;
  tone?: 'primary' | 'danger' | 'default';
  disabled?: boolean;
  autoFocus?: boolean;
};

type Ask = {
  /** One dialog straight after another is a new dialog: its own text and its own focus. */
  id: number;
  title: string;
  text: string;
  choices: ChoiceOption[];
  cancelValue?: string;
  width?: number;
  /** Asks for one line of text; the answer goes with the choice. */
  input?: { label: string; initial: string };
  resolve: (v: string, text: string) => void;
};

let asks = 0;
const useConfirm = create<{ ask?: Ask }>(() => ({}));

/** Promise-based confirm dialog. */
export function confirmDialog(title: string, text: string, ok = 'OK', danger = false): Promise<boolean> {
  return new Promise((resolve) =>
    useConfirm.setState({
      ask: {
        id: ++asks,
        title,
        text,
        cancelValue: 'cancel',
        choices: [
          { value: 'cancel', label: 'Cancel' },
          { value: 'ok', label: ok, tone: danger ? 'danger' : 'primary', autoFocus: true },
        ],
        resolve: (v) => resolve(v === 'ok'),
      },
    }),
  );
}

/**
 * Promise-based multi-action choice dialog (e.g. Save / Discard / Keep draft / Cancel).
 * When `cancelValue` is omitted, Escape and clicking outside do not dismiss the dialog.
 */
export function choiceDialog<T extends string>(opts: {
  title: string;
  text: string;
  choices: ChoiceOption<T>[];
  cancelValue?: T;
  width?: number;
}): Promise<T> {
  return new Promise((resolve) =>
    useConfirm.setState({
      ask: {
        id: ++asks,
        title: opts.title,
        text: opts.text,
        choices: opts.choices,
        cancelValue: opts.cancelValue,
        width: opts.width,
        resolve: (v) => resolve(v as T),
      },
    }),
  );
}

/** Ask for a name. Undefined when cancelled; an empty field cannot be confirmed. */
export function promptDialog(opts: {
  title: string;
  label: string;
  initial: string;
  ok: string;
}): Promise<string | undefined> {
  return new Promise((resolve) =>
    useConfirm.setState({
      ask: {
        id: ++asks,
        title: opts.title,
        text: '',
        input: { label: opts.label, initial: opts.initial },
        cancelValue: 'cancel',
        choices: [
          { value: 'cancel', label: 'Cancel' },
          { value: 'ok', label: opts.ok, tone: 'primary' },
        ],
        resolve: (v, text) => resolve(v === 'ok' ? text.trim() : undefined),
      },
    }),
  );
}

export function ConfirmHost() {
  const ask = useConfirm((s) => s.ask);
  return ask ? <AskDialog key={ask.id} ask={ask} /> : null;
}

function AskDialog({ ask }: { ask: Ask }) {
  const [text, setText] = useState(ask.input?.initial ?? '');
  const empty = !!ask.input && !text.trim();
  const done = (v: string) => {
    useConfirm.setState({ ask: undefined });
    ask.resolve(v, text);
  };
  return (
    <Dialog
      title={ask.title}
      width={ask.width}
      onClose={ask.cancelValue !== undefined ? () => done(ask.cancelValue!) : undefined}
      footer={ask.choices.map((c) => (
        <button
          key={c.value}
          type="button"
          className={c.tone === 'danger' ? 'danger' : c.tone === 'primary' ? 'primary' : undefined}
          disabled={c.disabled || (empty && c.value !== ask.cancelValue)}
          autoFocus={c.autoFocus}
          onClick={() => done(c.value)}
        >
          {c.label}
        </button>
      ))}
    >
      {ask.input ? (
        <label className="col" style={{ gap: 4 }}>
          <span className="small muted">{ask.input.label}</span>
          <input
            autoFocus
            value={text}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !empty && done('ok')}
          />
        </label>
      ) : (
        <p style={{ whiteSpace: 'pre-line', margin: 0 }}>{ask.text}</p>
      )}
    </Dialog>
  );
}
