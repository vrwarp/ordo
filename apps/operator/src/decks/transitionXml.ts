import type { Transition, TransitionStyle } from '@ordo/domain';

/** How a slide comes in, as PowerPoint writes it: the other way round of `packages/pptx-scene/src/transition.ts`. */

const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
const P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';

type Side = 'l' | 'r' | 'u' | 'd';
const OPPOSITE: Record<Side, Side> = { l: 'r', r: 'l', u: 'd', d: 'u' };

function effect({ name, dir }: TransitionStyle): string {
  const side: Side = dir === 'l' || dir === 'r' || dir === 'u' || dir === 'd' ? dir : 'r';
  // PowerPoint says which way things move, ordo where the new slide comes from.
  const moves = OPPOSITE[side];
  const turns = side === 'l' ? 'r' : 'l';
  switch (name) {
    case 'black':
      return '<p:fade thruBlk="1"/>';
    case 'push':
    case 'wipe':
    case 'cover':
      return `<p:${name} dir="${moves}"/>`;
    case 'uncover':
      return `<p:pull dir="${side}"/>`;
    case 'split':
      return dir === 'u' || dir === 'd'
        ? '<p:split orient="horz" dir="out"/>'
        : `<p:split orient="vert" dir="${dir === 'in' ? 'in' : 'out'}"/>`;
    case 'diamond':
      return dir === 'in' ? '<p:zoom dir="in"/>' : '<p:diamond/>';
    case 'blinds':
      return `<p:blinds dir="${dir === 'l' || dir === 'r' ? 'vert' : 'horz'}"/>`;
    case 'strips':
      return `<p:strips dir="${turns}d"/>`;
    case 'cube':
      return `<p14:prism dir="${turns}"/>`;
    case 'gallery':
    case 'flip':
      return `<p14:${name} dir="${turns}"/>`;
    default:
      return `<p:${name}/>`;
  }
}

/** `p:transition` for a slide, or nothing. PowerPoint before 2010 gets the nearest speed, and a fade for the turns. */
export function transitionXml(t: Transition | undefined): string {
  if (!t) return '';
  if (t.kind === 'cut') return '<p:transition><p:cut/></p:transition>';
  const ms = Math.round(t.ms);
  const spd = ms <= 600 ? 'fast' : ms <= 875 ? 'med' : 'slow';
  const e = t.style ? effect(t.style) : '<p:fade/>';
  return `<mc:AlternateContent xmlns:mc="${MC}"><mc:Choice xmlns:p14="${P14}" Requires="p14"><p:transition spd="${spd}" p14:dur="${ms}">${e}</p:transition></mc:Choice><mc:Fallback><p:transition spd="${spd}">${e.startsWith('<p14:') ? '<p:fade/>' : e}</p:transition></mc:Fallback></mc:AlternateContent>`;
}
