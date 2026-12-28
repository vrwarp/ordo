import { useRef, useState } from 'react';
import { controller } from '../../services/controller.ts';
import { useLive } from '../../state/live.ts';

const two = (n: number) => String(n).padStart(2, '0');
/** A name that sorts by time, so the last one on a stick is the one to open. */
const fileName = (d = new Date()) =>
  `Booth ${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.ordo`;

function download(file: Blob): string {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = fileName();
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return a.download;
}

const list = (names: readonly string[]) => names.map((n) => `“${n}”`).join(', ');

/** The weekend on a USB stick, and a spare laptop that opens it (design/42 step 6). */
export function WeekendFile() {
  const live = useLive((s) => s.state.mode === 'live');
  const [busy, setBusy] = useState<'save' | 'open'>();
  const [says, setSays] = useState<{ ok: boolean; text: string }>();
  const input = useRef<HTMLInputElement>(null);
  const run = async (what: 'save' | 'open', file?: File) => {
    const c = controller();
    if (!c) return;
    setBusy(what);
    setSays(undefined);
    const r = await c.weekend(file);
    setBusy(undefined);
    if (r.error) return setSays({ ok: false, text: r.error });
    if (r.file) {
      const name = download(r.file);
      return setSays({
        ok: !r.missing,
        text: `“${name}” is in Downloads. Copy it to a USB stick.${
          r.missing ? ` ${r.missing} files are not on this computer and not in it.` : ''
        }`,
      });
    }
    setSays({ ok: true, text: `This computer can go on with ${list(r.sessions ?? []) || 'it'}.` });
  };
  return (
    <section data-weekend-file style={{ marginTop: 16 }}>
      <h3>A copy for a spare laptop</h3>
      <p className="muted">
        One file with every session to come and everything changed here. A laptop that was made ready as well
        can go on from it.
      </p>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" data-weekend-save disabled={!!busy} onClick={() => void run('save')}>
          {busy === 'save' ? 'Saving…' : 'Save to a file'}
        </button>
        <button
          type="button"
          data-weekend-open
          disabled={!!busy || live}
          title={live ? 'After End service' : undefined}
          onClick={() => input.current?.click()}
        >
          {busy === 'open' ? 'Checking the file…' : 'Open a file…'}
        </button>
        <input
          ref={input}
          type="file"
          accept=".ordo"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void run('open', f);
          }}
        />
      </div>
      {says && (
        <p role="status" data-weekend-says={says.ok ? 'yes' : 'no'}>
          {says.text}
        </p>
      )}
    </section>
  );
}
