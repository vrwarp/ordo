import { demoWithoutHub } from '@ordo/client';
import {
  type LiveState,
  type Look,
  type Media,
  type Output,
  type Presentation,
  type Slide,
  passageView,
  shownLook,
} from '@ordo/domain';
import type { OutputHealthEntry } from '@ordo/protocol';
import { propsModel } from '@ordo/renderer/props.ts';
import { useEffect, useMemo, useRef, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Icon } from '../../components/Icons.tsx';
import { useHubNow, useMediaLookup } from '../../hooks.ts';
import { dotTitle, outputDot } from '../../lib/health.ts';
import { onAirBackground } from '../../lib/lookPreviews.ts';
import { navigate } from '../../useRoute.ts';
import { lookPreviewJob } from '../editor/LookPreviews.tsx';
import { thumbs } from '../../services/thumbs.ts';
import { useProgram } from '../../services/programView.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import { setUi } from '../../state/ui.ts';

function PvVideo({ stream }: { stream?: MediaStream }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (!v) return;
    if (v.srcObject !== (stream ?? null)) v.srcObject = stream ?? null;
    if (stream) void v.play().catch(() => undefined);
  }, [stream]);
  return <video ref={ref} muted playsInline autoPlay width={320} height={180} />;
}

/**
 * The slide on the screens drawn here, for a window that is connected and sends no picture (the stage; every screen in a
 * service without the hub), with the clock, timers, message and logo the service shows now.
 */
