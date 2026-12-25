import { chunk } from '../pages.ts';
import { DialogHost } from './DialogHost.tsx';

const DEMO_DIALOG = chunk('./DemoBanner.tsx', () => import('./DemoBanner.tsx').then((m) => m.DemoDialog));

/** The demo's own window, loaded when its badge is pressed: a church's hub never shows it. */
export function DemoHost({ onClose }: { onClose: () => void }) {
  return <DialogHost name="demo" title="ordo demo" chunk={DEMO_DIALOG} props={{ onClose }} />;
}
