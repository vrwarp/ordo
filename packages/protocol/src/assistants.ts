/** Assistants such as Claude that read ordo for somebody (design/52): the routes, and what the pages ask of the hub. */
import { z } from 'zod';

export const ASSISTANT_ROUTES = {
  /** The address people give their assistant, with the hub's own in front (MCP over HTTP). */
  mcp: '/mcp',
  authorize: '/mcp/authorize',
  token: '/mcp/token',
  revoke: '/mcp/revoke',
  /** GET what an assistant asks for, POST the answer: `#/assistant/<id>`. */
  asks: '/assistants/asks',
  /** GET one's own (an admin: everybody's, with `?all=1`), DELETE one of them. */
  list: '/assistants',
  settings: '/assistants/settings',
  /** PUT a picture for an assistant's slides, with the key of a link it was given: `#/picture/<key>`. */
  pictures: '/assistants/pictures',
} as const;

/** Off until an admin turns it on. `lyrics`: whether the words and chords of songs may be read. */
export const AssistantSettings = z.object({ enabled: z.boolean(), lyrics: z.boolean() }).strict();
export type AssistantSettings = z.infer<typeof AssistantSettings>;
/** GET /assistants/settings. */
export type AssistantSettingsRes = AssistantSettings & {
  /** What people paste into their assistant. */
  address: string;
};

/** What the page of a sign-in shows before somebody says yes. */
export type AssistantAsk = {
  /** "Claude", as its maker's own page says. */
  name: string;
  /** Whose page that is: claude.ai. */
  maker: string;
  /** Where the browser goes back to. */
  returnsTo: string;
  lyrics: boolean;
  /** It may read songs and plans: this person opens Booth. */
  songs?: true;
  /** It may also make decks, and change those nobody else has (on trial). */
  decks?: true;
};
export const AssistantAnswer = z.object({ allow: z.boolean() }).strict();
export type AssistantAnswerRes = { to: string };
/** A picture that came through a link. */
export type AssistantPictureRes = { id: string; name: string; width?: number; height?: number };

export type AssistantRow = {
  id: string;
  name: string;
  /** Whose it is, in an admin's list. */
  person?: string;
  since: string;
  lastUsed?: string;
};

/** Why an assistant was sent away before anybody was asked: `#/assistant/<code>`. */
export const ASSISTANT_ERRORS = ['off', 'unknown-assistant', 'bad-request', 'busy'] as const;
export type AssistantError = (typeof ASSISTANT_ERRORS)[number];
