import { type ReactNode, useEffect, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { InstallApp } from '../../components/InstallApp.tsx';
import type { SessionReady } from '../../core/ready.ts';
import { readyLine, unsavedScreens } from '../../lib/readyLine.ts';
import { keepBible, useBibleHere } from '../../services/bibleHere.ts';
import { controller } from '../../services/controller.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { IpadsPart } from './IpadsPart.tsx';
import { WeekendFile } from './WeekendFile.tsx';
import './home.css';

const size = (b: number) =>
  b < 1024 ** 3 ? `${Math.max(1, Math.round(b / 1024 ** 2))} MB` : `${(b / 1024 ** 3).toFixed(1)} GB`;
const files = (n: number) => `${n} ${n === 1 ? 'file' : 'files'}`;

const says = (s: SessionReady): string =>
  s.state === 'ready'
    ? 'Ready'
    : s.state === 'stopped'
      ? (s.error ?? 'Cannot go live from this computer')
      : `${s.state === 'changed' ? 'Changed since: ' : ''}${files(s.missing)} to download`;

/** Before leaving: every session to come, and whether this computer can run it with nobody to ask (design/42 J1). */
export function ReadyDialog({ onClose }: { onClose: () => void }) {
  const ready = useLive((s) => s.ready);
  const connected = useLive((s) => s.hubConnected);
  const live = useLive((s) => s.state.mode === 'live');
  const [safe, setSafe] = useState<boolean>();
  const app = !!navigator.serviceWorker?.controller;
  useEffect(() => {
    controller()?.readyLook();
    void navigator.storage?.persisted?.().then(setSafe, () => undefined);
  }, []);
  const get = () => {
    // Asked for at a click: some browsers put the question to the person.
    void navigator.storage?.persist?.().then(setSafe, () => undefined);
    controller()?.readyGet();
    void keepBible();
  };
  const outputs = useLibrary((s) => s.data.settings.outputs);
  const saved = useLive((s) => s.screensSaved);
  const unsaved = unsavedScreens(outputs, saved);
  const bible = useBibleHere((s) => s.kept);
  const line = ready && readyLine(ready, unsaved);
  const busy = !!ready?.at;
  return (
    <Dialog
      title="Run without the hub"
      width={640}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="primary"
            data-ready-get
            disabled={!connected || live || busy || !ready}
            onClick={get}
          >
            {busy ? 'Getting ready…' : 'Get ready'}
          </button>
        </>
      }
    >
      <p className="muted" style={{ marginTop: 0 }}>
        Before you leave: every session to come, with its pictures, videos and fonts, on this computer.
        {live ? ' This waits for End service.' : ''}
      </p>
      <ul className="ready-list" data-ready-list>
        {!ready && <li className="muted">Checking…</li>}
        {ready?.sessions.map((s) => (
          <li key={s.id} data-session={s.name} data-state={ready.at === s.id ? 'getting' : s.state}>
            <span
              className={`dot sm ${s.state === 'ready' ? 'green' : s.state === 'stopped' ? 'red' : 'amber'}`}
            />
            <b className="ellipsis">{s.name}</b>
            <span className="muted">{ready.at === s.id ? 'Downloading…' : says(s)}</span>
          </li>
        ))}
        {ready?.sessions.length === 0 && <li className="muted">No session to come.</li>}
      </ul>
      <h3>This computer</h3>
      <ul className="ready-list" data-ready-computer>
        <Check
          ok={!!ready?.keeps}
          name="Library"
          yes="Kept on this computer"
          no="Not kept: sign in again with “Keep me signed in”, or it will not open without the hub"
        />
        <Check
          ok={app}
          name="Booth itself"
          yes="Opens without the hub"
          no="Not saved yet: reload this page once while the hub is there"
        />
        <Check
          ok={bible}
          name="Bible"
          yes="World English Bible, kept on this computer"
          no="Not kept yet: it is fetched while Booth is open and the hub is there"
        />
        <Check
          ok={!unsaved.length}
          name="Screens"
          yes="Open without the hub"
          no={`${unsaved.map((o) => o.name).join(', ')}: press Launch screens once while the hub is there`}
        />
        <Check
          ok={!!safe}
          name="Storage"
          yes={`Kept safe${ready?.free === undefined ? '' : `, ${size(ready.free)} free`}`}
          no="The browser may clear it when the disk is full. Install Booth as an app to keep it"
          act={<InstallApp label="Install" className="small" />}
        />
        {ready?.full && (
          <Check
            ok={false}
            name="Space"
            yes=""
            no={`${size(ready.bytes)} are needed and ${size(ready.free ?? 0)} are free. Nothing was downloaded`}
          />
        )}
      </ul>
      {line && (
        <p role="status" data-ready-line={line.ok ? 'yes' : 'no'}>
          <b>{line.text}</b>
        </p>
      )}
      <IpadsPart />
      <WeekendFile />
    </Dialog>
  );
}

function Check(p: { ok: boolean; name: string; yes: string; no: string; act?: ReactNode }) {
  return (
    <li data-check={p.name} data-state={p.ok ? 'ready' : 'missing'}>
      <span className={`dot sm ${p.ok ? 'green' : 'amber'}`} />
      <b>{p.name}</b>
      <span className="muted">{p.ok ? p.yes : p.no}</span>
      {!p.ok && p.act}
    </li>
  );
}
