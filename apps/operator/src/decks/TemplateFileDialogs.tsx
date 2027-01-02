import { useMemo, useState } from 'react';
import { Check } from '../components/fields.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { useLibrary } from '../state/library.ts';
import type { OpenAs } from './dialogs.ts';
import { asDeckFile } from './download.ts';
import { defaultWho, type ForWhom, whoChoices } from './templates.ts';

/** The fonts somebody at this church uploaded: whether another church may have them only they know (design/50 §7). */
export function FileFontsDialog(props: { id: string; fonts: readonly string[]; onClose: () => void }) {
  const { id, fonts, onClose } = props;
  const name = useLibrary((s) => s.data.presentations.find((p) => p.id === id)?.title) ?? '';
  const [out, setOut] = useState<ReadonlySet<string>>(new Set());
  const save = () => {
    onClose();
    void asDeckFile(id, out);
  };
  return (
    <Dialog
      title={`Save “${name}” as a file`}
      onClose={onClose}
      width={480}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={save}>
            Save file
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>
        Your church uploaded {fonts.length === 1 ? 'this font' : 'these fonts'}. Some licenses don’t let you
        pass a font on. Without one, the other church sees its words in a similar font.
      </p>
      <div className="col" style={{ gap: 6 }} data-file-fonts>
        {fonts.map((f) => (
          <Check
            key={f}
            label={`Put ${f} in the file`}
            value={!out.has(f)}
            onChange={(on) => {
              const next = new Set(out);
              if (on) next.delete(f);
              else next.add(f);
              setOut(next);
            }}
          />
        ))}
      </div>
    </Dialog>
  );
}

/** A file holds a template: whether it joins the church's, and for whom, or is a deck. */
export function OpenTemplateDialog(props: { title: string; onDone: (as: OpenAs | undefined) => void }) {
  const { title, onDone } = props;
  const choices = useMemo(whoChoices, []);
  const [who, setWho] = useState<ForWhom>(defaultWho);
  return (
    <Dialog
      title={`“${title}” is a template`}
      onClose={() => onDone(undefined)}
      width={520}
      footer={
        <>
          <button type="button" onClick={() => onDone({ as: 'deck' })}>
            Make a deck
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => onDone({ as: 'template', ...(choices.length ? { who } : {}) })}
          >
            Add to templates
          </button>
        </>
      }
    >
      <p style={{ marginTop: 0 }}>Add it to your church’s templates, or make one deck from it.</p>
      {choices.length > 0 && (
        <label className="field">
          <span>Who can use it</span>
          <select value={who} onChange={(e) => setWho(e.target.value as ForWhom)}>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </Dialog>
  );
}
