/**
 * RFC 4180 CSV: quoted fields may hold commas, doubled quotes and line breaks; records end in LF or CRLF; a
 * UTF-8 byte-order mark is dropped. Malformed input throws instead of being guessed at: a manifest read wrongly
 * would score slides against another deck's pictures.
 */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let i = 0;
  let line = 1;
  const endField = () => {
    row.push(field);
    field = '';
  };
  const endRow = () => {
    endField();
    // A blank line is no record.
    if (row.length > 1 || row[0] !== '') rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const c = src[i]!;
    if (c === '"') {
      if (field) throw new Error(`CSV line ${line}: a quote inside an unquoted field`);
      const start = line;
      i++;
      for (;;) {
        if (i >= src.length) throw new Error(`CSV line ${start}: a quoted field is not closed`);
        const q = src[i]!;
        if (q === '"') {
          if (src[i + 1] !== '"') break;
          field += '"';
          i += 2;
          continue;
        }
        if (q === '\n') line++;
        field += q;
        i++;
      }
      i++;
      const next = src[i];
      if (next !== undefined && next !== ',' && next !== '\n' && next !== '\r')
        throw new Error(`CSV line ${line}: text after a closing quote`);
      // An empty quoted field still makes a record of its own ('""' alone on a line).
      continue;
    }
    if (c === ',') endField();
    else if (c === '\n' || (c === '\r' && src[i + 1] === '\n')) {
      if (c === '\r') i++;
      endRow();
      line++;
    } else field += c;
    i++;
  }
  if (field || row.length) endRow();
  return rows;
}

/** Records keyed by the header row; a record with another number of fields throws. */
export function parseCsvRecords(text: string): Record<string, string>[] {
  const [head, ...rows] = parseCsv(text);
  if (!head) throw new Error('CSV has no header row');
  if (new Set(head).size !== head.length) throw new Error('CSV header has a duplicate column');
  return rows.map((r, i) => {
    if (r.length !== head.length)
      throw new Error(`CSV record ${i + 1}: ${r.length} fields, the header has ${head.length}`);
    return Object.fromEntries(head.map((h, j) => [h, r[j]!]));
  });
}
