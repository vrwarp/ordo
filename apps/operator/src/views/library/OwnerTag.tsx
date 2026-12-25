import type { ItemAccess } from '@ordo/protocol';
import { Icon } from '../../components/Icons.tsx';
import { mayEdit } from '../../lib/access.ts';

/** Whose deck this is, on a deck a person shares with Booth; nothing on the church's own (design/34 §4.4). */
export function OwnerTag({ access }: { access: ItemAccess }) {
  const { owner } = access;
  const view = !mayEdit(access);
  if (!owner && !view) return null;
  const name = owner?.name || 'Someone';
  return (
    <>
      {owner && (
        <span
          className="tag owner-tag"
          data-owner
          title={
            access.mine
              ? 'Your deck. You share it with Booth.'
              : `This deck belongs to ${name}, who shares it with Booth.`
          }
        >
          <Icon name="user" size={10} />
          <span>{name}</span>
        </span>
      )}
      {view && (
        <span className="tag" data-view-only title="Booth can use this deck, but not change it.">
          view only
        </span>
      )}
    </>
  );
}

/** The same as words, for a list too narrow for tags: "Maria Santos · view only"; empty for the church's own. */
export function ownerText(access: ItemAccess): string {
  const { owner } = access;
  return [owner && (owner.name || 'Someone'), !mayEdit(access) && 'view only'].filter(Boolean).join(' · ');
}

/** `ownerText` under a name. */
export function OwnerLine({ access }: { access: ItemAccess }) {
  const text = ownerText(access);
  if (!text) return null;
  return (
    <span className="muted ellipsis" style={{ fontSize: 10.5, lineHeight: 1.2 }} title={text} data-owner>
      {text}
    </span>
  );
}
