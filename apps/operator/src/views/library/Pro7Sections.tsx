import {
  type PartField,
  SERVICE_PART_KINDS,
  type SectionsOffer,
  type ServicePart,
  type ServicePartKind,
  servicePartsOf,
  withOfferedParts,
  withOfferedSections,
} from '@ordo/domain';
import { useState } from 'react';
import { Check, PropertyRow, Select } from '../../components/fields.tsx';
import { PartFields } from '../../components/PartFields.tsx';
import { kindWords } from '../../lib/triggers.ts';
import { saveSettings, useLibrary } from '../../state/library.ts';
import { flushPlaylist, updatePlaylistDraft, usePlaylistOutbox } from '../../state/playlistOutbox.ts';
import { useSession } from '../../state/session.ts';
import { saveSettingsFields } from '../../state/settingsDrafts.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { navigate } from '../../useRoute.ts';

const KINDS = (Object.keys(SERVICE_PART_KINDS) as ServicePartKind[]).map((value) => ({
  value,
  label: SERVICE_PART_KINDS[value].name,
}));

/**
 * The headings of an imported service as sections, in place of ProPresenter's trigger slides (design/47 §8). Shown once
 * for all its playlists, to be put right and agreed to; until then every trigger slide is a custom trigger.
 */
export function Pro7SectionsCard({ offer }: { offer: SectionsOffer | undefined }) {
  const lib = useLibrary((s) => s.data);
  const drafts = usePlaylistOutbox((s) => s.entries);
  const operates = useSession((s) => s.me?.role === 'operate');
  const [changed, setChanged] = useState<Record<string, ServicePart>>({});
  const [kept, setKept] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  if (!offer) return null;
  const open = offer.playlists.flatMap((to) => {
    const stored = lib.playlists.find((p) => p.id === to.playlistId);
    const playlist = stored && (drafts[stored.id]?.draft ?? stored);
    return playlist && withOfferedSections(playlist, to) ? [{ playlist, to }] : [];
  });
  if (!open.length) return null;
  const parts = offer.parts.map((p) => changed[p.id] ?? p);
  const set = (p: ServicePart) => setChanged((c) => ({ ...c, [p.id]: p }));
  const presets = lib.settings.surfaces.midiPresets ?? [];
  const steps = offer.steps.flatMap((s) => {
    const preset = presets.find((p) => p.id === s.presetId);
    return preset && !preset.step ? [{ ...s, name: preset.name }] : [];
  });
  const dropped = open.reduce((n, o) => n + o.to.rows.filter((r) => !r.keep?.length).length, 0);

  const take = async () => {
    setBusy(true);
    try {
      const now = servicePartsOf(lib.settings.serviceParts);
      await saveSettings('serviceParts', withOfferedParts(now, parts), [...now]);
      const marks = new Map(steps.filter((s) => !kept.has(s.presetId)).map((s) => [s.presetId, s.step]));
      if (marks.size)
        await saveSettingsFields('surfaces', {
          midiPresets: presets.map((p) => (marks.has(p.id) ? { ...p, step: marks.get(p.id)! } : p)),
        });
      for (const { playlist, to } of open)
        updatePlaylistDraft(playlist, (p) => withOfferedSections(p, to) ?? p);
      const saved = await Promise.all(open.map(({ playlist }) => flushPlaylist(playlist.id)));
      if (saved.some((ok) => !ok)) toast('A playlist was not saved. Open it to see why.', 'error');
      else if (open.length === 1) navigate({ name: 'playlists', id: open[0]!.playlist.id });
      else toast('The sections are set up.', 'ok');
    } catch (e) {
      toast(`The sections were not set up: ${errorText(e)}`, 'error');
    }
    setBusy(false);
  };

  return (
    <div
      className="small col"
      style={{
        gap: 10,
        padding: 10,
        border: '1px solid var(--accent)',
        borderRadius: 4,
        background: 'var(--panel)',
      }}
      data-import-sections
    >
      <span>
        <b>Your headings can do what ProPresenter’s trigger slides did.</b> Each sets the lights, the stage
        and the timer once, with its first slide.
        {dropped > 0 &&
          ` ${dropped === 1 ? 'One trigger slide is' : `${dropped} trigger slides are`} then not needed any more.`}
      </span>
      {parts.map((p) => (
        <div
          key={p.id}
          className="col"
          role="group"
          aria-label={p.name}
          data-offered-section={p.id}
          style={{ gap: 5, padding: 8, border: '1px solid var(--line)', borderRadius: 4 }}
        >
          <PropertyRow label={<b>{p.name}</b>}>
            <Select
              ariaLabel="Kind"
              value={p.kind}
              disabled={!operates}
              options={KINDS}
              onChange={(kind) => set({ ...p, kind })}
            />
            <span className="muted">{kindWords(p.kind)}</span>
          </PropertyRow>
          <PartFields
            kind={p.kind}
            value={p}
            disabled={!operates}
            onChange={(by) => {
              const next: Partial<Record<PartField, unknown>> & Record<string, unknown> = { ...p, ...by };
              for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k];
              set(next as unknown as ServicePart);
            }}
          />
        </div>
      ))}
      {steps.map((s) => (
        <Check
          key={s.presetId}
          label={`“${s.name}” moves the lights ${s.step === 'next' ? 'one scene on' : 'one scene back'}, so it is sent once for each section`}
          value={!kept.has(s.presetId)}
          disabled={!operates}
          onChange={(on) =>
            setKept((k) => {
              const next = new Set(k);
              if (on) next.delete(s.presetId);
              else next.add(s.presetId);
              return next;
            })
          }
        />
      ))}
      {operates ? (
        <button
          type="button"
          className="small primary"
          style={{ alignSelf: 'flex-start' }}
          disabled={busy}
          onClick={() => void take()}
        >
          {open.length === 1 ? 'Set up these sections' : `Set up these sections in ${open.length} playlists`}
        </button>
      ) : (
        <span className="muted">Somebody with the booth’s PIN for operators can set these up.</span>
      )}
    </div>
  );
}
