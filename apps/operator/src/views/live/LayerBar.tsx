import { formatDuration, liveCountdown } from '@ordo/domain';
import { mediaPlayTarget, pendingSlideSound } from '@ordo/live-state';
import type { OutputHealthEntry } from '@ordo/protocol';
import { useMemo, useState } from 'react';
import { openContextMenu } from '../../components/ContextMenu.tsx';
import { Kbd } from '../../components/fields.tsx';
import { Icon } from '../../components/Icons.tsx';
import { Menu } from '../../components/Menu.tsx';
import { useHubNow } from '../../hooks.ts';
import { HoldGuard } from '../../lib/confirm.ts';
import { keyOf, withKey } from '../../lib/keyLabel.ts';
import { mediaTimes } from '../../lib/mediaTimes.ts';
import { controller, dispatch, MUTE_DB } from '../../services/controller.ts';
import { CLEAR_HOLD_MS, useSurfaces } from '../../services/surfaces.ts';
import { useLibrary } from '../../state/library.ts';
import { useLive } from '../../state/live.ts';
import type { OperatorPlaylist } from './useOperatorPlaylist.ts';

function masterHealth(
  h: Record<string, OutputHealthEntry>,
  masterId?: string,
): OutputHealthEntry | undefined {
  if (masterId && h[masterId]) return h[masterId];
  return Object.values(h).find((x) => x.meters?.length || x.mediaDurationMs !== undefined);
}

