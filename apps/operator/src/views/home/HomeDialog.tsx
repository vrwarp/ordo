import { Dialog } from '../../components/Dialog.tsx';
import type { WaitingItem } from '../../core/waiting.ts';
import { controller } from '../../services/controller.ts';
import { useLive } from '../../state/live.ts';
import { WeekendFile } from './WeekendFile.tsx';
import './home.css';

const time = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

const NOUN = { presentation: 'Presentation', playlist: 'Playlist', media: 'Picture or video' };
const whatOf = (w: WaitingItem): string =>
  w.kind === 'fixes'
    ? 'Changed during a service'
    : w.kind === 'ended'
      ? 'Service ended here'
      : `${NOUN[w.what ?? 'presentation']}, ${w.isNew ? 'new' : 'changed'}`;

/** What was done here while the hub was away: what waits, what somebody has to decide, and what the hub has by now. */
export function HomeDialog({ onClose }: { onClose: () => void }) {
  const list = useLive((s) => s.changes);
  const connected = useLive((s) => s.hubConnected);
  const live = useLive((s) => s.state.mode === 'live');
  const asks = list.filter((w) => w.state === 'left-out');
  const waits = list.filter((w) => w.state === 'waiting');
  const done = list.filter((w) => w.state === 'confirmed');
  return (
    <Dialog
      title="Changes for the hub"
      width={640}
      onClose={onClose}
      footer={
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        {waits.length
          ? !connected
            ? 'They are kept on this computer and sent when the hub is back.'
            : live
              ? 'They are sent after End service.'
              : 'They are being sent.'
          : asks.length
            ? 'The hub has everything else.'
            : 'The hub has everything that was done here.'}
      </p>
      {asks.map((w) => (
        <Clash key={w.id} w={w} />
      ))}
      <List title="Waiting" of={waits} />
      <List title="Sent" of={done} />
      {waits.length > 0 && !connected && <WeekendFile />}
    </Dialog>
  );
}

function List({ title, of }: { title: string; of: readonly WaitingItem[] }) {
  if (!of.length) return null;
  return (
    <section className="changes-list">
      <h3>{title}</h3>
      <ul data-changes-list={title}>
        {of.map((w) => (
          <li key={w.id}>
            <b className="ellipsis">{w.title || 'Untitled'}</b>
            <span className="muted">{whatOf(w)}</span>
            <span className="muted">{time(w.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Both changed the same words: they are side by side, and one press takes ours. */
function Clash({ w }: { w: WaitingItem }) {
  const decide = (c: 'ours' | 'theirs') => controller()?.decideWaiting(w.id, c);
  return (
    <section className="changes-clash" data-clash={w.title}>
      <h3>{w.title}</h3>
      <p className="muted">Somebody else changed these words while this computer was away.</p>
      <div className="changes-pair">
        <div>
          <span className="muted">In the library</span>
          {w.left?.flatMap((d) => d.texts.map((t) => <pre key={t.slideId + t.objectId}>{t.theirs}</pre>))}
          <button type="button" onClick={() => decide('theirs')}>
            Keep theirs
          </button>
        </div>
        <div>
          <span className="muted">From this computer</span>
          {w.left?.flatMap((d) => d.texts.map((t) => <pre key={t.slideId + t.objectId}>{t.ours}</pre>))}
          <button type="button" onClick={() => decide('ours')}>
            Use ours
          </button>
        </div>
      </div>
    </section>
  );
}
