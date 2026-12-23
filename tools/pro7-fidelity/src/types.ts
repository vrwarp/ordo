import type { Slide } from '@ordo/domain';
import type { InkScore } from './ink.ts';

export type RgbaImage = {
  width: number;
  height: number;
  /** Straight RGBA, length = width * height * 4. */
  data: Uint8Array;
};

export type Pro7FeatureTag =
  | 'gradientFill'
  | 'docBackground'
  | 'drawsBgColor'
  | 'textLineMask'
  | 'emptyRtfShape'
  | 'elShadow'
  | 'textShadow'
  | 'elFeather'
  | 'strokeBorder'
  | 'customPath'
  | 'nonRectShape'
  | 'mediaFill'
  | 'mediaCrop'
  | 'customImageBounds'
  | 'videoBg'
  | 'transparentPlate'
  | 'rtfMixedRuns'
  | 'rtfBullets'
  | 'rtfOutline'
  | 'textMargins'
  | 'textScaleToFit'
  | 'untitledDoc'
  | Pro7ReferenceTag;

/** Tags the reference mode adds (`reference-tags.ts`). */
export type Pro7ReferenceTag =
  | 'highlight'
  | 'hollowText'
  | 'textGradient'
  | 'allCaps'
  | 'letterSpacing'
  | 'tightLines'
  | 'underlineStrike'
  | 'rotated'
  | 'translucent'
  | 'oneWordPerLine'
  | 'singleLineText'
  | 'scaleFontToFit'
  | 'chords'
  | 'linkedText'
  | 'liveText'
  | 'visibilityLink'
  | 'windowsRtf'
  | 'rtlText'
  | 'cjkText'
  | 'fontSubstituted'
  | 'mediaPlaceholder';

export type SlideDiagnosticSource = {
  slideNumber: number; // 1-based
  cueUuid?: string;
  cueName?: string;
  features: Pro7FeatureTag[];
  /** Sanitized raw protobuf cue/slide structure for subagent inspection. */
  pro7SlideJson: Record<string, unknown>;
  /** The cue shows a camera or another live input behind the slide. */
  liveInput?: boolean;
  /** The decoded slide itself, byte fields included; never written to a report. */
  baseSlide?: Record<string, unknown>;
};

export type BoxMae = {
  objectId: string;
  type: string;
  box: { x: number; y: number; w: number; h: number };
  mae: number;
};

export type SlideScore = {
  n: number; // 1-based slide index
  ssim: number;
  ssimBlack?: number;
  ssimWhite?: number;
  transparentRef: boolean;
  overallMae: number;
  backgroundMae: number;
  alphaMae: number;
  boxMaes: BoxMae[];
  features: Pro7FeatureTag[];
  refPngPath: string;
  ordoPngPath: string;
  ms1920?: number;
  /** The ink metric (reference mode). */
  ink?: InkScore;
};

export type DeckScore = {
  name: string;
  kind: 'sample' | 'synthetic' | 'reference';
  title: string;
  slideCount: number;
  ssim: number;
  minSlideSsim: number;
  perSlide: SlideScore[];
  importNotes: string[];
};

export type FeatureCluster = {
  feature: Pro7FeatureTag;
  slideCount: number;
  meanSsim: number;
  recoverableGain: number;
  worstSlide: { deck: string; n: number; ssim: number };
  /** Mean ink score of its slides, when they have one (reference mode). */
  meanInk?: number;
};

export type SummaryReport = {
  createdAt: string;
  exportCompat: boolean;
  meanSsim: number;
  sampleMeanSsim?: number;
  syntheticMeanSsim?: number;
  totalSlides: number;
  decks: DeckScore[];
  clusters: FeatureCluster[];
};

export type SlideRenderInput = {
  n: number;
  slide: Slide;
  presentationBackgroundMediaId?: string;
  source?: SlideDiagnosticSource;
  refPngPath: string;
};
