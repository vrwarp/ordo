import { api } from '@ordo/client';
import { isTemplate, type NewItemAccess, type NewItemSettings } from '@ordo/domain';
import { useState } from 'react';
import { takeSettings, useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';

const WORDS: Record<keyof NewItemSettings, Record<NewItemAccess, string>> = {
  templates: {
    edit: 'Everyone in Decks can use and edit them',
    view: 'Everyone in Decks can use them',
    mine: 'Only the person who made them',
  },
  decks: {
    edit: 'Everyone in Decks can edit them',
    view: 'Everyone in Decks can view them',
    mine: 'Only the person who made them',
  },
};

/** "Who can open what people make" (design/50 §6), for an admin of a hub with accounts: in Booth's settings, and in Decks. */
export function NewItemsSection() {
  const me = useSession((s) => s.me);
  const now = useLibrary((s) => s.data.settings.newItems) ?? { templates: 'mine', decks: 'mine' };
  const templates = useLibrary((s) => s.data.presentations.filter((p) => isTemplate(p)).length);
  const [busy, setBusy] = useState(false);
  if (!me?.accounts || !me.person?.admin) return null;
  const save = async (patch: Partial<NewItemSettings>) => {
    setBusy(true);
    try {
      const value = { ...now, ...patch };
      await api('/new-items', { method: 'PUT', json: value });
      takeSettings('newItems', value);
      const stay =
        'decks' in patch
          ? 'Decks that exist stay as they are.'
          : templates
            ? `${templates === 1 ? 'The template you have stays' : `The ${templates} templates you have stay`} as ${templates === 1 ? 'it is' : 'they are'}.`
            : '';
      toast(`Saved for what is made from now on. ${stay}`.trim(), 'ok', 8000);
    } catch (e) {
      toast(errorText(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const row = (key: keyof NewItemSettings, label: string) => (
    <label className="field">
      <span>{label}</span>
      <select
        value={now[key]}
        disabled={busy}
        onChange={(e) => void save({ [key]: e.target.value as NewItemAccess })}
      >
        {(['edit', 'view', 'mine'] as const).map((v) => (
          <option key={v} value={v}>
            {WORDS[key][v]}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="col" style={{ gap: 10, maxWidth: 560 }} data-section="new-items">
      <h3 style={{ margin: 0 }}>Who can open what people make</h3>
      <span className="muted small">
        This is how a new template or deck starts. Whoever makes it can choose otherwise, and what is made in
        a team or a shared folder follows that place. Nothing that exists changes, and “Make a copy” always
        makes a private deck.
      </span>
      {row('templates', 'New templates')}
      {row('decks', 'New decks')}
    </section>
  );
}
