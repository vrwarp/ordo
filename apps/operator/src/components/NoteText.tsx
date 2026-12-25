import { noteParts } from '@ordo/domain';

/** Speaker notes to read: links open in a new tab, and `**words**` stand out where `highlights` are shown. */
export function NoteText({ notes, highlights = false }: { notes: string; highlights?: boolean }) {
  return noteParts(notes).map((p, i) => {
    const words = p.link ? (
      <a
        href={p.link}
        target="_blank"
        rel="noreferrer noopener"
        // Back from the link, the keys are the presenter's again.
        onClick={(e) => e.currentTarget.blur()}
      >
        {p.text}
      </a>
    ) : (
      p.text
    );
    const Piece = p.highlight && highlights ? 'mark' : 'span';
    // biome-ignore lint/suspicious/noArrayIndexKey: the pieces of one text, in order
    return <Piece key={i}>{words}</Piece>;
  });
}

/** The links in notes that are being written, to open: a text field's own words cannot be clicked. */
export function NoteLinks({ notes }: { notes: string }) {
  const links = noteParts(notes).filter((p) => p.link);
  if (!links.length) return null;
  return (
    <nav className="note-links" aria-label="Links in the notes">
      {links.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the links of one text, in order
        <a key={i} href={p.link} target="_blank" rel="noreferrer noopener" title={p.link}>
          {p.text}
        </a>
      ))}
    </nav>
  );
}
