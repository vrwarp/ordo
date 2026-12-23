import { api } from '@ordo/client';
import type { Job } from '@ordo/protocol';
import { useState } from 'react';
import type { MissingFamily } from '../../lib/pptxImport.ts';
import { useJob } from '../../services/jobs.ts';
import { useLibrary } from '../../state/library.ts';
import { capOf, useSession } from '../../state/session.ts';
import { errorText } from '../../state/toasts.ts';
import { MissingFonts } from './PptxImportCard.tsx';

/** Where a family of the card stands: to add, on its way from Google Fonts, or on the hub. */
export type FontAdding = 'missing' | 'downloading' | 'added';

/**
 * A ProPresenter import's missing fonts on its card: the PowerPoint card's upload offer, and a download for the
 * families Google Fonts has. Nothing is downloaded without the click. The slides keep their font's name, so a
 * font added later is used without importing again. `more`: families only the log names.
 */
export function Pro7MissingFonts({ fonts, more = 0 }: { fonts: readonly MissingFamily[]; more?: number }) {
  // Adding a font takes full access (the hub refuses a view session's `/fonts/google`).
  const mayAdd = useSession((s) => capOf(s.me) === 'full');
  const google = new Map(fonts.map((f) => [f.family, f.google]));
  return (
    <MissingFonts
      families={fonts.map((f) => f.family)}
      more={more}
      row={(family) => <FamilyRow family={family} google={mayAdd ? google.get(family) : undefined} />}
    />
  );
}

function FamilyRow({ family, google }: { family: string; google?: string }) {
  const installed = useLibrary((s) =>
    s.data.fonts.some((f) => !f.scope && f.family.toLowerCase() === family.toLowerCase()),
  );
  const [jobId, setJobId] = useState<string>();
  const [asking, setAsking] = useState(false);
  const [refused, setRefused] = useState<string>();
  const followed = useJob(jobId);
  // The hook keeps the last job it heard until the next one answers: a retry never shows the old failure.
  const job = followed?.id === jobId ? followed : undefined;
  const failed = job?.state === 'failed';
  const download = async () => {
    setAsking(true);
    setJobId(undefined);
    setRefused(undefined);
    try {
      setJobId((await api<Job>('/fonts/google', { method: 'POST', json: { family: google } })).id);
    } catch (e) {
      setRefused(errorText(e));
    } finally {
      setAsking(false);
    }
  };
  return (
    <FamilyRowView
      family={family}
      state={
        installed || job?.state === 'done'
          ? 'added'
          : asking || (jobId && !failed)
            ? 'downloading'
            : 'missing'
      }
      error={refused ?? (failed && !asking ? (job.error ?? 'unknown error') : undefined)}
      onDownload={google ? () => void download() : undefined}
    />
  );
}

export function FamilyRowView(props: {
  family: string;
  state: FontAdding;
  error?: string;
  /** Absent: Google Fonts does not have the family, or this session may not add fonts. */
  onDownload?: () => void;
}) {
  const { family, state } = props;
  return (
    <>
      <span role="status">
        {state === 'added' ? `${family} is on the hub now.` : `Upload ${family} for exact line breaks.`}
      </span>
      {props.onDownload && state !== 'added' && (
        <>
          {' '}
          <button
            type="button"
            className="small"
            disabled={state === 'downloading'}
            aria-label={
              state === 'downloading'
                ? `Downloading ${family} from Google Fonts…`
                : `Download ${family} from Google Fonts`
            }
            onClick={props.onDownload}
          >
            {state === 'downloading' ? 'Downloading…' : 'Download'}
          </button>
        </>
      )}
      {props.error && state !== 'added' && (
        <div className="banner red small" role="alert">
          Could not download {family}: {props.error}
        </div>
      )}
    </>
  );
}
