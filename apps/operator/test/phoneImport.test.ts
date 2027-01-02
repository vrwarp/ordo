import { PHONE_IMPORT_BYTES } from '@ordo/protocol';
import { expect, it } from 'vitest';
import { phoneRefuses } from '../src/decks/phone/phoneImport.ts';

it('a phone sends PowerPoint and PDF files up to its limit, and says why it does not send another', () => {
  const why = (name: string, size = 1000) => phoneRefuses({ name, size });
  for (const name of ['a.pptx', 'A.PPTX', 'a.ppsx', 'a.potx', 'a.pptm', 'a.pdf'])
    expect(why(name)).toBeUndefined();
  expect(why('a.pptx', PHONE_IMPORT_BYTES)).toBeUndefined();
  expect(why('a.pptx', PHONE_IMPORT_BYTES + 1)).toContain('larger than 256 MB');
  expect(why('a.ordo')).toContain('on a computer');
  expect(why('a.key')).toBe('Choose a PowerPoint or PDF file.');
});
