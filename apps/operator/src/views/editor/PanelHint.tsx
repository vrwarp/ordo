import { type ReactNode, useRef, useState } from 'react';
import { Icon } from '../../components/Icons.tsx';
import { InsertPopover } from './InsertPopover.tsx';

/**
 * A warning in the panel that comes and goes while somebody works in it: two or three words at the end of a line that is
 * there anyway, so nothing under them moves. Pressing them opens the whole sentence, and what helps, over the panel.
 * Without `text` there is nothing to warn of.
 */
export function PanelHint(props: { text?: string; short: string; children?: ReactNode }) {
  const { text, short, children } = props;
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  if (!text && open) setOpen(false);
  return (
    <span className="panel-hint-at" role="status">
      {text && (
        <button
          ref={anchor}
          type="button"
          className="panel-hint"
          title={text}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <Icon name="warning" size={14} />
          {short}
        </button>
      )}
      <InsertPopover
        anchor={anchor}
        open={open && !!text}
        onClose={() => setOpen(false)}
        label={short}
        width={260}
      >
        <div className="panel-hint-say small">
          <span>{text}</span>
          {children}
        </div>
      </InsertPopover>
    </span>
  );
}