function PvLiveThumb({
  state,
  look,
  presentation,
  slide,
  next,
  media,
  bgMediaId,
  bgOverride,
  looping,
}: {
  state: LiveState;
  look?: Look;
  presentation: Presentation;
  slide: Slide;
  next?: Slide;
  media: (id: string) => Media | undefined;
  /** The background the service runs now, and whether it is the playlist item's own (`Cue.backgroundOverride`). */
  bgMediaId?: string;
  bgOverride?: boolean;
  /** It plays in a loop (design/37): the Stage and the lower thirds do not show its words. */
  looping?: boolean;
}) {
  const { logoMediaId, timeZone, clock24h } = useLibrary((s) => s.data.settings.general);
  const now = useHubNow();
  const propsNow =
    look && propsModel(state, look, { now, timeZone, clock24h, ...(logoMediaId ? { logoMediaId } : {}) });
  const propsKey = propsNow?.key;
  const [url, setUrl] = useState<string | undefined>();
  const asked = useRef(0);
  const drawn = useRef<{ n: number; url?: string }>({ n: 0 });
  useEffect(
    () => () => {
      const { url: last } = drawn.current;
      drawn.current = { n: Number.POSITIVE_INFINITY };
      if (last) URL.revokeObjectURL(last);
    },
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `propsKey` changes whenever what `propsNow` draws does
  useEffect(() => {
    if (!look) return;
    const onAir = { mediaId: bgMediaId, override: bgOverride };
    const job = {
      ...lookPreviewJob({
        look,
        presentation,
        slide,
        next,
        media,
        width: 480,
        onAir,
        propsNow,
        ...(logoMediaId ? { logoMediaId } : {}),
      }),
      ...(looping ? { presentationKind: 'loop' as const } : {}),
    };
    // Not kept with the thumbnails: a running timer makes another picture every second. An older one never
    // replaces a newer one, and one that took longer than a second still shows.
    const n = ++asked.current;
    void thumbs.draw(job).then((blob) => {
      if (!blob || n < drawn.current.n) return;
      const { url: last } = drawn.current;
      drawn.current = { n, url: URL.createObjectURL(blob) };
      setUrl(drawn.current.url);
      if (last) URL.revokeObjectURL(last);
    });
  }, [look, presentation, slide, next, media, bgMediaId, bgOverride, looping, propsKey]);

  if (!url) return null;
  return (
    <img
      src={url}
      alt=""
      style={{
        width: '100%',
        height: '100%',
        objectFit: 'contain',
        display: 'block',
        position: 'absolute',
        inset: 0,
      }}
    />
  );
}

/** Below this a window draws too slowly for smooth motion, also on a 50 Hz display. */
const LOW_FPS = 45;

function masterMeters(health: Record<string, OutputHealthEntry>, outputs: readonly Output[]): number[] {
  const masterId = outputs.find((o) => o.audioMaster)?.id;
  const h = (masterId && health[masterId]) || Object.values(health).find((x) => x.meters?.length);
  return h?.meters?.length ? h.meters : [0, 0];
}

/**
 * What the screens show (design/30 §5.1): one large monitor with the sound level beside it, and the other
 * screens two by two below. A click on a small one makes it the large one.
 */
export function ProgramView() {
  const outputs = useLibrary((s) => s.data.settings.outputs);
  const looks = useLibrary((s) => s.data.settings.looks);
  const media = useMediaLookup();
  const state = useLive((s) => s.state);
  const health = useLive((s) => s.health);
  const program = useProgram();
  const fallback = useLive((s) => s.authority === 'fallback');
  const list = outputs.filter((o) => o.enabled);
  const [pinnedId, setPinnedId] = useState<string | undefined>(undefined);

  const primary = list.find((o) => o.id === pinnedId) ?? list[0];
  const secondary = primary ? list.filter((o) => o.id !== primary.id) : [];
  const meters = masterMeters(health, outputs);

  /** The presentation and the slide of a cue. */
  const view = passageView(state);
  const slideOf = (cueIndex: number | undefined) => {
    const cue = cueIndex === undefined ? undefined : view.cues[cueIndex];
    const presentation = cue?.presentationId ? view.resolved?.presentations[cue.presentationId] : undefined;
    const slide = presentation?.sections.flatMap((x) => x.slides).find((x) => x.id === cue?.slideId);
    return presentation && slide ? { presentation, slide } : undefined;
  };
  const shown = !state.black && view.layers.slide.content ? slideOf(view.live) : undefined;
  // What Next shows (state.armed), which passes over skipped slides and items.
  const next = shown && slideOf(view.armed);
  const onAir = onAirBackground(state);
  // After a service the stage has no words of the loop, as the stage itself (design/41).
  const item = state.resolved?.playlist.items[state.cues[state.live ?? -1]?.itemIndex ?? -1];
  const quiet = !state.passage && item?.kind === 'loop' && item.part === 'after';
  const presentation = shown?.presentation;
  const slideId = shown?.slide.id;
  const wordless = useMemo(
    () =>
      quiet && presentation && slideId ? { presentation, slide: { id: slideId, objects: [] } } : undefined,
    [quiet, presentation, slideId],
  );

  const renderMonitor = (o: Output, isPrimary: boolean) => {
    const h = health[o.id];
    const p = program[o.id];
    const look = shownLook(o, state, looks);
    const Box = isPrimary ? 'div' : 'button';
    return (
      <Box
        key={o.id}
        {...(isPrimary ? {} : { type: 'button' as const, onClick: () => setPinnedId(o.id) })}
        className={`pv${isPrimary ? ' is-primary' : ''}`}
        title={isPrimary ? dotTitle(h, o.name) : `${dotTitle(h, o.name)}\nClick to show it large`}
        onContextMenu={(e: React.MouseEvent) =>
          openContextMenu(
            e,
            [
              { kind: 'label', label: `${o.name}${look ? ` · ${look.name}` : ''}` },
              ...(!isPrimary ? [{ label: 'Show large', onSelect: () => setPinnedId(o.id) }] : []),
              { label: 'Diagnostics…', onSelect: () => setUi({ showDiagnostics: true }) },
              { kind: 'separator' },
              { label: 'Screen settings…', onSelect: () => navigate('#/settings/outputs') },
              { label: 'Look settings…', onSelect: () => navigate('#/settings/looks') },
            ],
            { ariaLabel: `${o.name} actions` },
          )
        }
      >
        <div className="pv-screen">
          <PvVideo stream={p?.stream} />
          {/* The picture this screen sends is the one under the black. */}
          {state.blackout && h?.connected && look?.kind !== 'stage' && (
            <div className="pv-standby pv-black">
              <span>Black</span>
            </div>
          )}
          {!p?.stream &&
            (h?.connected && shown ? (
              <PvLiveThumb
                state={state}
                look={look}
                {...((look?.kind === 'stage' && wordless) || shown)}
                next={look?.kind === 'stage' && wordless ? undefined : next?.slide}
                media={media}
                bgMediaId={onAir.mediaId}
                bgOverride={onAir.override}
                looping={
                  !(look?.kind === 'stage' && wordless) &&
                  view.cues[view.live ?? -1]?.autoAdvanceMs !== undefined
                }
              />
            ) : (
              <div className="pv-standby">
                <Icon name={h?.connected ? 'monitor' : 'monitorOff'} size={isPrimary ? 18 : 14} />
                <span>
                  {!h?.connected
                    ? 'Offline'
                    : state.black
                      ? 'Black'
                      : state.live === undefined
                        ? 'Standby'
                        : 'No slide'}
                </span>
              </div>
            ))}
        </div>
        <div className="ov">
          <span className={`dot sm ${outputDot(h)}`} />
          <b className="ellipsis">{o.name}</b>
          <span className="spacer" />
          {isPrimary && h?.connected && (
            <span className="muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {[
                h.fps !== undefined && h.fps < LOW_FPS ? `${h.fps.toFixed(0)} fps` : '',
                h.missed > 0 ? `${h.missed} missed` : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
          )}
        </div>
      </Box>
    );
  };

  return (
    <div className="program program-dock">
      <div className="prop-section-title" style={{ margin: 0 }}>
        <span>Program</span>
        <button
          type="button"
          className="ghost icon-btn"
          style={{ width: 22, height: 22, minHeight: 22 }}
          onClick={() => setUi({ showDiagnostics: true })}
          title="Diagnostics"
          aria-label="Diagnostics"
        >
          <Icon name="activity" size={13} />
        </button>
      </div>
      {fallback && !demoWithoutHub() && (
        <span className="muted" style={{ fontSize: 10.5 }}>
          Live images come back with the hub; this is what should be showing.
        </span>
      )}
      {primary ? (
        <div className="program-primary-row">
          {renderMonitor(primary, true)}
          <div className="program-vu-rail" title="Sound level">
            {meters.map((v, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: stereo meter channels
              <div key={i} className="meter">
                <i style={{ height: `${Math.round(Math.min(1, Math.max(0, v)) * 100)}%` }} />
              </div>
            ))}
          </div>
        </div>
      ) : (
        <span className="muted small">
          {outputs.length ? 'Every screen is turned off.' : 'No screens yet.'}{' '}
          <a href="#/settings/outputs">Screen settings…</a>
        </span>
      )}
      {secondary.length > 0 && (
        <div className="program-secondary-grid">{secondary.map((o) => renderMonitor(o, false))}</div>
      )}
    </div>
  );
}
