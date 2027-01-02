import type { Presentation } from '@ordo/domain';
import { useEffect, useState } from 'react';
import { upsertLocal, useLibrary } from '../../state/library.ts';
import { useSession } from '../../state/session.ts';
import { errorText, toast } from '../../state/toasts.ts';
import { openDeckFile, saveDeckFile } from '../deckFile.ts';
import {
  clearGuestData,
  GUEST_FILES_CACHE,
  listGuestDecks,
  loadGuestDoc,
  readGuestFile,
  removeGuestDecks,
} from './store.ts';

const DISMISSED_KEY = 'ordo.decks.claimDismissed';

/**
 * Bridge B2 (Account Claim): when a user signs in with a personal account on a browser that has
 * local Guest Decks saved in `ordo-guest-decks`, offers to import selected decks into their account
 * through the hub's normal `.ordo` upload/validation pipeline.
 *
 * Shared-PIN safety: never auto-prompts on a shared PIN session when accounts are enabled (since
 * `makerOf` would assign claimed decks to Booth and Everyone).
 */
export function ClaimDialog() {
  const me = useSession((s) => s.me);
  const loaded = useLibrary((s) => s.loaded);
  const [decks, setDecks] = useState<Presentation[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');

  // Never auto-claim into Booth/Everyone on a shared PIN session when accounts are on.
  const mayClaim = loaded && (!me?.accounts || !!me.person);

  useEffect(() => {
    if (!mayClaim) return;
    try {
      if (sessionStorage.getItem(DISMISSED_KEY) === '1') return;
    } catch {
      /* ignore */
    }
    let alive = true;
    void listGuestDecks().then((list) => {
      if (alive && list.length > 0) {
        setDecks(list);
        // Unchecked by default on shared computers so a user never accidentally imports a stranger's deck.
        setSelected(new Set());
      }
    });
    return () => {
      alive = false;
    };
  }, [mayClaim]);

  if (!decks.length) return null;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const dismiss = () => {
    try {
      sessionStorage.setItem(DISMISSED_KEY, '1');
    } catch {
      /* ignore */
    }
    setDecks([]);
  };

  const importSelected = async () => {
    const chosen = decks.filter((d) => selected.has(d.id));
    if (!chosen.length) return;
    setBusy(true);
    const importedIds: string[] = [];
    try {
      const doc = await loadGuestDoc();
      const mediaById = new Map(doc.media.map((m) => [m.id, m]));
      const lookup = (id: string) => mediaById.get(id);
      for (let i = 0; i < chosen.length; i++) {
        const d = chosen[i]!;
        setStatus(`Importing “${d.title}” (${i + 1} of ${chosen.length})…`);
        const packed = await saveDeckFile(d, lookup, doc.fonts, () => undefined, {
          readFile: readGuestFile,
          cacheName: GUEST_FILES_CACHE,
          guest: true,
        });
        const imported = await openDeckFile(
          packed.file,
          useLibrary.getState().data.fonts,
          () => undefined,
          undefined,
          async () => false,
          false,
          undefined,
          // A guest's deck is theirs, whatever the church's default is (design/50 §6).
          { who: 'mine' },
        );
        upsertLocal('presentations', imported.deck);
        importedIds.push(d.id);
      }
      await removeGuestDecks(importedIds);
      toast(
        `Imported ${importedIds.length} guest ${importedIds.length === 1 ? 'deck' : 'decks'} into My decks.`,
        'ok',
      );
      const left = decks.filter((d) => !importedIds.includes(d.id));
      if (left.length === 0) dismiss();
      else {
        setDecks(left);
        setSelected(new Set());
      }
    } catch (e) {
      // What did come in is not offered again, or trying once more would make it twice.
      if (importedIds.length) {
        await removeGuestDecks(importedIds);
        setDecks(decks.filter((d) => !importedIds.includes(d.id)));
        setSelected(new Set(chosen.map((d) => d.id).filter((id) => !importedIds.includes(id))));
      }
      toast(`Could not import guest deck: ${errorText(e)}`, 'error', 8000);
    } finally {
      setBusy(false);
      setStatus('');
    }
  };

  const deleteAll = async () => {
    setBusy(true);
    try {
      await clearGuestData();
      toast('Local guest decks deleted from this browser.', 'ok');
      dismiss();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="claim-guest-title"
      data-claim-dialog
      style={{
        position: 'fixed',
        inset: 0,
        display: 'grid',
        placeItems: 'center',
        background: 'rgba(15, 23, 42, 0.45)',
        zIndex: 1000,
        padding: 20,
      }}
    >
      <div className="card col" style={{ maxWidth: 460, width: '92vw', gap: 12, padding: 20 }}>
        <h3 id="claim-guest-title" style={{ margin: 0 }}>
          Guest decks found on this browser
        </h3>
        <p className="muted small" style={{ margin: 0 }}>
          These decks were saved on this browser without signing in. Only import decks you recognize—they will
          be added as private decks in your account.
        </p>
        <div className="col" style={{ gap: 6, maxHeight: 220, overflowY: 'auto' }}>
          {decks.map((d) => (
            <label key={d.id} className="check" style={{ padding: '4px 0' }}>
              <input
                type="checkbox"
                checked={selected.has(d.id)}
                disabled={busy}
                onChange={() => toggle(d.id)}
              />
              <span>
                <b>{d.title}</b>{' '}
                <span className="muted small">
                  ({d.sections.reduce((n, s) => n + s.slides.length, 0)} slides)
                </span>
              </span>
            </label>
          ))}
        </div>
        {status && (
          <span className="muted small" role="status">
            {status}
          </span>
        )}
        <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <button type="button" className="danger small" disabled={busy} onClick={() => void deleteAll()}>
            Delete local guest decks
          </button>
          <button type="button" className="ghost small" disabled={busy} onClick={dismiss}>
            Keep on this computer only
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || selected.size === 0}
            onClick={() => void importSelected()}
            data-claim-import
          >
            {busy ? 'Importing…' : `Import selected (${selected.size})`}
          </button>
        </div>
      </div>
    </div>
  );
}
