import { describe, expect, it } from 'vitest';
import { parseCsv, parseCsvRecords } from './csv.ts';

describe('parseCsv', () => {
  it('reads quoted commas, doubled quotes, line breaks in a field, CRLF and a byte-order mark', () => {
    expect(parseCsv('\ufeffa,b\r\n"x, y","say ""hi"""\n"two\nlines",\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"'],
      ['two\nlines', ''],
    ]);
  });
  it('keeps names with emoji, apostrophes and Arabic as they are, and a last line without a break', () => {
    expect(parseCsv("🍕 X-tras,Mary's Boy Child\nاستقبل الجديد,1")).toEqual([
      ['🍕 X-tras', "Mary's Boy Child"],
      ['استقبل الجديد', '1'],
    ]);
  });
  it('refuses malformed input', () => {
    expect(() => parseCsv('a\n"open')).toThrow(/line 2.*not closed/);
    expect(() => parseCsv('"a"b')).toThrow(/after a closing quote/);
    expect(() => parseCsv('a"b"')).toThrow(/inside an unquoted/);
  });
  it('keys records by the header and refuses a short one', () => {
    expect(parseCsvRecords('a,b\n1,2\n\n3,4\n')).toEqual([
      { a: '1', b: '2' },
      { a: '3', b: '4' },
    ]);
    expect(() => parseCsvRecords('a,b\n1')).toThrow(/record 1: 1 fields/);
    expect(() => parseCsvRecords('a,a\n1,2')).toThrow(/duplicate/);
  });
});
