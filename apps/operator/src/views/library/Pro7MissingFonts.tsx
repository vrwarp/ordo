import { api } from '@ordo/client';
import { realFonts } from '@ordo/domain';
import type { Job } from '@ordo/protocol';
import { useState } from 'react';
import { fontKey, mayBeOnGoogle } from '../../lib/fontMatches.ts';
import type { MissingFamily } from '../../lib/pptxImport.ts';
import { type GoogleNames, useGoogleFamilies } from '../../services/googleFamilies.ts';
import { useJob } from '../../services/jobs.ts';
import { useLibrary } from '../../state/library.ts';
import { capOf, useSession } from '../../state/session.ts';
import { errorText } from '../../state/toasts.ts';
import { MissingFontRows, type MissingFontRowsProps, uploadText } from './FontMatchRows.tsx';
import { useKeepsFonts } from './FontsLink.tsx';

/** Where a family of the card stands: to add, on its way from Google Fonts, or on the hub. */
export type FontAdding = 'missing' | 'downloading' | 'added';

/** A ProPresenter import's missing fonts on its card. `more`: families only the log names. */
export function Pro7MissingFonts({ fonts, more = 0 }: { fonts: readonly MissingFamily[]; more?: number }) {
  const google = Object.fromEntries(fonts.map((f) => [fontKey(f.family), f.google ?? null]));
  return <ImportMissingFonts families={fonts.map((f) => f.family)} more={more} google={google} />;
}

/**
 * The missing fonts of an import, on both cards and in the PowerPoint report: the rows they share (`MissingFontRows`:
 * upload, or a match), and a download for the families Google Fonts has itself. Nothing is downloaded without the
 * click. The slides keep their font's name, so a font added later is used without importing again. `google`: which
 * families Google has, when the import said so; otherwise the hub is asked.
 */
export function ImportMissingFonts({
  google,
  ...props
}: Omit<MissingFontRowsProps, 'own'> & { google?: GoogleNames }) {
  // Adding a font takes full access (the hub refuses a view session's `/fonts/google`).
  const mayAdd = useSession((s) => capOf(s.me) === 'full');
  const asked = useGoogleFamilies(google ? [] : mayBeOnGoogle(props.families), mayAdd);
  return (
    <MissingFontRows
      {...props}
      own={(family) => {
        const name = mayAdd ? (google ?? asked)[fontKey(family)] : undefined;
        return name ? <FamilyRow family={family} google={name} /> : undefined;
      }}
    />
  );
}

function FamilyRow({ family, google }: { family: string; google: string }) {
  return <FamilyRowView family={family} adds={useKeepsFonts()} {...useGoogleDownload(family, google)} />;
}

/** The download of a family Google Fonts has itself (`google`: as Google spells it), for one row. */
export function useGoogleDownload(family: string, google: string): FamilyDownload {
  const installed = useLibrary((s) =>
    realFonts(s.data.fonts).some((f) => !f.scope && f.family.toLowerCase() === family.toLowerCase()),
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
  return {
    state:
      installed || job?.state === 'done' ? 'added' : asking || (jobId && !failed) ? 'downloading' : 'missing',
    error: refused ?? (failed && !asking ? (job.error ?? 'unknown error') : undefined),
    onDownload: () => void download(),
  };
}

type FamilyDownload = {
  state: FontAdding;
  error?: string;
  /** Absent: Google Fonts does not have the family, or this session may not add fonts. */
  onDownload?: () => void;
};

export function FamilyRowView(props: FamilyDownload & { family: string; adds?: boolean }) {
  const { family, state } = props;
  return (
    <>
      <span role="status">
        {state === 'added' ? `${family} is on the hub now.` : uploadText(family, [], props.adds)}
      </span>
      {props.onDownload && state !== 'added' && ' '}
      <DownloadButton {...props} />
    </>
  );
}

/** 'Download' and the reason of a failed one: the end of a family's row on a card and on the Fonts page. */
export function DownloadButton(props: FamilyDownload & { family: string }) {
  const { family, state, onDownload } = props;
  if (state === 'added') return null;
  const busy = state === 'downloading';
  return (
    <>
      {onDownload && (
        <button
          type="button"
          className="small font-match"
          // Not `disabled`: the keyboard's focus stays on it while it works, as on a match's button.
          aria-disabled={busy || undefined}
          aria-label={
            busy ? `Downloading ${family} from Google Fonts…` : `Download ${family} from Google Fonts`
          }
          onClick={() => {
            if (!busy) onDownload();
          }}
        >
          {busy ? 'Downloading…' : 'Download'}
        </button>
      )}
      {props.error && (
        <div className="banner red small" role="alert">
          Could not download {family}: {props.error}
        </div>
      )}
    </>
  );
}
