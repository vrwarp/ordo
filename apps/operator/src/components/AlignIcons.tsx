export function AlignIcon({ align }: { align: 'left' | 'center' | 'right' }) {
  if (align === 'left') {
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
        <path d="M2 3h12v2H2zm0 4h7v2H2zm0 4h10v2H2z" />
      </svg>
    );
  }
  if (align === 'center') {
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
        <path d="M2 3h12v2H2zm2.5 4h7v2h-7zm1 4h5v2h-5z" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
      <path d="M2 3h12v2H2zm5 4h7v2H7zm2 4h5v2H9z" />
    </svg>
  );
}

export function VAlignIcon({ valign }: { valign: 'top' | 'middle' | 'bottom' }) {
  if (valign === 'top') {
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
        <path d="M1 2h14v2H1zm3 4h8v2H4zm2 4h4v2H6z" />
      </svg>
    );
  }
  if (valign === 'middle') {
    return (
      <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
        <path d="M1 7h14v2H1zm3-4h8v2H4zm2 8h4v2H6z" />
      </svg>
    );
  }
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor">
      <path d="M1 12h14v2H1zm3-4h8v2H4zm2-4h4v2H6z" />
    </svg>
  );
}

const TO_PATHS = {
  left: 'M3 2v12M14 8H6M9 5 6 8l3 3',
  cx: 'M8 2v12M1 8h4M3.5 6 5.5 8l-2 2M15 8h-4M12.5 6l-2 2 2 2',
  right: 'M13 2v12M2 8h8M7 5l3 3-3 3',
  top: 'M2 3h12M8 14V6M5 9l3-3 3 3',
  cy: 'M2 8h12M8 1v4M6 3.5l2 2 2-2M8 15v-4M6 12.5l2-2 2 2',
  bottom: 'M2 13h12M8 2v8M5 7l3 3 3-3',
} as const;

/** The align bars' icons: drawn, as the arrow characters for the two centres are blots in a Mac's fonts. */
export function AlignToIcon({ to }: { to: keyof typeof TO_PATHS }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={TO_PATHS[to]} />
    </svg>
  );
}

export function rgbToHex(r: number, g: number, b: number): string {
  const toH = (n: number) => n.toString(16).padStart(2, '0');
  return `#${toH(r)}${toH(g)}${toH(b)}`;
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
  return m
    ? { r: Number.parseInt(m[1]!, 16), g: Number.parseInt(m[2]!, 16), b: Number.parseInt(m[3]!, 16) }
    : { r: 255, g: 255, b: 255 };
}
