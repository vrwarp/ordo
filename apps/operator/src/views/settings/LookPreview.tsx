import {
  DEFAULT_LYRIC_STYLE,
  type LiveState,
  type Look,
  parseLyrics,
  rgbaCss,
  type Slide,
  songFromParsed,
} from '@ordo/domain';
import { drawSlide2D, propsModel, rasterProps } from '@ordo/renderer';
import { useEffect, useRef, useState } from 'react';
import { SegmentedControl } from '../../components/fields.tsx';
import { useFontGeneration } from '../../services/fonts.ts';

const SAMPLE = songFromParsed(
  parseLyrics(
    'Verse 1\nAmazing grace how sweet the sound\nThat saved a wretch like me\n\nChorus\nMy chains are gone\nI have been set free',
  ),
  {
    linesPerSlide: 2,
  },
);

const SAMPLE_SONG_SLIDE: Slide = {
  ...SAMPLE.sections[0]!.slides[0]!,
  notes: 'Key: G · Capo 2 | Build drums into Chorus',
};
const SAMPLE_SONG_NEXT = SAMPLE.sections[1]!.slides[0]!;

const SAMPLE_SERMON_SLIDE: Slide = {
  id: 'sample-sermon-1',
  objects: [
    {
      id: 't1',
      type: 'text',
      box: { x: 120, y: 340, w: 1680, h: 360, rotation: 0 },
      text: 'The Good Shepherd\nJohn 10:11–15',
      style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 84 },
      opacity: 1,
    },
  ],
  notes:
    '• Welcome everyone to week 3 of our Gospel of John series\n• **Jesus lays down His life** willingly — not a hired hand\n• [PAUSE] Invite congregation to open John 10:11',
};

const SAMPLE_SERMON_NEXT: Slide = {
  id: 'sample-sermon-2',
  objects: [
    {
      id: 't2',
      type: 'text',
      box: { x: 120, y: 340, w: 1680, h: 360, rotation: 0 },
      text: '1. Known by Name\n“I know my own and my own know me”',
      style: { ...DEFAULT_LYRIC_STYLE, fontSizePx: 72 },
      opacity: 1,
    },
  ],
};

const SAMPLE_COUNTDOWN_NOW = Date.UTC(2026, 10, 1, 9, 55, 0);
const SAMPLE_COUNTDOWN_STATE: LiveState = {
  seq: 1,
  mode: 'live',
  cues: [],
  audio: { content: null, seq: 0, at: 0 },
  layers: {
    background: { content: null, seq: 0, at: 0 },
    slide: { content: null, seq: 0, at: 0 },
    lowerThird: { content: null, seq: 0, at: 0 },
    media: { content: null, seq: 0, at: 0 },
  },
  black: false,
  props: { logo: false, countdownTimerId: 'preview-cd', seq: 1, at: 0 },
  timers: {
    'preview-cd': {
      id: 'preview-cd',
      spec: { kind: 'countdownTo', timeOfDay: '10:00', label: 'Service starts' },
      running: true,
      startedAt: SAMPLE_COUNTDOWN_NOW - 5 * 60_000,
    },
  },
  messages: [],
};

/** A sample slide as a screen with this look draws it, with the countdown over it. */
export function LookPreview({ look, width = 480 }: { look: Look; width?: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const fontGen = useFontGeneration();
  const [sample, setSample] = useState<'slides' | 'song'>(look.kind === 'stage' ? 'slides' : 'song');

  // biome-ignore lint/correctness/useExhaustiveDependencies: redraw when the canvas fonts change
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    ctx.fillStyle = rgbaCss(look.clearColor);
    ctx.fillRect(0, 0, c.width, c.height);
    if (look.layers.background.visible && look.kind !== 'stage') {
      ctx.fillStyle = '#161b24';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    const isSong = sample === 'song';
    const scale = c.width / 1920;
    drawSlide2D(ctx, isSong ? SAMPLE_SONG_SLIDE : SAMPLE_SERMON_SLIDE, {
      scale,
      look,
      isSong,
      presentationKind: sample,
      nextSlide: isSong ? SAMPLE_SONG_NEXT : SAMPLE_SERMON_NEXT,
    });
    if (look.layers.props.countdown && look.kind !== 'stage') {
      const model = propsModel(SAMPLE_COUNTDOWN_STATE, look, {
        now: SAMPLE_COUNTDOWN_NOW,
        timeZone: 'UTC',
        clock24h: false,
      });
      rasterProps(ctx, model, scale, () => undefined, look.clearColor);
    }
  }, [look, fontGen, sample]);

  return (
    <div className="col" style={{ gap: 6, width, maxWidth: '100%' }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <span className="muted small">Example</span>
        <SegmentedControl
          size="xs"
          ariaLabel="Sample"
          value={sample}
          options={[
            { value: 'slides', label: 'Sermon' },
            { value: 'song', label: 'Song' },
          ]}
          onChange={setSample}
        />
      </div>
      <canvas
        ref={ref}
        width={480}
        height={270}
        style={{ width: '100%', borderRadius: 3, border: '1px solid var(--line)' }}
      />
    </div>
  );
}
