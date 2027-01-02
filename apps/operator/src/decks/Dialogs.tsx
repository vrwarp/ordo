import { useEffect, useRef } from 'react';
import { useLibrary } from '../state/library.ts';
import { toast } from '../state/toasts.ts';
import { type Ask, ask, useAsk } from './dialogs.ts';
import { MoveDialog, NewFolderDialog } from './FolderDialogs.tsx';
import { KeepDialog } from './KeepDialog.tsx';
import { RepeatDialog } from './RepeatDialog.tsx';
import { SaveTemplateDialog } from './SaveTemplateDialog.tsx';
import { FileFontsDialog, OpenTemplateDialog } from './TemplateFileDialogs.tsx';
import { LookDialog } from './TemplatesPage.tsx';
import { ShareDialog } from './ShareDialog.tsx';
import { BoothDialog } from './BoothDialog.tsx';
import { NewTeamDialog, TeamDialog } from './TeamDialogs.tsx';

export function Dialogs() {
  const a = useAsk((s) => s.ask);
  if (!a) return null;
  const close = () => ask(undefined);
  if (a.do === 'folder') return <NewFolderDialog inside={a.inside} place={a.place} onClose={close} />;
  if (a.do === 'new-team') return <NewTeamDialog onClose={close} />;
  if (a.do === 'booth') return <BoothDialog onClose={close} />;
  if (a.do === 'template') return <SaveTemplateDialog key={a.id} id={a.id} onClose={close} />;
  if (a.do === 'file-fonts') return <FileFontsDialog key={a.id} id={a.id} fonts={a.fonts} onClose={close} />;
  if (a.do === 'open-template')
    return (
      <OpenTemplateDialog
        key={a.title}
        title={a.title}
        onDone={(as) => {
          close();
          a.done(as);
        }}
      />
    );
  if (a.do === 'look') return <LookDialog key={a.id} id={a.id} onClose={close} />;
  if (a.do === 'keep') return <KeepDialog key={a.id} id={a.id} onClose={close} />;
  if (a.do === 'repeat') return <RepeatDialog key={a.id} id={a.id} slideId={a.slideId} onClose={close} />;
  if (a.do === 'team') return <TeamDialog key={a.id} id={a.id} onClose={close} />;
  return <About key={`${a.do} ${a.id}`} a={a} onClose={close} />;
}

/** A dialog about a deck or folder closes when that is not there any more, and says so. */
function About({ a, onClose }: { a: Extract<Ask, { do: 'share' | 'move' }>; onClose: () => void }) {
  const item = useLibrary((s) => {
    if (a.what === 'folder') {
      const f = s.data.folders.find((x) => x.id === a.id);
      return f?.name;
    }
    return s.data.presentations.find((p) => p.id === a.id)?.title;
  });
  const hub = useLibrary((s) => s.source === 'hub');
  const had = useRef<string>(undefined);
  if (item !== undefined) had.current = item;
  const gone = hub && item === undefined && had.current !== undefined;
  // biome-ignore lint/correctness/useExhaustiveDependencies: said once, when it goes
  useEffect(() => {
    if (!gone) return;
    toast(`“${had.current}” is no longer available. It was deleted or is no longer shared with you.`);
    onClose();
  }, [gone]);
  const name = item ?? had.current ?? '';
  return a.do === 'share' ? (
    <ShareDialog what={a.what} id={a.id} name={name} onClose={onClose} />
  ) : (
    <MoveDialog what={a.what} id={a.id} name={name} at={a.to} onClose={onClose} />
  );
}
