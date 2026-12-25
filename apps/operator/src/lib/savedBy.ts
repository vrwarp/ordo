/** Who saved a version (`RevisionInfo.savedBy`: a role and its network address, or a job of the hub), in plain words. */
const SAVERS: Readonly<Record<string, string>> = {
  operate: 'Operator',
  edit: 'Editor',
  'pptx-import': 'PowerPoint import',
  'pptx-lo': 'PowerPoint import',
  'pptx-reference': 'PowerPoint pictures',
  'pptx-text-repair': 'PowerPoint text repair',
  'pptx-reimport': 'PowerPoint re-import',
  'pro7-import': 'ProPresenter import',
};

export const savedByText = (savedBy: string | undefined): string =>
  SAVERS[savedBy?.split('@')[0] ?? ''] ?? '';
