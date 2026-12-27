import { useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { moveItem } from '../../lib/arrangement.ts';
import { SaveBar, useOtherSurfacePages, useSettingsDraft } from './useSettingsDraft.tsx';

/** The ready-made stage messages, in the order keys, Stream Deck and MIDI count them. */
export function MessagesPage() {
  const { draft, setDraft, save, revert, saving, dirty } = useSettingsDraft('surfaces', 'messages');
  const also = useOtherSurfacePages('messages');
  const [text, setText] = useState('');
  const list = draft.messagePresets;
  const set = (messagePresets: string[]) => setDraft((prev) => ({ ...prev, messagePresets }));
  const move = (from: number, to: number) => set(moveItem(list, from, to));
  const sort = useSortable({ group: 'messages', axis: 'y', onMove: move });
  const add = () => {
    if (!text.trim()) return;
    set([...list, text.trim()]);
    setText('');
  };
  return (
    <div className="col" style={{ gap: 12, maxWidth: 600 }}>
      <h2>Stage messages</h2>
      <p className="muted" style={{ margin: 0 }}>
        Saved messages for the stage. Keys, the Stream Deck and MIDI send them by their number.
      </p>
      <div className="col" style={{ gap: 6 }} ref={sort.ref}>
        {list.map((m, i) => (
          <div
            // biome-ignore lint/suspicious/noArrayIndexKey: the texts have no ids and may repeat
            key={i}
            {...sort.item(i)}
            className={`row ${sort.cls(i)}`}
            onContextMenu={(e) =>
              openContextMenu(e, [
                { label: 'Move up', disabled: i === 0, onSelect: () => move(i, i - 1) },
                { label: 'Move down', disabled: i >= list.length - 1, onSelect: () => move(i, i + 1) },
                {
                  label: 'Duplicate',
                  onSelect: () => set([...list.slice(0, i + 1), m, ...list.slice(i + 1)]),
                },
                { kind: 'separator' },
                { label: 'Remove', danger: true, onSelect: () => set(list.filter((_, k) => k !== i)) },
              ])
            }
          >
            <DragHandle label="Drag to reorder" {...sort.handle(i)} />
            <span className="muted" style={{ width: 20 }}>
              {i + 1}
            </span>
            <input
              className="grow"
              aria-label={`Message ${i + 1}`}
              value={m}
              onChange={(e) => set(list.map((x, k) => (k === i ? e.target.value : x)))}
            />
            <button
              type="button"
              className="small ghost"
              title="Remove"
              aria-label={`Remove message ${i + 1}`}
              onClick={() => set(list.filter((_, k) => k !== i))}
            >
              <Icon name="close" size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="row">
        <input
          className="grow"
          aria-label="New message"
          placeholder="New message"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button type="button" disabled={!text.trim()} onClick={add}>
          Add
        </button>
      </div>
      <SaveBar
        of="surfaces"
        dirty={dirty}
        saving={saving}
        also={also}
        onSave={() => {
          // An emptied row is a removed one.
          set(list.map((m) => m.trim()).filter(Boolean));
          void save();
        }}
        onRevert={revert}
      />
    </div>
  );
}
