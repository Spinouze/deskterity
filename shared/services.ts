import type { Task, ToolInfo } from './protocol.ts';

/** The work that needs a special tool: most AIs only write. */
export const MEDIA = ['image', 'video', 'sound'] as const satisfies Task[];
export type MediaTask = (typeof MEDIA)[number];
export const isMedia = (task: string): task is MediaTask =>
  (MEDIA as readonly string[]).includes(task);

/** An online service that makes media, with the account and the credits of the person. */
export interface Service {
  /** The name of its tool in the configuration. */
  id: string;
  name: string;
  /** Its official MCP address, checked on 2026-12-24. */
  url: string;
  makes: MediaTask[];
  color: string;
}

export const SERVICES: Service[] = [
  {
    id: 'higgsfield',
    name: 'Higgsfield',
    url: 'https://mcp.higgsfield.ai/mcp',
    makes: ['image', 'video'],
    color: '#c8f031',
  },
  {
    id: 'kling',
    name: 'Kling',
    url: 'https://kling.ai/mcp',
    makes: ['image', 'video'],
    color: '#9b7bff',
  },
  {
    id: 'runway',
    name: 'Runway',
    url: 'https://mcp.runway.team',
    makes: ['image', 'video'],
    color: '#5ecfd6',
  },
  {
    id: 'elevenlabs',
    name: 'ElevenLabs',
    url: 'https://api.elevenlabs.io/v1/mcp',
    makes: ['sound'],
    color: '#e8e2d6',
  },
];

/** A way to make media that needs neither another AI nor an MCP server. The cheapest first. */
export interface Direct {
  /** Its name in the configuration. */
  ref: string;
  name: string;
  makes: MediaTask[];
  color: string;
}
/** The official API of Google, paid by use with a key of the person. */
export const GOOGLE_API = 'api/google';
/** The Gemini app, included in the subscription: the person presses the buttons. */
export const GEMINI_APP = 'app/gemini';
/** LTX-2.5 on the graphics card of the person: free, and without the internet. */
export const OWN_CARD = 'pc/ltx';
export const DIRECT: Direct[] = [
  { ref: OWN_CARD, name: 'LTX-2.5', makes: ['video'], color: '#f0a35e' },
  { ref: GOOGLE_API, name: 'Google API', makes: ['image', 'video'], color: '#5b9bf5' },
  { ref: GEMINI_APP, name: 'Gemini app', makes: ['image', 'video'], color: '#4f8df5' },
];
export const isDirect = (ref: string): boolean => DIRECT.some((one) => one.ref === ref);

const OTHER_COLOR = '#b9a3e3';

/** How a tool is shown, from its name in the configuration. */
export function faceOf(tool: string): { name: string; color: string } {
  const known = DIRECT.find(({ ref }) => ref === tool) ?? SERVICES.find(({ id }) => id === tool);
  return known ?? { name: tool.charAt(0).toUpperCase() + tool.slice(1), color: OTHER_COLOR };
}

const WORDS: Record<MediaTask, RegExp> = {
  image: /image|photo|picture|illustration/i,
  video: /video/i,
  sound: /audio|sound|speech|music|voice/i,
};

/** Whether a tool seems able to do this work, from what it says about itself. */
export function canMake(task: MediaTask, { target, tools }: ToolInfo): boolean {
  const service = SERVICES.find(({ url }) => url === target);
  return service?.makes.includes(task) === true || tools.some((name) => WORDS[task].test(name));
}
