import {
  type BandSection,
  type PdfMark,
  placeOnPdf,
  proposedMarks,
  type SongPdf,
  type Step,
} from '@ordo/domain';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { band, useBand } from './store.ts';
import { Say } from './ui.tsx';

/** How the open paper is turned, whichever it is. */
export type Turner = {
  to: (step: number, how: 'hand' | 'band') => void;
  toSection: (id: string) => void;
  /** The place of the order that is in sight. */
  at: () => number | undefined;
  /** `end`: there is no more of it. `within`: of the section, and not past it; `unknown`: nobody marked where it is. */
  turn: (by: 1 | -1, within: boolean) => 'ok' | 'end' | 'unknown';
};

const PAGES_NEAR = 2;

/** The marks of a PDF: what the band put there, else what came with it. */
export const marksOf = (pdf: SongPdf): { marks: PdfMark[]; mine: boolean } => {
  const own = band.doc('marks', pdf.id)?.marks;
  return { marks: own ?? pdf.marks ?? [], mine: !!own };
};

/** A PDF as pictures of its pages: only those near the one in sight are in memory (TURN-8). */
export function PdfPages(p: {
  pdf: SongPdf;
  steps: readonly Step[];
  sections: readonly BandSection[];
  half: boolean;
  song: string;
  guest: boolean;
  /** Who leads: the place in the order is the band's, and looking around does not move it to another time. */
  lead: boolean;
  turner: { current: Turner | undefined };
  onBroken: () => void;
  onAt: (i: number) => void;
  onHand: () => void;
}) {
  const b = useBand();
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(0);
  const [zoom, setZoom] = useState(1);
  const [marking, setMarking] = useState<string>();
  const { marks, mine } = marksOf(p.pdf);
  const auto = useRef(0);
  const found = useMemo(() => proposedMarks(p.pdf, p.sections) ?? [], [p.pdf, p.sections]);
  const ids = [...new Set(p.steps.map((s) => s.section))];
  const missing = ids.filter((id) => !marks.some((m) => m.section === id));
  const name = (id: string) => p.sections.find((s) => s.id === id)?.label ?? id;
  const cur = useRef(0);
  /** Where it was last sent, and a section it was sent to that the order does not have. */
  const sent = useRef(0);
  const outside = useRef<string>(undefined);
  const [told, setTold] = useState<string>();

  const pageAt = (y: number) => {
    const all = [...box.current!.querySelectorAll<HTMLElement>('[data-page]')];
    let at = 0;
    for (const e of all) if (e.offsetTop <= y + 8) at = Number(e.dataset.page);
    return at;
  };
  const scroll = (y: number) => {
    auto.current = Date.now();
    if (box.current) box.current.parentElement!.scrollTop = 0;
    box.current?.scrollTo({ top: Math.max(0, y), behavior: 'instant' });
    setNear(pageAt(Math.max(0, y)));
  };
  /** How far down it is, with a little of what stands above. */
  const top = (m: { page: number; y: number }) => {
    const e = box.current?.querySelector<HTMLElement>(`[data-page="${m.page}"]`);
    return e && Math.max(0, e.offsetTop + m.y * e.offsetHeight - box.current!.clientHeight * 0.05);
  };
  const toPlace = (m: { page: number; y: number }) => {
    const y = top(m);
    if (y !== undefined && y !== null) scroll(y);
  };
  /** The place of the order in sight, by the marks. Of a section that comes again, the next one the way it went. */
  const seen = (by: 1 | -1) => {
    const el = box.current!;
    const places = p.steps.flatMap((_, i) => {
      const m = placeOnPdf({ marks }, p.steps, i);
      const y = m && top(m);
      return typeof y === 'number' ? [{ i, y }] : [];
    });
    // The first that begins in the upper half, when one does; else the one it is in the middle of.
    const ys = places.map((x) => x.y).sort((a, z) => a - z);
    // At the foot of the last page it is the last one: that can come no higher. A leader only looks there.
    const foot = !p.lead && el.scrollTop >= el.scrollHeight - el.clientHeight - 4;
    const y =
      (foot ? ys.at(-1) : undefined) ??
      ys.find((x) => x >= el.scrollTop - 4 && x < el.scrollTop + el.clientHeight * 0.5) ??
      ys.findLast((x) => x < el.scrollTop);
    const here = places.filter((x) => x.y === y).map((x) => x.i);
    if (p.lead && here.includes(sent.current)) return sent.current;
    if (here.includes(cur.current)) return cur.current;
    const on = here.filter((i) => (i - cur.current) * by > 0);
    return (by > 0 ? on[0] : on.at(-1)) ?? here[0];
  };
  const way = useRef<1 | -1>(1);
  const was = useRef(0);
  // Larger or smaller, by hand or with the iPad turned: the same lines stay in sight.
  const tall = useRef(0);
  const keep = () => {
    const el = box.current!;
    if (tall.current && tall.current !== el.scrollHeight)
      scroll((el.scrollTop * el.scrollHeight) / tall.current);
    tall.current = el.scrollHeight;
  };
  const kept = useRef(keep);
  kept.current = keep;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the size of the pages follows it
  useLayoutEffect(() => kept.current(), [zoom]);
  useEffect(() => {
    const o = new ResizeObserver(() => kept.current());
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  useLayoutEffect(() => {
    p.turner.current = {
      to: (i, how) => {
        cur.current = i;
        sent.current = i;
        outside.current = undefined;
        const m = placeOnPdf({ marks }, p.steps, i);
        const id = p.steps[i]?.section;
        if (m) {
          setTold(undefined);
          toPlace(m);
        } else if (marks.length && id && (how === 'band' || i > 0)) setTold(id);
        else if (i === 0 && how === 'hand') scroll(0);
      },
      toSection: (id) => {
        const m = marks.find((x) => x.section === id);
        outside.current = m && id;
        if (m) toPlace(m);
        else setTold(id);
      },
      at: () => {
        const i = seen(way.current);
        outside.current = undefined;
        if (i !== undefined) cur.current = i;
        return i;
      },
      turn: (by, within) => {
        const el = box.current;
        if (!el) return 'end';
        const max = el.scrollHeight - el.clientHeight;
        let [lo, hi] = [0, max];
        if (within) {
          const m = outside.current
            ? marks.find((x) => x.section === outside.current)
            : placeOnPdf({ marks }, p.steps, cur.current);
          const from = m && top(m);
          if (typeof from !== 'number') return 'unknown';
          lo = from;
          const next = marks.map(top).filter((y) => typeof y === 'number' && y > from + 4) as number[];
          // It ends where the next one begins: that one's mark comes in sight, and no more.
          if (next.length) hi = Math.min(max, Math.min(...next) - el.clientHeight * 0.85);
        }
        if (by > 0 ? el.scrollTop >= hi - 4 : el.scrollTop <= lo + 4) return 'end';
        const page = el.querySelector<HTMLElement>(`[data-page="${pageAt(el.scrollTop)}"]`);
        const tall = page?.offsetHeight ?? el.clientHeight;
        // Half a page keeps the lines one is reading in sight; a whole one never jumps over what was not seen.
        const far = p.half
          ? Math.min(tall / 2, el.clientHeight * 0.5)
          : Math.min(tall, el.clientHeight * 0.94);
        way.current = by;
        scroll(by > 0 ? Math.min(hi, el.scrollTop + far) : Math.max(lo, el.scrollTop - far));
        return 'ok';
      },
    };
    return () => {
      p.turner.current = undefined;
    };
  });

  const save = (next: PdfMark[]) => b.write('marks', p.pdf.id, { song: p.song, marks: next }, 'all');
  const put = (section: string, page: number, y: number) => {
    save([...marks.filter((m) => m.section !== section), { section, page, y }]);
    const rest = ids.filter((id) => id !== section && !marks.some((m) => m.section === id));
    setMarking(marking === section ? rest[0] : undefined);
  };

  const pinch = useRef<{ d: number; z: number }>(undefined);
  const dist = (t: React.TouchList) =>
    Math.hypot(t[0]!.clientX - t[1]!.clientX, t[0]!.clientY - t[1]!.clientY);
  const mayMark = !p.guest;
  /** Said first: what is not on the page is known from these marks. */
  const unsure = !!p.pdf.unsure && !mine && mayMark;
  return (
    <>
      <div
        ref={box}
        className="pdf"
        data-pdf={p.pdf.name}
        onScroll={() => {
          const el = box.current!;
          // It was pulled up from under a message: the place it turned to is at the top again.
          if (Date.now() - auto.current <= 400) el.parentElement!.scrollTop = 0;
          setNear(pageAt(el.scrollTop + el.clientHeight * 0.3));
          const by = el.scrollTop < was.current ? -1 : 1;
          was.current = el.scrollTop;
          if (Date.now() - auto.current <= 400) return;
          const i = seen(by);
          outside.current = undefined;
          if (i !== undefined) {
            cur.current = i;
            p.onAt(i);
          }
          p.onHand();
        }}
        onTouchStart={(e) => {
          if (e.touches.length === 2) pinch.current = { d: dist(e.touches), z: zoom };
        }}
        onTouchMove={(e) => {
          const s = pinch.current;
          if (s && e.touches.length === 2) setZoom(Math.min(3, Math.max(1, (s.z * dist(e.touches)) / s.d)));
        }}
        onTouchEnd={() => {
          pinch.current = undefined;
        }}
      >
        {p.pdf.files.map((hash, i) => (
          <div
            key={hash + String(i)}
            data-page={i}
            className={`pg${marking ? ' marking' : ''}`}
            style={{ width: `${zoom * 100}%`, aspectRatio: String(p.pdf.ratios[i] ?? 0.7) }}
            onClick={(e) => {
              if (!marking) return;
              const r = e.currentTarget.getBoundingClientRect();
              put(marking, i, (e.clientY - r.top) / r.height);
            }}
          >
            {Math.abs(i - near) <= PAGES_NEAR && <PageImage hash={hash} onBroken={p.onBroken} n={i + 1} />}
            {marks
              .filter((m) => m.page === i)
              .map((m) => (
                <button
                  type="button"
                  key={m.section + String(m.nth ?? '')}
                  className={`mark${p.steps[cur.current]?.section === m.section ? ' now' : ''}`}
                  style={{ top: `${m.y * 100}%` }}
                  disabled={!mayMark}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMarking(m.section);
                  }}
                >
                  {name(m.section)}
                </button>
              ))}
          </div>
        ))}
      </div>
      {marking ? (
        <Say
          id="marking"
          tone="ok"
          acts={[
            [
              'It is not on the page',
              () => {
                const i = ids.indexOf(marking);
                setMarking(ids.slice(i + 1).find((id) => !marks.some((m) => m.section === id)));
              },
            ],
            ['Done', () => setMarking(undefined)],
          ]}
        >
          Touch where “{name(marking)}” begins. It counts for everyone.
        </Say>
      ) : told && !unsure && missing.includes(told) ? (
        <Say
          id="notonpage"
          acts={[
            ...(marks[0]
              ? ([
                  [
                    `Same place as ${name(marks[0].section)}`,
                    () => {
                      save([...marks, { ...marks[0]!, section: told }]);
                      setTold(undefined);
                    },
                  ],
                ] as const)
              : []),
            ['Leave the page', () => setTold(undefined)],
          ]}
        >
          Not on the page: {name(told)}
        </Say>
      ) : unsure ? (
        <Say
          id="unsure"
          acts={[
            ['They are right', () => save(marks)],
            ['Move them', () => setMarking(ids[0])],
          ]}
        >
          A newer PDF. Its marks are from the old one: check them.
        </Say>
      ) : !marks.length && mayMark && !told ? (
        <Say
          id="unmarked"
          acts={[
            ...(found.length ? ([['They are right', () => save(found)]] as const) : []),
            ['Mark the sections', () => setMarking(ids[0])],
            ['Not now', () => setTold('-')],
          ]}
        >
          {found.length
            ? `ordo found ${found.map((m) => name(m.section)).join(', ')} on the page. Without marks it turns by hand.`
            : 'Nobody has marked this PDF: it turns by hand.'}
        </Say>
      ) : null}
    </>
  );
}

function PageImage(p: { hash: string; n: number; onBroken: () => void }) {
  const [src, setSrc] = useState<string>();
  const { onBroken } = p;
  const broken = useRef(onBroken);
  broken.current = onBroken;
  useEffect(() => {
    let url: string | undefined;
    let over = false;
    void band.page(p.hash).then((x) => {
      if (over) return;
      if (!x) return broken.current();
      url = URL.createObjectURL(x);
      setSrc(url);
    });
    return () => {
      over = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [p.hash]);
  return src ? (
    <img src={src} alt={`Page ${p.n}`} draggable={false} onError={() => broken.current()} />
  ) : null;
}
