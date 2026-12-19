/** Shared slides for the 0.18 selection and grouping tests (marquee, select all, group, inside, scale). */
import {
  type Box,
  DEFAULT_THEME,
  type ImageObject,
  type Presentation,
  type ShapeObject,
  type Slide,
  type SlideObject,
  type TextObject,
} from '@ordo/domain';

export const B = (x: number, y: number, w: number, h: number, rotation = 0): Box => ({
  x,
  y,
  w,
  h,
  rotation,
});

export const backdrop = (): ShapeObject => ({
  id: 'bg',
  type: 'shape',
  box: B(0, 0, 1920, 1080),
  shape: 'rect',
  fill: { r: 255, g: 255, b: 255, a: 1 },
  opacity: 1,
  radius: 0,
  origin: { src: 'pptx', role: 'bg' },
});

export const textBox = (id: string, box: Box, extra: Partial<TextObject> = {}): TextObject => ({
  id,
  type: 'text',
  box,
  text: `Text ${id}`,
  style: { ...DEFAULT_THEME.textBoxDefaults, fontSizePx: 64 },
  opacity: 1,
  ...extra,
});

export const rect = (id: string, box: Box, extra: Partial<ShapeObject> = {}): ShapeObject => ({
  id,
  type: 'shape',
  box,
  shape: 'rect',
  fill: { r: 31, g: 78, b: 121, a: 1 },
  opacity: 1,
  radius: 0,
  ...extra,
});

export const picture = (id: string, box: Box, extra: Partial<ImageObject> = {}): ImageObject => ({
  id,
  type: 'image',
  box,
  mediaId: 'm1',
  fit: 'cover',
  opacity: 1,
  radius: 0,
  ...extra,
});

export const deckOf = (objects: SlideObject[]): Presentation => ({
  id: 'p1',
  rev: 2,
  title: 'Notices',
  kind: 'slides',
  meta: { tags: [] },
  sections: [{ id: 'sec', label: 'Main', short: 'M', slides: [{ id: 's1', objects } as Slide] }],
  arrangements: [{ id: 'a', name: 'Default', sectionIds: ['sec'] }],
  archived: false,
});

export const objectsOf = (p: Presentation): SlideObject[] => p.sections[0]!.slides[0]!.objects;
