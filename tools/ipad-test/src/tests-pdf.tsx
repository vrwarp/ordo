import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Awake, span } from './device.ts';
import { median } from './follow.ts';
import { get, note, put, report } from './journal.ts';
import { Page, Steps } from './parts.tsx';
import { scannedPdf } from './scan-pdf.ts';
import { keptPdf } from './tests-solo.tsx';

const RUNS = 'ipad-test-pdf-runs';
type Runs = { since: number; turns: number; last: number };
const EVERY_MS = 10_000;
/** More of a page than this is not drawn: the iPad ends an app that holds too much picture. */
const MOST_PIXELS = 6_000_000;

/** At a start: the page was gone while a PDF was open, and nobody had closed the test. */
export const pdfWasCut = (): Runs | undefined => get<Runs>(RUNS);
export const pdfCutSeen = (): void => put(RUNS, undefined);

async function open(b: Blob): Promise<{ doc: PDFDocumentProxy; task: PDFDocumentLoadingTask }> {
  const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
  lib.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = lib.getDocument({
    data: new Uint8Array(await b.arrayBuffer()),
    wasmUrl: new URL('./pdf/wasm/', document.baseURI).href,
    standardFontDataUrl: new URL('./pdf/standard_fonts/', document.baseURI).href,
    cMapUrl: new URL('./pdf/cmaps/', document.baseURI).href,
    cMapPacked: true,
  });
  return { doc: await task.promise, task };
}

export function Pdf() {
  const [doc, setDoc] = useState<PDFDocumentProxy>();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState(1);
  const [alone, setAlone] = useState(false);
  const [cut, setCut] = useState(pdfWasCut);
  const [times, setTimes] = useState<number[]>([]);
  const box = useRef<HTMLDivElement>(null);
  const runs = useRef<Runs>({ since: 0, turns: 0, last: 0 });
  const task = useRef<PDFDocumentLoadingTask>(undefined);

  const take = async (b: Blob, called: string) => {
    setBusy(true);
    try {
      await task.current?.destroy();
      const o = await open(b);
      task.current = o.task;
      runs.current = { since: Date.now(), turns: 0, last: Date.now() };
      put(RUNS, runs.current);
      setTimes([]);
      setAt(1);
      setName(`${called}, ${o.doc.numPages} pages, ${(b.size / 1e6).toFixed(1)} MB`);
      setDoc(o.doc);
    } catch (e) {
      report('pdf', 'no', `${called} did not open: ${String(e)}`);
    }
    setBusy(false);
  };
  useEffect(
    () => () => {
      if (runs.current.since) put(RUNS, undefined);
      void task.current?.destroy();
    },
    [],
  );

  // Only the page in view is drawn and held. The one before it stays until the new one is there.
  useEffect(() => {
    if (!doc) return;
    let gone = false;
    const began = performance.now();
    let drawing: { cancel(): void } | undefined;
    void (async () => {
      const page = await doc.getPage(at);
      const el = box.current;
      if (gone || !el) return;
      const one = page.getViewport({ scale: 1 });
      const css = Math.min(el.clientWidth / one.width, (innerHeight * 0.85) / one.height);
      const want = css * devicePixelRatio;
      const scale = Math.min(want, Math.sqrt(MOST_PIXELS / (one.width * one.height)));
      const vp = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(vp.width);
      canvas.height = Math.floor(vp.height);
      canvas.style.width = `${one.width * css}px`;
      const r = page.render({ canvas, viewport: vp });
      drawing = r;
      await r.promise;
      if (gone) {
        canvas.width = canvas.height = 0;
        return;
      }
      for (const old of el.querySelectorAll('canvas')) {
        old.width = old.height = 0;
        old.remove();
      }
      el.append(canvas);
      el.dataset.page = String(at);
      page.cleanup();
      setTimes((t) => [...t, performance.now() - began].slice(-1000));
      runs.current = { ...runs.current, turns: runs.current.turns + 1, last: Date.now() };
      put(RUNS, runs.current);
    })().catch((e: Error) => {
      if (!gone && e.name !== 'RenderingCancelledException') note(`Page ${at} was not drawn: ${String(e)}`);
    });
    return () => {
      gone = true;
      drawing?.cancel();
    };
  }, [doc, at]);

  const turn = useCallback(
    (by: number) => doc && setAt((n) => ((n - 1 + by + doc.numPages) % doc.numPages) + 1),
    [doc],
  );
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const by = /^(ArrowRight|ArrowDown|PageDown| |Enter)$/.test(e.key)
        ? 1
        : /^(ArrowLeft|ArrowUp|PageUp)$/.test(e.key)
          ? -1
          : 0;
      if (!by || !doc) return;
      e.preventDefault();
      turn(by);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [doc, turn]);
  useEffect(() => {
    if (!alone || !doc) return;
    const awake = new Awake(note);
    const t = setInterval(() => turn(1), EVERY_MS);
    return () => {
      clearInterval(t);
      awake.stop();
    };
  }, [alone, doc, turn]);

  const cutText = cut && `after ${span(cut.last - cut.since)} and ${cut.turns} pages`;
  return (
    <Page
      id="pdf"
      why="A scanned PDF fills an iPad’s memory, and the iPad then ends the app without a word. Does it last for a whole service?"
    >
      {cut && !doc && (
        <div className="ask" role="alert">
          <p>The app was gone while a PDF was open, {cutText}. Did you close it yourself?</p>
          <div className="row">
            <button
              type="button"
              onClick={() => {
                report('pdf', 'no', `The iPad ended the app ${cutText}`);
                pdfCutSeen();
                setCut(undefined);
              }}
            >
              No, it went by itself
            </button>
            <button
              type="button"
              className="quiet"
              onClick={() => {
                pdfCutSeen();
                setCut(undefined);
              }}
            >
              Yes, I closed it
            </button>
          </div>
        </div>
      )}
      <Steps>
        <li>
          Open ten scanned pages, or better a PDF the band really plays from. It stays on this iPad.
          <div className="row">
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await take(
                  (await keptPdf().catch(() => undefined)) ?? (await scannedPdf(10)),
                  'Ten scanned pages',
                );
              }}
            >
              {busy ? 'Opening …' : 'Ten scanned pages'}
            </button>
            <label className="file">
              A PDF of ours
              <input
                type="file"
                accept="application/pdf"
                onChange={(e) => e.target.files?.[0] && void take(e.target.files[0], 'A PDF of the band')}
              />
            </label>
          </div>
        </li>
        <li>Turn some pages with a touch or the pedal. Then let it turn by itself for a whole service.</li>
      </Steps>
      {doc && (
        <>
          <p>
            {name}. Page {at}.{' '}
            {times.length > 1 &&
              `Usually there in ${span(median(times))}, at worst ${span(Math.max(...times))}.`}
          </p>
          <label className="tick">
            <input type="checkbox" checked={alone} onChange={(e) => setAlone(e.target.checked)} />
            Turn by itself, every 10 seconds
          </label>
          <button
            type="button"
            onClick={() => {
              const long = Date.now() - runs.current.since;
              const slow = Math.max(0, ...times);
              report(
                'pdf',
                long >= 60 * 60_000 && median(times) < 500 ? 'yes' : 'partly',
                `${name}: open for ${span(long)}, ${runs.current.turns} pages turned, usually ${span(median(times))}, at worst ${span(slow)}`,
              );
            }}
          >
            Save this result
          </button>
          <div className="pdf" ref={box} onClick={(e) => turn(e.clientX < innerWidth / 3 ? -1 : 1)} />
        </>
      )}
    </Page>
  );
}
