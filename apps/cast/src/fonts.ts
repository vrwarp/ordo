import { type Font, LOOK_MAIN, type Slide } from '@ordo/domain';
import { type AssetJob, FontResolver, installFontEnv, jobFontFamilies, standInFields } from '@ordo/renderer';
import { emojiOf } from './emoji.ts';
import type { Hub } from './hub.ts';

/** The families a slide draws with. */
const familiesOf = (slide: Slide) =>
  jobFontFamilies({ kind: 'slide', slide, look: LOOK_MAIN, isSong: false } as AssetJob);

/** In every list of fonts the renderer makes, after the deck's and ordo's own; no TV has it. */
const EMOJI_FAMILY = 'Segoe UI';
/** Characters: past it the font starts again with those of one slide. */
const EMOJI_MOST = 300;

/** The deck's fonts on the TV: only the families of the slide that is up and of the next are asked for. */
export class Fonts {
  private hub: Hub;
  private resolver: FontResolver;
  private list?: { of: string; got: Promise<Font[]> };
  private families: string[][] = [];
  private emoji?: { has: Set<string>; face: FontFace };

  /** `late`: a font that failed at first is there now, so what was drawn without it is to be drawn again. */
  constructor(hub: Hub, late: () => void) {
    this.hub = hub;
    this.resolver = new FontResolver({
      set: document.fonts,
      data: async (f) => new Response(await this.hub.file(f.hash)).arrayBuffer(),
    });
    installFontEnv(this.resolver);
    this.resolver.onChange((c) => c.late && late());
  }

  /** Loads what `slide` needs. Answers with the deck whose own fonts draw it, if it has some. */
  async ready(rev: number, generation: number, slide: Slide): Promise<string | undefined> {
    const of = `${rev}|${generation}`;
    if (this.list?.of !== of) {
      const got = this.hub.text(`fonts?rev=${rev}`).then((t) => JSON.parse(t) as Font[]);
      const mine = { of, got };
      this.list = mine;
      got.catch(() => {
        if (this.list === mine) this.list = undefined;
      });
    }
    const all = await this.list.got;
    // Without ordo's own font before it in the list, the digits of a keycap (1️⃣) would stand in for every digit.
    const own = all.some((f) => f.family.trim().toLowerCase() === 'inter');
    await this.withEmoji(own ? emojiOf(slide) : emojiOf(slide).replace(/[0-9#*]/g, ''));
    this.families = [familiesOf(slide), ...this.families].slice(0, 2);
    const wanted = new Set(['inter', ...this.families.flat()]);
    await this.resolver.sync(
      all
        .filter((f) => wanted.has(f.family.trim().toLowerCase()))
        .map((f) => ({
          family: f.family,
          weight: f.weight,
          style: f.style,
          hash: f.file.hash,
          ...(f.scope ? { scope: f.scope } : {}),
          ...(f.standIn && f.unicodeRange ? { unicodeRange: f.unicodeRange } : {}),
          ...standInFields(f),
        })),
    );
    return all.find((f) => f.scope)?.scope;
  }

  /** The TV has no emoji: the hub makes a font of those that are on the slides so far. */
  private async withEmoji(chars: string): Promise<void> {
    const old = this.emoji;
    if ([...chars].every((c) => old?.has.has(c))) return;
    let has = new Set([...(old?.has ?? []), ...chars]);
    if (has.size > EMOJI_MOST) has = new Set(chars);
    const file = await this.hub.emoji([...has].join(''));
    const face = await new FontFace(EMOJI_FAMILY, await new Response(file).arrayBuffer()).load();
    document.fonts.add(face);
    if (old) document.fonts.delete(old.face);
    this.emoji = { has, face };
  }
}
