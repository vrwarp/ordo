import { useEffect, useRef } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { DriveButton } from '../../components/DriveButton.tsx';
import { Icon } from '../../components/Icons.tsx';
import { JobProgress } from '../../components/JobProgress.tsx';
import { useHubCaps } from '../../lib/hubCaps.ts';
import { editHash } from '../route.ts';
import {
  clearPhoneImports,
  importOnPhone,
  type PhoneImport as Item,
  type PhonePlace,
  usePhoneImports,
} from './phoneImport.ts';

const SAYS: Record<Exclude<Item['phase'], 'failed'>, string> = {
  sending: 'Uploading. Keep this page open.',
  waiting: 'Waiting for the hub. During a service, some files wait until it is over.',
  reading: 'Importing…',
  done: 'Imported',
};

/** Import on a phone (design/28 §17.11): a file of the phone or of Google Drive becomes a new deck. */
export function PhoneImport({ to, onClose }: { to: PhonePlace; onClose: () => void }) {
  const items = usePhoneImports((s) => s.items);
  const caps = useHubCaps();
  const input = useRef<HTMLInputElement>(null);
  const pdf = caps?.pdf !== false;
  useEffect(() => {
    usePhoneImports.setState({ open: true });
    return () => {
      usePhoneImports.setState({ open: false });
      clearPhoneImports();
    };
  }, []);
  const take = (files: File[]) => void importOnPhone(files, to);
  return (
    <Dialog title="Import a deck" onClose={onClose}>
      <div className="ph-import" data-phone-import>
        <p className="muted">
          A PowerPoint{pdf ? ' or PDF' : ''} file becomes a new deck. For Google Slides, use Google Drive or a
          downloaded .pptx file.
        </p>
        <button type="button" className="primary" onClick={() => input.current?.click()}>
          <Icon name="upload" size={18} />
          Choose a file
        </button>
        <input
          ref={input}
          type="file"
          hidden
          aria-label="File to import"
          accept={`.pptx,.ppsx,.potx,.pptm${pdf ? ',.pdf' : ''}`}
          onChange={(e) => {
            const files = [...(e.target.files ?? [])];
            e.target.value = '';
            if (files.length) take(files);
          }}
        />
        <DriveButton several pdf={pdf} onFiles={take} />
        {items.map((x) => (
          <section key={x.key} className="card col" aria-label={x.title} data-phone-import-item={x.phase}>
            <b className="ellipsis">{x.title}</b>
            {x.phase === 'failed' ? (
              <div className="banner red small" role="alert">
                {x.error}
              </div>
            ) : (
              <>
                {x.phase !== 'done' && <JobProgress value={x.frac} label={`Importing ${x.title}`} />}
                <span className="muted small" role="status">
                  {SAYS[x.phase]}
                </span>
              </>
            )}
            {x.deckId && (
              <a className="btn primary" href={editHash(x.deckId)}>
                Open deck
              </a>
            )}
          </section>
        ))}
      </div>
    </Dialog>
  );
}
