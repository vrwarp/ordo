import { type ReactNode, useId, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { change, currentSlide, selectObject } from './editorStore.ts';
import type { GalleryProps } from './InsertGalleries.tsx';
import type { ObjectSectionContext } from './objectSections.ts';
import { isQr, newQr, qrRefusal, qrTextOf, withQr } from './ops/qr.ts';
import { isQrPlace, qrIntoPlace } from './ops/qrPlace.ts';
import { updateObject, updateSlide } from './ops.ts';
import { editQr } from './qrEdit.ts';

/* The QR code of a slide: putting one in, and what it opens (ops/qr.ts). */

/** The link of a code, what a phone makes of it, and why it makes no code. */
function useLink(was: string) {
  const [typed, setTyped] = useState(was);
  const [asked, setAsked] = useState(false);
  const says = useId();
  const text = qrTextOf(typed);
  const why = text || asked ? qrRefusal(typed) : undefined;
  const field = (
    <>
      <label className="qr-field">
        <span>Link</span>
        <input
          autoFocus
          value={typed}
          placeholder="ourchurch.org/give"
          // No address keyboard: any words make a code.
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-invalid={!!why}
          aria-describedby={says}
          data-qr-link=""
          onChange={(e) => setTyped(e.target.value)}
        />
      </label>
      <span id={says} className={why ? 'qr-why' : 'muted small'} role="status">
        {why ??
          (!text
            ? 'A phone that scans the code opens this link.'
            : /^https?:\/\//i.test(text)
              ? `Opens ${text}`
              : 'Not a web link: a phone shows these words.')}
      </span>
    </>
  );
  return {
    field,
    /** What was typed, when it makes a code; else it is said why not. */
    take(): string | undefined {
      setAsked(true);
      return qrRefusal(typed) ? undefined : typed;
    },
  };
}

/** Insert, QR code. */
export function QrGallery({ onInsert }: GalleryProps) {
  const link = useLink('');
  return (
    <form
      className="ins-gallery qr-form"
      data-gallery="qr"
      onSubmit={(e) => {
        e.preventDefault();
        const typed = link.take();
        if (typed !== undefined) onInsert([newQr(typed)]);
      }}
    >
      {link.field}
      <button type="submit" className="small primary">
        Insert QR code
      </button>
    </form>
  );
}

/** Another link for the code `id` of the open slide, or the code for the empty place `id`; one undo step. */
export function QrDialog({ id, onClose }: { id: string; onClose: () => void }): ReactNode {
  const [o] = useState(() => currentSlide()?.objects.find((x) => x.id === id));
  const link = useLink(isQr(o) ? o.qr : '');
  const form = useId();
  const place = isQrPlace(o);
  if (!isQr(o) && !place) return null;
  return (
    <Dialog
      title={place ? 'Add a QR code' : 'Change the QR code’s link'}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={form} className="primary">
            {place ? 'Add QR code' : 'Save'}
          </button>
        </>
      }
    >
      <form
        id={form}
        className="qr-form"
        onSubmit={(e) => {
          e.preventDefault();
          const typed = link.take();
          const slide = currentSlide();
          if (typed === undefined || !slide) return;
          if (place) {
            const code = newQr(typed);
            change((p) => updateSlide(p, slide.id, (s) => qrIntoPlace(s, code, id) ?? s));
            selectObject(code.id);
          } else change((p) => updateObject(p, slide.id, id, (x) => withQr(x, typed)));
          onClose();
        }}
      >
        {link.field}
      </form>
    </Dialog>
  );
}

/** The panel's section of a code: what it opens, and the button to change it. */
export function QrSection({ o, readOnly }: ObjectSectionContext) {
  if (!isQr(o)) return null;
  return (
    <div className="qr-section">
      <span className="muted small">{/^https?:/i.test(o.qr) ? 'Opens' : 'Says'}</span>
      <span className="qr-says">{o.qr}</span>
      <button type="button" className="small" disabled={readOnly} onClick={() => editQr(o.id)}>
        Change link…
      </button>
    </div>
  );
}
