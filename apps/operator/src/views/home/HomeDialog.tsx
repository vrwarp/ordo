import { Dialog } from '../../components/Dialog.tsx';
import type { ClashSide } from '../../core/clash.ts';
import type { WaitingItem } from '../../core/waiting.ts';
import { isWork } from '../../lib/isWork.ts';
import { useMediaLookup } from '../../hooks.ts';
import { controller } from '../../services/controller.ts';
import { useLive } from '../../state/live.ts';
import { SlideThumb } from '../live/SlideThumb.tsx';
import { WeekendFile } from './WeekendFile.tsx';
import './home.css';

const NOT_LIVE = { live: false, armed: false };
const time = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

const NOUN = { presentation: 'Presentation', playlist: 'Playlist', media: 'Picture or video', font: 'Font' };
const whatOf = (w: WaitingItem): string =>
  w.kind === 'fixes'
    ? 'Changed during a service'
    : w.kind === 'ended'
      ? 'Service ended here'
      : w.kind === 'record'
        ? 'What was shown, for Past services'
        : `${NOUN[w.what ?? 'presentation']}, ${w.isNew ? 'new' : 'changed'}`;

/** What was done here while the hub was away: what waits, what somebody has to decide, and what the hub has by now. */
export function HomeDialog({ onClose }: { onClose: () => void }) {
  const list = useLive((s) => s.changes);
  const connected = useLive((s) => s.hubConnected);
  const live = useLive((s) => s.state.mode === 'live');
  const asks = list.filter((w) => w.state === 'left-out');
  const waits = list.filter((w) => w.state === 'waiting');
  const done = list.filter((w) => w.state === 'confirmed' && isWork(w));
  const places = asks.reduce((n, w) => n + Math.max(1, w.clashes?.length ?? 1), 0);
  const left = done.filter((w) => w.let).length;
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
      {asks[0] && <Clash key={asks[0].id + (asks[0].clashes?.length ?? 0)} w={asks[0]} more={places - 1} />}
      {!waits.length && !asks.length && done.length > 0 && (
        <p role="status" data-home-summary>
          <b>
            {done.length} {done.length === 1 ? 'change' : 'changes'} went to the hub
            {left ? `; at ${left} the hub kept its own` : ''}. Nothing here is still needed: this computer can
            be cleared.
          </b>
        </p>
      )}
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
            <span className="muted">
              {whatOf(w)}
              {w.let ? '; the hub kept its own' : ''}
            </span>
            <span className="muted">{time(w.at)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One place where both changed the same: they are side by side, and one press takes ours. */
function Clash({ w, more }: { w: WaitingItem; more: number }) {
  const at = w.clashes?.[0];
  const decide = (c: 'ours' | 'theirs') => controller()?.decideWaiting(w.id, c, at?.key);
  const words =
    w.why === 'gone'
      ? 'It was deleted at church while this computer was away.'
      : w.why === 'refused'
        ? `The hub did not take it: ${w.said?.[0] ?? 'no reason given.'}`
        : at
          ? `${at.what}.`
          : (w.said?.[0] ?? 'Somebody else changed these words while this computer was away.');
  const [keep, take] =
    w.why === 'gone'
      ? ['Leave it deleted', 'Put it back']
      : w.why === 'refused'
        ? ['Leave it out', 'Send it again']
        : ['Keep theirs', 'Use ours'];
  return (
    <section className="changes-clash" data-clash={w.title}>
      <div className="row">
        <h3 className="grow">{w.title}</h3>
        {more > 0 && (
          <span className="muted small" data-clash-more={more}>
            {more} more after this
          </span>
        )}
      </div>
      <p className="muted">{words}</p>
      <div className="changes-pair">
        <div data-side="theirs">
          <span className="muted">At church now</span>
          {at && <Side of={at.theirs} />}
          {w.left?.flatMap((d) => d.texts.map((t) => <pre key={t.slideId + t.objectId}>{t.theirs}</pre>))}
          {w.why === 'gone' && <p className="muted">Not there</p>}
          <button type="button" onClick={() => decide('theirs')}>
            {keep}
          </button>
        </div>
        <div data-side="ours">
          <span className="muted">From this computer</span>
          {at && <Side of={at.ours} />}
          {w.left?.flatMap((d) => d.texts.map((t) => <pre key={t.slideId + t.objectId}>{t.ours}</pre>))}
          <button type="button" onClick={() => decide('ours')}>
            {take}
          </button>
        </div>
      </div>
    </section>
  );
}

/** What one side has there: the slide as it looks, or in words. */
function Side({ of }: { of: ClashSide }) {
  const media = useMediaLookup();
  if (of.slide)
    return (
      <SlideThumb
        slide={of.slide}
        bgMediaId={of.slide.backgroundMediaId}
        media={media}
        isSong={false}
        label={of.text?.split('\n')[0] ?? ''}
        marks={NOT_LIVE}
        width={270}
      />
    );
  return of.text ? <pre>{of.text}</pre> : <p className="muted">Not there</p>;
}
