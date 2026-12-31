import {
  newId,
  type PartField,
  SERVICE_PART_KINDS,
  SERVICE_PARTS_MAX,
  type ServicePart,
  type ServicePartKind,
  servicePartsOf,
} from '@ordo/domain';
import { confirmDialog } from '../../components/Confirm.tsx';
import { PropertyRow, Select } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { PartFields } from '../../components/PartFields.tsx';
import { DragHandle, useSortable } from '../../components/Sortable.tsx';
import { moveItem } from '../../lib/arrangement.ts';
import { playlistsUsing, usersText } from '../../lib/mediaUse.ts';
import { kindWords } from '../../lib/triggers.ts';
import { useLibrary } from '../../state/library.ts';
import { SaveBar, useSettingsDraft } from './useSettingsDraft.tsx';

const KINDS = (Object.keys(SERVICE_PART_KINDS) as ServicePartKind[]).map((value) => ({
  value,
  label: SERVICE_PART_KINDS[value].name,
}));

/** The part without what was cleared, and without what its kind has not. */
function tidy(p: ServicePart): ServicePart {
  const fields: readonly string[] = SERVICE_PART_KINDS[p.kind].fields;
  const all: readonly PartField[] = ['presetId', 'stageLookId', 'minutes', 'musicId'];
  const out = { ...p };
  for (const f of all) if (out[f] === undefined || !fields.includes(f)) delete out[f];
  return out;
}

/** The sections of the church's services, set up once (design/47 §3). */
export function SectionsPage() {
  const { draft, setDraft, save, revert, saving, dirty } = useSettingsDraft('serviceParts');
  const playlists = useLibrary((s) => s.data.playlists);
  const parts = servicePartsOf(draft);
  const set = (next: ServicePart[]) => setDraft(next);
  const patch = (id: string, by: Partial<Record<keyof ServicePart, unknown>>) =>
    set(parts.map((p) => (p.id === id ? tidy({ ...p, ...by } as ServicePart) : p)));
  const sort = useSortable({
    group: 'sections',
    axis: 'y',
    onMove: (from, to) => set(moveItem([...parts], from, to)),
  });
  const remove = async (p: ServicePart) => {
    const users = playlistsUsing(p.id, playlists).map((x) => x.name || 'Untitled');
    if (
      users.length &&
      !(await confirmDialog(
        'Delete section',
        `“${p.name}” is used by ${usersText('playlist', users)}. Its headings stay there and do nothing any more. Delete it anyway?`,
        'Delete',
        true,
      ))
    )
      return;
    set(parts.filter((x) => x.id !== p.id));
  };
  const nameless = parts.some((p) => !p.name.trim());
  return (
    <div className="col" style={{ gap: 12, maxWidth: 720 }}>
      <h2>Sections</h2>
      <p className="muted" style={{ margin: 0 }}>
        The parts of your services. Set each up once, and a heading in a playlist does it as its first slide
        goes live. A playlist can say something else for its own service.
      </p>
      <div className="col" style={{ gap: 8 }} ref={sort.ref}>
        {parts.map((p, i) => (
          <div
            key={p.id}
            {...sort.item(i)}
            className={`col ${sort.cls(i)}`}
            data-service-part={p.id}
            role="group"
            aria-label={p.name || 'Section'}
            style={{
              gap: 6,
              padding: 10,
              border: '1px solid var(--line)',
              borderRadius: 4,
              background: 'var(--panel)',
            }}
          >
            <div className="row" style={{ gap: 8 }}>
              <DragHandle label="Drag to reorder" {...sort.handle(i)} />
              <input
                aria-label="Name"
                className="grow"
                maxLength={200}
                value={p.name}
                style={{ fontWeight: 600 }}
                onChange={(e) => patch(p.id, { name: e.target.value })}
              />
              <button
                type="button"
                className="small ghost danger icon-btn"
                aria-label={`Delete ${p.name}`}
                title="Delete"
                onClick={() => void remove(p)}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
            <PropertyRow label="Kind">
              <Select
                ariaLabel="Kind"
                value={p.kind}
                options={KINDS}
                onChange={(kind) => patch(p.id, { kind })}
              />
              <span className="muted small">{kindWords(p.kind)}</span>
            </PropertyRow>
            <PartFields kind={p.kind} value={p} disabled={false} onChange={(by) => patch(p.id, by)} />
          </div>
        ))}
      </div>
      <div>
        <button
          type="button"
          className="small"
          disabled={parts.length >= SERVICE_PARTS_MAX}
          onClick={() => set([...parts, { id: newId(), name: 'New section', kind: 'other' }])}
        >
          <Icon name="plus" size={11} />
          Section
        </button>
      </div>
      <SaveBar
        of="serviceParts"
        dirty={dirty}
        saving={saving}
        {...(nameless ? { problem: 'Give every section a name' } : {})}
        onSave={() => void save()}
        onRevert={revert}
      />
    </div>
  );
}
