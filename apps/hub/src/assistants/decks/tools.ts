/** The tools for decks (design/52 §5.2): find, read, write and see. On trial: only where ORDO_ASSISTANT_DECKS is set. */
import type { McpServer } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Grant } from '../store.ts';
import { readChanges, type Said, type Workshop } from './workshop.ts';

export const DECKS_WORDS = `You can also make and change slide decks (the ordo_*_decks and ordo_*_slides tools). You design them: every slide is a free 1920 x 1080 canvas.
Design for a room: people read from 20 meters. Few words, 60 px and more for what is read, 36 px the very least. One idea on a slide. Strong contrast. Choose type, color and composition for this talk, and keep them through the deck.
After every change you get pictures of the slides. They are small on purpose: what you cannot read in them, nobody in the room can. Look at them, mend what is not right, and look again before you say that it is done.
Work on at most five or six slides in a call. Give what you will change later an id of your own.
A passage of the Bible is an element of type passage with its reference: ordo puts in the words. Do not type verses from memory.
Only private decks of the person are changed. Anything else is worked on in a copy (ordo_create_deck with copy_of). Nothing here shares or deletes a deck.`;

/** All that can be written, in words: as a schema it would be some 15,000 tokens before anybody has asked anything. */
const FORMAT = `CHANGES, each {"do": ...}. slide and after: an id, or a number from 1; after also "start" or "end".
- add: id, after, background, elements (the first lies at the bottom), notes, transition, seconds (goes on by itself, for loops)
- change: slide, clear true (takes everything off first), background, set [{"id":"title","size":150}: only what becomes different], add [elements], remove [ids], order [ids, bottom to top], notes, transition, seconds, hidden
- duplicate: slide, id, after. move: slide, after. remove: slide.
transition: {"style":"fade|cut|push|wipe|cover|circle|dissolve|...","ms":600,"from":"l|r|u|d"}

ELEMENTS. Px of 1920 x 1080; colors "#rrggbb" or "#rrggbbaa". All have type, x, y, w, h (needed when new), and may have id, rotate, opacity, alt, enter {"effect":"fade|wipe|fly|zoom|float|...","on":"click|with|after","ms":500,"from":"l","by_line":true}.
- text: text (**bold**, *italic*, \\n), size, font (ordo_find_decks what:"fonts" lists them; Inter is always there), weight 100-900, italic, color, align left|center|right, valign top|middle|bottom, line_height 1.2, letter_spacing px, uppercase, bullets true|"number"|"–", paragraph_gap px, spans [{"find":"grace","color","size","weight","font","italic","underline","strike","highlight"}], text_shadow true|{x,y,blur,color}, outline {color,width}, text_gradient, padding, fill and radius (behind the box), shrink true (until it fits)
- passage: ref "Psalm 46:10-11", translation "WEB-P" (default), numbers false, reference false or reference_size (the line that says where it is from), spans; and the looks of text, without its bullets
- shape: shape "rect|ellipse|line" or a PowerPoint preset (triangle, roundRect, star5, heart, chevron, rightArrow, arc, donut, cloud, wave ...), or path "M0 0L100 50Z" with view [100,100] (any SVG path, filled even-odd; for icons, art, curves); fill, gradient, stroke {color,width,dash}, radius, shadow, glow {color,radius}, soft_edge, flip_h, flip_v. A line is level, across the middle of its box.
- image: media (id from ordo_add_pictures, or ordo_find_decks what:"pictures"), fit cover|contain|stretch, radius, shape (cut to it), brightness -1 to 1, shadow
- qr: text (the link it opens). Always black on white with its edge, and square; 300 px and more, so that the last row can scan it
- table: rows [["a","b"]], header, columns [widths], size, font, color, align, header_fill, header_color, fill, stripe, line
- chart: kind column|bar|line|area|pie|doughnut, categories, series [{"name","values","color"}], colors (one for each bar or slice), stacked, values, legend, axis false, size, font, color
gradient: {"colors":["#000","#fff"] or [["#000",0],["#fff",0.4]],"angle":90 (top to bottom)} or {"radial":true,"center":[0.5,0.5],...}
background: "#0b1d33", a gradient, or {"media":"<id>"}`;