/** Slim 46px broadcast console switcher strip (design/30 §5.1). */
export function LayerBar({ op }: { op: OperatorPlaylist }) {
  const now = useHubNow(250);
  const s = useLive((x) => x.state);
  const health = useLive((x) => x.health);
  const clearUntil = useLive((x) => x.clearAllUntil);
  const audio = useLibrary((x) => x.data.settings.audio);
  const timeZone = useLibrary((x) => x.data.settings.general.timeZone);
  const outputs = useLibrary((x) => x.data.settings.outputs);
  const keymap = useLibrary((x) => x.data.settings.keymap);
  const midiPresets = useLibrary((x) => x.data.settings.surfaces.midiPresets ?? []);
  const midiReady = useSurfaces((x) => x.midiReady);
  const [holdingClear, setHoldingClear] = useState(false);
  const blankKey = keyOf(keymap, 'clearSlide');
  const bibleKey = keyOf(keymap, 'biblePassage');
  const ctl = controller();
  const L = s.layers;
  const liveCue = s.live !== undefined ? s.cues[s.live] : undefined;
  const canRestoreSlide = !s.black && !L.slide.content && liveCue?.kind === 'slide';
  const slideActiveOrRestorable = Boolean(L.slide.content || canRestoreSlide || s.blankText || s.passage);
  const bgName = L.background.content ? op.media(L.background.content.mediaId)?.name : undefined;
  const mediaC = L.media.content;
  const audioC = s.audio.content;
  const audioRec = audioC ? op.media(audioC.mediaId) : undefined;
  const mediaRec = mediaC ? op.media(mediaC.mediaId) : undefined;
  const master = masterHealth(health, outputs.find((o) => o.audioMaster)?.id);
  const t = mediaTimes(s, now, (mediaC ? mediaRec : audioRec)?.durationMs, master);
  const drawn = t ? undefined : liveCountdown(s, timeZone);
  const target = mediaPlayTarget(s);
  const waiting = target === 'slideSound' ? pendingSlideSound(s) : undefined;
  const waitingName = waiting ? (op.media(waiting.sound.mediaId)?.name ?? 'slide sound') : undefined;
  const playing =
    target === 'video' ? mediaC?.state === 'playing' : target === 'audio' && audioC?.state === 'playing';
  const muted = audio.masterDb <= MUTE_DB + 1;
  const propsList: string[] = [];
  if (s.props.logo) propsList.push('Logo');
  if (s.props.countdownTimerId) propsList.push('Countdown');
  const pending = clearUntil !== undefined && clearUntil > Date.now();
  const activeLayerCount =
    (L.background.content ? 1 : 0) +
    (L.lowerThird.content ? 1 : 0) +
    (mediaC ? 1 : 0) +
    (audioC ? 1 : 0) +
    (propsList.length > 0 ? 1 : 0);

  const hold = useMemo(() => new HoldGuard(CLEAR_HOLD_MS), []);
  const clearDown = () => {
    setHoldingClear(true);
    dispatch({ id: 'clearAll' });
    hold.down(() => {
      setHoldingClear(false);
      if (useLive.getState().clearAllUntil !== undefined) dispatch({ id: 'clearAll' });
    });
  };
  const clearUp = () => {
    setHoldingClear(false);
    hold.cancel();
  };

  return (
    <div className="layerbar-console">
      <Menu
        label={activeLayerCount ? `Clear layer (${activeLayerCount})` : 'Clear layer'}
        title="Clear active layers other than the slide"
        items={[
          {
            label: bgName ? `Clear background (${bgName})` : 'Clear background',
            name: 'Clear background',
            disabled: !L.background.content,
            onSelect: () => ctl?.clear('background'),
          },
          {
            label: L.lowerThird.content?.text
              ? `Clear banner (${L.lowerThird.content.text.slice(0, 28)})`
              : 'Clear banner',
            shortcut: keyOf(keymap, 'clearLowerThird'),
            name: 'Clear banner',
            disabled: !L.lowerThird.content,
            onSelect: () => dispatch({ id: 'clearLowerThird' }),
          },
          {
            label: mediaRec ? `Clear media (${mediaRec.name})` : 'Clear media',
            name: 'Clear media',
            disabled: !mediaC,
            onSelect: () => ctl?.clear('media'),
          },
          {
            label: audioRec ? `Stop audio (${audioRec.name})` : 'Stop audio',
            name: 'Stop audio',
            disabled: !audioC,
            onSelect: () => ctl?.clear('audio'),
          },
          {
            label: propsList.length ? `Clear props (${propsList.join(', ')})` : 'Clear props',
            shortcut: keyOf(keymap, 'clearProps'),
            name: 'Clear props',
            disabled: propsList.length === 0,
            onSelect: () => dispatch({ id: 'clearProps' }),
          },
        ]}
      />

      <span className="console-sep" aria-hidden="true" />

      <div className="console-transport">
        <button
          type="button"
          className="icon-btn"
          disabled={!target}
          onClick={() => dispatch({ id: 'mediaPlayPause' })}
          title={withKey(
            waitingName ? `Start ${waitingName}` : playing ? 'Pause' : 'Play',
            keyOf(keymap, 'mediaPlayPause'),
          )}
          aria-label={playing ? 'Pause media' : 'Play media'}
        >
          <Icon name={playing ? 'pause' : 'play'} size={12} />
        </button>
        <button
          type="button"
          className="icon-btn"
          disabled={!mediaC && !audioC && !waiting}
          onClick={() => dispatch({ id: 'mediaRestart' })}
          title={withKey('Restart media', keyOf(keymap, 'mediaRestart'))}
          aria-label="Restart media"
        >
          <Icon name="restart" size={12} />
        </button>
        <span
          className="console-time"
          title={drawn ? `Time left on the countdown (${drawn.name})` : 'Elapsed / remaining'}
        >
          {t
            ? `${formatDuration(t.pos)}${t.dur ? ` / -${formatDuration(t.dur - t.pos)}` : ''}`
            : drawn
              ? `-${formatDuration(drawn.targetMs - now)}`
              : '--:--'}
        </span>
        <button
          type="button"
          className="small"
          disabled={!audioC}
          title={audioC ? undefined : 'No sound from the playlist is playing'}
          onClick={() => ctl?.clear('audio')}
        >
          Stop audio
        </button>
      </div>

      <span className="spacer" />
      {/* Beside the spacer, which gives it its room: nothing else moves. */}
      {master?.audio === 'lost' && <span className="tag red">Sound device lost</span>}

      {midiReady && midiPresets.length > 0 && (
        <>
          <div className="row" style={{ gap: 4, flexShrink: 0 }}>
            {midiPresets.length <= 4 ? (
              midiPresets.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className="small"
                  title={`Lighting: ${p.name}`}
                  style={{ borderLeft: p.color ? `3px solid ${p.color}` : undefined }}
                  onClick={() => dispatch({ id: 'midiPreset', arg: p.id })}
                >
                  <Icon name="lights" size={11} />
                  {p.name}
                </button>
              ))
            ) : (
              <Menu
                label="Lights"
                items={midiPresets.map((p) => ({
                  label: p.name,
                  onSelect: () => dispatch({ id: 'midiPreset', arg: p.id }),
                }))}
              />
            )}
          </div>
          <span className="console-sep" aria-hidden="true" />
        </>
      )}

      <div className="console-audio">
        <button
          type="button"
          className="icon-btn"
          onClick={() => dispatch({ id: 'audioMasterDown' })}
          title="Master volume down"
          aria-label="Master volume down"
        >
          <Icon name="minus" size={11} />
        </button>
        <span
          className="mono small"
          style={{
            minWidth: 48,
            textAlign: 'center',
            color: muted ? 'var(--red)' : 'var(--fg)',
            fontWeight: muted ? 700 : 500,
          }}
        >
          {muted ? 'MUTED' : `${audio.masterDb.toFixed(0)} dB`}
        </span>
        <button
          type="button"
          className="icon-btn"
          onClick={() => dispatch({ id: 'audioMasterUp' })}
          title="Master volume up"
          aria-label="Master volume up"
        >
          <Icon name="plus" size={11} />
        </button>
        <button
          type="button"
          className={`small ${muted ? 'danger' : ''}`}
          onClick={() => dispatch({ id: 'audioMute' })}
          title={muted ? 'Unmute' : 'Mute'}
        >
          <Icon name={muted ? 'volumeMute' : 'volume'} size={12} />
          <span className="steady-label" data-widest="Unmute">
            {muted ? 'Unmute' : 'Mute'}
          </span>
        </button>
      </div>

      <span className="console-sep" aria-hidden="true" />

      <button
        type="button"
        className="small tactical-btn"
        disabled={s.mode !== 'live'}
        aria-pressed={!!s.passage}
        onClick={() => dispatch({ id: 'biblePassage' })}
        data-bible={s.passage ? 'on' : 'off'}
        title={
          s.passage
            ? 'Take the Bible passage off: the slide under it is there again'
            : 'A Bible passage in the place of the slide, and then back to it'
        }
      >
        <span className="steady-label" data-widest="Back to slide">
          {s.passage ? 'Back to slide' : 'Bible'}
        </span>
        {bibleKey && <Kbd>{bibleKey}</Kbd>}
      </button>

      <button
        type="button"
        className={`small tactical-btn${s.blankText || canRestoreSlide ? ' on' : ''}`}
        disabled={!slideActiveOrRestorable}
        aria-pressed={Boolean(s.blankText || canRestoreSlide)}
        onClick={() => dispatch({ id: 'clearSlide' })}
        onContextMenu={(e) => {
          openContextMenu(
            e,
            [
              {
                label: 'Blank slide',
                shortcut: keyOf(keymap, 'clearSlide'),
                disabled: !L.slide.content,
                onSelect: () => ctl?.clear('slide'),
              },
              {
                label: s.blankText ? 'Show slide' : 'Hold blank',
                shortcut: keyOf(keymap, 'toggleBlankText'),
                disabled: s.mode !== 'live',
                onSelect: () => dispatch({ id: 'toggleBlankText' }),
              },
              ...(canRestoreSlide && !s.blankText && s.live !== undefined
                ? [
                    {
                      label: 'Show slide now',
                      onSelect: () => ctl?.go(s.live!),
                    },
                  ]
                : []),
            ],
            { ariaLabel: 'Blank slide actions' },
          );
        }}
        data-blank-slide
        data-blank-state={s.blankText ? 'held' : canRestoreSlide ? 'blank' : 'showing'}
        title={
          s.blankText
            ? 'The words stay hidden until you press this again'
            : canRestoreSlide
              ? 'The slide is blank; the next one shows. Press again to stay blank from slide to slide, or right-click to show it now.'
              : 'Hide the words and keep the background. Press again to stay blank from slide to slide.'
        }
      >
        <span className="steady-label" data-widest="Blank slide">
          {s.blankText ? 'Show slide' : canRestoreSlide ? 'Hold blank' : 'Blank slide'}
        </span>
        {blankKey && <Kbd>{blankKey}</Kbd>}
      </button>

      <button
        type="button"
        className={`danger clear-all clear-all-console tactical-btn${pending ? ' pending' : ''}${holdingClear ? ' holding' : ''}`}
        onPointerDown={clearDown}
        onPointerUp={clearUp}
        onPointerLeave={clearUp}
        onPointerCancel={clearUp}
        onKeyDown={(e) => {
          // A mouse press leaves the focus here: while a service is live, Space stays the next-slide key (the
          // keyboard driver takes it), as on every other button of the bar; only Enter presses this one.
          if (e.key === 'Enter' || (e.key === ' ' && s.mode !== 'live')) {
            e.preventDefault();
            dispatch({ id: 'clearAll' });
          }
        }}
        title="Black on every screen: press twice, or hold for a second"
      >
        <span className="hold-fill" aria-hidden="true" />
        <span className="steady-label" data-widest="Press again">
          {pending ? 'Press again' : 'Clear all'}
        </span>
        {keyOf(keymap, 'clearAll') && <Kbd>{keyOf(keymap, 'clearAll')}</Kbd>}
      </button>
    </div>
  );
}
