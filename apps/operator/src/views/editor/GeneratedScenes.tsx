import type { Media } from '@ordo/domain';
import { MOTION_SCENES, type MotionPreset, presetSpec } from '@ordo/renderer/motion/scenes.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import sprite from '../../assets/generated-scenes.webp';
import { generatedBackground } from '../../services/generated.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** The sheet of every scene's still, eight to a row in the list's order (`thumbs:generated` of packages/renderer). */
const SHEET = { perRow: 8, width: 240, height: 135 };
/** What is left out at each edge of a still: the compressed sheet mixes a little of the neighbours in there. */
const EDGE = 3;
function thumb(i: number) {
  const w = SHEET.width - 2 * EDGE;
  const h = (w * SHEET.height) / SHEET.width;
  const all = {
    w: SHEET.perRow * SHEET.width,
    h: Math.ceil(MOTION_SCENES.length / SHEET.perRow) * SHEET.height,
  };
  const x = (i % SHEET.perRow) * SHEET.width + EDGE;
  const y = Math.floor(i / SHEET.perRow) * SHEET.height + (SHEET.height - h) / 2;
  return {
    backgroundImage: `url(${sprite})`,
    backgroundSize: `${(all.w / w) * 100}% ${(all.h / h) * 100}%`,
    backgroundPosition: `${(x / (all.w - w)) * 100}% ${(y / (all.h - h)) * 100}%`,
  };
}

const words = (p: MotionPreset) => `${p.name} ${p.family} ${p.about}`.toLowerCase();

/** The scenes that have every word of `q` in their name, family or description. */
export function scenesFor(q: string): { scene: MotionPreset; at: number }[] {
  const want = q.toLowerCase().split(/\s+/).filter(Boolean);
  return MOTION_SCENES.map((scene, at) => ({ scene, at })).filter(({ scene }) => {
    const all = words(scene);
    return want.every((w) => all.includes(w));
  });
}

/**
 * The picker's Generated tab (design/31): the scenes ordo can draw, by family. Choosing one draws its still in this
 * browser and keeps it in the library as a picture with its recipe, once; the screens move it.
 */
export default function GeneratedScenes({ q, onPick }: { q: string; onPick: (m: Media) => void }) {
  const [busy, setBusy] = useState<{ name: string; step: 'drawing' | 'saving' } | undefined>();
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const families = useMemo(() => {
    const by = new Map<string, { scene: MotionPreset; at: number }[]>();
    for (const s of scenesFor(q)) by.set(s.scene.family, [...(by.get(s.scene.family) ?? []), s]);
    return [...by];
  }, [q]);

  const pick = async (scene: MotionPreset) => {
    setBusy({ name: scene.name, step: 'drawing' });
    try {
      const m = await generatedBackground(scene.name, presetSpec(scene), (step) => {
        if (open.current) setBusy({ name: scene.name, step });
      });
      // The dialog was closed while it was made: it is in the library, and nothing is changed behind the user's back.
      if (open.current) onPick(m);
    } catch (e) {
      toast(errorText(e), 'error', 10000);
    } finally {
      if (open.current) setBusy(undefined);
    }
  };

  if (!families.length) return <span className="muted">No generated background matches “{q}”.</span>;
  return (
    <div className="col generated-scenes" aria-busy={!!busy}>
      {families.map(([family, list]) => (
        <section key={family} className="col" aria-label={family}>
          <h4>{family}</h4>
          <div className="generated-grid">
            {list.map(({ scene, at }) => (
              <button
                key={scene.name}
                type="button"
                className="thumb"
                disabled={!!busy}
                title={scene.about}
                onClick={() => void pick(scene)}
              >
                <div className="img" style={thumb(at)}>
                  {busy?.name === scene.name && (
                    <span className="ed-video-badge" role="status">
                      {busy.step === 'drawing' ? 'Drawing…' : 'Saving…'}
                    </span>
                  )}
                </div>
                <div className="cap">
                  <span className="ellipsis">{scene.name}</span>
                </div>
              </button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