export function deckTools(
  server: McpServer,
  shop: Workshop,
  grant: Grant,
  host: string,
  answer: (
    name: string,
    make: () => Said | Promise<Said>,
  ) => Promise<{
    content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
    isError?: boolean;
  }>,
): void {
  const read = { readOnlyHint: true, idempotentHint: true, openWorldHint: false };
  const which = z.union([z.number().int().min(1), z.string().max(200)]);
  server.registerTool(
    'ordo_find_decks',
    {
      title: 'Find decks, templates and pictures',
      description:
        'Find slide decks by words in their title or on their slides, the church’s templates, or pictures and clips to put on slides. Newest first. Says which decks can be changed and which only read and copied.',
      annotations: read,
      inputSchema: z.object({
        query: z.string().max(200).optional(),
        what: z.enum(['decks', 'templates', 'pictures', 'fonts']).optional().describe('Default decks'),
      }),
    },
    async (q) => answer('ordo_find_decks', () => ({ text: shop.find(grant, q) })),
  );
  server.registerTool(
    'ordo_read_slides',
    {
      title: 'Read a deck',
      description:
        'Read a deck: without slides its outline, with slides everything on them, as ordo_edit_deck takes it, and their speaker notes. Verses of licensed translations are given in the WEB-P, with a notice.',
      annotations: read,
      inputSchema: z.object({
        deck: z.string().max(200),
        slides: z.array(which).max(20).optional().describe('numbers from 1, or ids'),
      }),
    },
    async (q) => answer('ordo_read_slides', () => ({ text: shop.read(grant, q, host) })),
  );
  server.registerTool(
    'ordo_see_slides',
    {
      title: 'See slides',
      description:
        'Pictures of up to 6 slides, drawn as the screens draw them, and what measuring found: words past their box, too small, over each other or hard to see.',
      annotations: read,
      inputSchema: z.object({ deck: z.string().max(200), slides: z.array(which).min(1).max(6) }),
    },
    async (q) => answer('ordo_see_slides', () => shop.see(grant, q)),
  );
  server.registerTool(
    'ordo_add_pictures',
    {
      title: 'Add pictures',
      description: `Gives a link, good for 15 minutes and 20 pictures, that adds photos or other pictures to the person's own library in Decks, for image elements and backgrounds. Give it to the person, who opens it and chooses files. If you can send files yourself, the answer says how.
For shapes, icons and drawings use the shape element, and for QR codes the qr element.`,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: z.object({}),
    },
    async () => answer('ordo_add_pictures', () => shop.addPictures(grant, host)),
  );
  server.registerTool(
    'ordo_create_deck',
    {
      title: 'Start a deck',
      description:
        'Start a new private deck: empty, or a copy of a deck or a template (copy_of). Then put slides on it with ordo_edit_deck. Gives its id, rev and link, and the slides of a copy, which keep their ids.',
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: z.object({
        title: z.string().min(1).max(200),
        copy_of: z.string().max(200).optional().describe('the id of a deck or a template'),
      }),
    },
    async (q) => answer('ordo_create_deck', () => shop.create(grant, q, host)),
  );
  server.registerTool(
    'ordo_edit_deck',
    {
      title: 'Change a deck',
      description: `Put slides on a deck, or change what is there. Changes are made in order, all or none, and saved as one version that can be undone in ordo. Answers with pictures of the slides that changed.
Example: {"deck":"<id>","rev":1,"changes":[{"do":"add","id":"s1","background":"#0b1d33","elements":[{"type":"text","id":"title","x":120,"y":340,"w":1680,"h":400,"text":"Be still","size":220,"weight":800,"color":"#ffffff","valign":"middle","spans":[{"find":"still","color":"#ffd166"}]}]}]}

${FORMAT}`,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
      inputSchema: z.object({
        deck: z.string().max(200),
        rev: z.number().int().describe('the rev you read or were last given'),
        title: z.string().max(200).optional().describe('another title'),
        changes: z
          .array(z.looseObject({ do: z.enum(['add', 'change', 'duplicate', 'move', 'remove']) }))
          .max(40)
          .describe('as the description says'),
        look: z.boolean().optional().describe('false: no pictures'),
      }),
    },
    async (q) =>
      answer('ordo_edit_deck', () => shop.edit(grant, { ...q, changes: readChanges(q.changes) }, host)),
  );
}
