import { formatBytes, type Presentation, presentationBytes, SIZE_BUDGETS } from '@ordo/domain';

/**
 * The editor's size check of a presentation it is about to save: `refuse` above what the hub accepts in a
 * PUT (instead of a bare 413), `warn` above the 8 MiB presentation budget (`SIZE_BUDGETS.presentationMax`; it still saves).
 */
export function saveSizeCheck(p: Presentation): { bytes: number; refuse?: string; warn?: string } {
  const bytes = presentationBytes(p);
  if (bytes > SIZE_BUDGETS.putMax)
    return {
      bytes,
      refuse: `This presentation is ${formatBytes(bytes)}, more than the hub accepts (${formatBytes(SIZE_BUDGETS.putMax)}). Split it into smaller presentations to save it.`,
    };
  if (bytes > SIZE_BUDGETS.presentationMax)
    return {
      bytes,
      warn: `This presentation is ${formatBytes(bytes)}, more than the ${formatBytes(SIZE_BUDGETS.presentationMax)} ordo is made for: going live and loading the library get slower. Consider splitting it.`,
    };
  return { bytes };
}
