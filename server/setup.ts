import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type {
  CallToolResult,
  ServerNotification,
  ServerRequest,
} from '@modelcontextprotocol/sdk/types.js';
import type { Document } from 'yaml';
import { z } from 'zod';
import { configSchema, OWN_TOOL, toolSchema, type Tool } from '../shared/config.ts';
import type { Task, ToolInfo } from '../shared/protocol.ts';
import { CLIENT } from './client.ts';
import type { Launch } from './launcher.ts';
import { EXTENSIONS, type Made, type Order } from './makers.ts';
import { faceOf, MEDIA, type MediaTask, OWN_CARD } from '../shared/services.ts';
import { fromRef, isAi, toolOf } from '../shared/config.ts';
import { BRANDS } from './crew.ts';
import type { Team } from './team.ts';

export const MAKING = `When the work needs a picture, a video or a sound, make it with the tools make_image, make_video and
make_sound of the MCP server "${OWN_TOOL}": they give it to the maker that the user chose, whatever AI you are.
Do not download one from the internet instead, unless the user asks for an existing one. Never say that you
cannot make one before trying.`;

export const RUNNING = `An app that needs a program to be seen (a dev server like Vite or Next, React, Vue, Flask, a Node server...)
is only shown to the user once you start it with the tool start_app of the MCP server "${OWN_TOOL}": it runs apart from
you, on your screen in Deskterity. Do it as soon as there is something to see, and install what it needs before. Never
start such a server in your own terminal, and never tell the user to open an address or to type a command.
After a change, the page is up to date by itself in most cases; start it again only when its server needs it.
When it fails, read_app gives its last words. A plain HTML page needs none of this.`;

const INSTRUCTIONS = `Deskterity is the app in which the user talks to you. Use this server when the user asks to
connect a tool (an MCP server) or to change the settings of Deskterity: do not edit its files yourself.
Each change is shown to the user, who accepts or refuses it.
Look for the official address or command of a tool in its own documentation, and never guess it.
Never ask for a key or a password in the chat: connect_tool asks the user for it, and you do not see it.
${MAKING}
${RUNNING}`;

export type Change = (document: Document) => void;

/** What the app lets an AI do from one conversation. */
export interface SetupDesk {
  describe(): Promise<object>;
  /** Shows the change to the person. Gives the reason when it cannot be made. */
  approve(
    subject: string,
    change: Change,
    signal: AbortSignal,
    about?: string,
  ): Promise<string | null>;
  apply(change: Change): Promise<void>;
  /** Null when the person does not give them. */
  askKeys(
    tool: string,
    keys: string[],
    signal: AbortSignal,
  ): Promise<Record<string, string> | null>;
  addTool(name: string, tool: Tool): Promise<void>;
  /** The address or the command of a tool. Null when there is none. */
  targetOf(name: string): string | null;
  retry(name: string): void;
  /** Waits until the tool is connected, or not. */
  outcome(name: string): Promise<Omit<ToolInfo, 'loginUrl'> | null>;
}

const reply = (value: unknown, isError = false): CallToolResult => ({
  isError,
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
});

const KEY = '{key}';
const pairs = z.record(z.string(), z.string()).optional();
const { choice, approvals, effort, fallbacks, answers, models: modelsShape } = configSchema.shape;

const NEXT: Partial<Record<ToolInfo['status'], string>> = {
  ready: 'Connected. You can use it from the next message of the user.',
  login: 'The user must now open "Tools" in Deskterity and sign in there.',
  connecting: 'Still starting. Its state is visible in "Tools".',
};

async function report(desk: SetupDesk, name: string): Promise<CallToolResult> {
  const tool = await desk.outcome(name);
  return reply({ tool, next: tool ? NEXT[tool.status] : undefined }, tool?.status === 'failed');
}

/** Many programs stop waiting for a tool that stays silent. */
const ALIVE_MS = 15_000;

type Extra = RequestHandlerExtra<ServerRequest, ServerNotification>;

async function answer(
  { signal, _meta, sendNotification }: Extra,
  work: (signal: AbortSignal) => Promise<Made>,
): Promise<CallToolResult> {
  const progressToken = _meta?.progressToken;
  let progress = 0;
  const timer = setInterval(() => {
    if (progressToken === undefined) return;
    progress += 1;
    const params = { progressToken, progress };
    sendNotification({ method: 'notifications/progress', params }).catch(() => undefined);
  }, ALIVE_MS);
  try {
    const { status, text, job } = await work(signal);
    return reply({ status, report: text, job }, status === 'failed');
  } finally {
    clearInterval(timer);
  }
}

/** How an agent has media made. */
export interface MakerDesk {
  /** Its own brand can already do this, with the same subscription. */
  isSelf(task: MediaTask): boolean;
  /** Those who can do it now, the one that will be called first. */
  makers(task: MediaTask): string[];
  make(order: Order, signal: AbortSignal): Promise<Made>;
  wait(job: string, signal: AbortSignal): Promise<Made>;
}

const MAKES: Record<MediaTask, string> = {
  image: 'a real picture (photo, drawing, texture, icon)',
  video: 'a real video of a few seconds, with sound',
  sound: 'a real sound: a voice, music or an effect',
};

/** The same maker, in the words of the person. */
const nameOf = (ref: string): string =>
  isAi(ref)
    ? `${ref} (${BRANDS[fromRef(ref).provider]})`
    : `${ref} (${faceOf(toolOf(ref) ?? ref).name})`;

const COSTS = 'It may use credits of the user: make what is needed, once.';
/** This model follows the words closely, and knows English best. */
const CARD_WORDS = `"${OWN_CARD}" is free: it works on the graphics card of the user, in one or two minutes, and starts from one picture at most. Write its prompt in English as one paragraph in the present tense: the place, the subject, each movement in order, the camera, the light, then "Sound:" with sounds described as clear and loud.`;

/** Small models often write "16:9" or "portrait" instead of the word they were given. */
function readShape(given: unknown): unknown {
  if (typeof given !== 'string') return given;
  const text = given.trim().toLowerCase();
  const [, width, height] = /^(\d+)\s*[:x×/]\s*(\d+)$/.exec(text) ?? [];
  if (width !== undefined && height !== undefined) {
    const ratio = Number(width) / Number(height);
    return ratio === 1 ? 'square' : ratio > 1 ? 'wide' : 'tall';
  }
  if (/portrait|vertical/.test(text)) return 'tall';
  return /landscape|horizontal/.test(text) ? 'wide' : text;
}

function addMakers(server: McpServer, desk: MakerDesk): void {
  for (const task of MEDIA) {
    const makers = desk.makers(task);
    // Nobody makes sounds without a service: the tool would only take room.
    if (task === 'sound' && makers.length === 0) continue;
    const [first] = makers;
    const whose = desk.isSelf(task)
      ? 'You can also do it with your own tool: use this one when the user names another maker.'
      : 'Use it each time one is needed, instead of drawing with code, downloading one or saying that you cannot.';
    server.registerTool(
      `make_${task}`,
      {
        description: `Makes ${MAKES[task]} and saves it in the project. ${whose} ${
          first === undefined ? '' : `The work goes to ${nameOf(first)}.`
        } ${makers.includes(OWN_CARD) ? CARD_WORDS : ''} ${
          first === OWN_CARD ? 'Make what is needed, once.' : COSTS
        } The user sees the result in the chat.`,
        inputSchema: {
          prompt: z
            .string()
            .min(1)
            .max(8000)
            .describe('Everything that must be seen or heard: the maker knows nothing else'),
          file: z
            .string()
            .min(1)
            .max(300)
            .describe(`New file, from the project folder: "${task}s/name${EXTENSIONS[task][0]}"`),
          ...(task === 'sound'
            ? {}
            : {
                shape: z.preprocess(readShape, z.enum(['wide', 'tall', 'square'])).optional(),
                images: z
                  .array(z.string().max(1000))
                  .max(6)
                  .optional()
                  .describe('Pictures of the project to start from'),
              }),
          ...(task === 'video' ? { seconds: z.number().int().min(3).max(15).optional() } : {}),
          ...(makers.length > 1
            ? {
                by: z
                  .enum(makers as [string, ...string[]])
                  .optional()
                  .describe(`Only when the user names a maker: ${makers.map(nameOf).join(', ')}`),
              }
            : {}),
        },
      },
      (given: Record<string, unknown>, extra: Extra) => {
        const { prompt, file, shape, images, seconds, by } = given as Partial<Order> &
          Pick<Order, 'prompt' | 'file'>;
        const order: Order = {
          task,
          prompt,
          file,
          shape: shape ?? (task === 'video' ? 'wide' : 'square'),
          seconds: seconds ?? 8,
          images: images ?? [],
          by,
        };
        return answer(extra, (signal) => desk.make(order, signal));
      },
    );
  }
  server.registerTool(
    'wait_media',
    {
      description: 'Waits for a picture, a video or a sound that is still being made.',
      inputSchema: { job: z.string().max(100) },
      annotations: { readOnlyHint: true },
    },
    ({ job }, extra) => answer(extra, (signal) => desk.wait(job, signal)),
  );
}

/** How an agent shows an app of the project while it runs. */
export interface AppDesk {
  start(launch: Launch, signal: AbortSignal): Promise<Made>;
  read(signal: AbortSignal): Promise<Made>;
  stop(signal: AbortSignal): Promise<Made>;
}

function addApps(server: McpServer, desk: AppDesk): void {
  server.registerTool(
    'start_app',
    {
      description:
        'Starts an app of the project that needs a program to be seen, and shows it live to the user in Deskterity. It replaces the one that runs. Gives its address once a page answers, or its last words when it fails.',
      inputSchema: {
        command: z
          .string()
          .trim()
          .min(1)
          .max(500)
          .regex(/^[^\r\n]*$/, 'One line only')
          .describe(
            'What starts it and goes on running: the script of the project when it has one, for example "npm run dev"',
          ),
        folder: z
          .string()
          .max(500)
          .optional()
          .describe('Where to run it, from the project folder. The project itself by default'),
        port: z
          .number()
          .int()
          .min(1)
          .max(65_535)
          .optional()
          .describe('Only when the app always uses the same port and does not print it'),
      },
    },
    ({ command, folder, port }, extra) =>
      answer(extra, (signal) => desk.start({ command, folder: folder ?? '', port }, signal)),
  );
  server.registerTool(
    'read_app',
    {
      description: 'Tells how the app that was started goes, with its last words.',
      annotations: { readOnlyHint: true },
    },
    (extra) => answer(extra, (signal) => desk.read(signal)),
  );
  server.registerTool('stop_app', { description: 'Stops the app that was started.' }, (extra) =>
    answer(extra, (signal) => desk.stop(signal)),
  );
}

/** What a teammate receives: it makes media, but does not change the settings. */
export function createMakerServer(desk: MakerDesk, apps: AppDesk | null = null): McpServer {
  const server = new McpServer(
    { name: OWN_TOOL, version: CLIENT.version },
    { instructions: apps ? `${MAKING}\n${RUNNING}` : MAKING },
  );
  addMakers(server, desk);
  if (apps) addApps(server, apps);
  return server;
}

function addTeam(server: McpServer, team: Team): void {
  const who = z.enum(team.tasks as [Task, ...Task[]]);
  server.registerTool(
    'ask_teammate',
    {
      description:
        'Gives a piece of work to a teammate, another AI in the same folder, and returns its report. It does not see the conversation: write complete instructions.',
      inputSchema: {
        who,
        title: z
          .string()
          .max(200)
          .describe(
            'What this work is for, in at most 8 words, in the language of the user, who reads it.',
          )
          .optional(),
        request: z.string().min(1).max(20_000),
      },
    },
    ({ who: task, title, request }, extra) =>
      answer(extra, (signal) => team.ask(task, request, signal, title?.trim() || undefined)),
  );
  server.registerTool(
    'wait_teammate',
    {
      description: 'Waits for the report of a teammate that is still at work.',
      inputSchema: { who },
      annotations: { readOnlyHint: true },
    },
    ({ who: task }, extra) => answer(extra, (signal) => team.wait(task, signal)),
  );
}

export function createSetupServer(
  desk: SetupDesk,
  team: Team | null = null,
  makers: MakerDesk | null = null,
  apps: AppDesk | null = null,
): McpServer {
  const server = new McpServer(
    { name: OWN_TOOL, version: CLIENT.version },
    { instructions: INSTRUCTIONS },
  );

  if (team && team.tasks.length > 0) addTeam(server, team);
  if (makers) addMakers(server, makers);
  if (apps) addApps(server, apps);

  const change = async (
    subject: string,
    edit: Change,
    signal: AbortSignal,
    about?: string,
  ): Promise<string | null> => {
    const problem = await desk.approve(subject, edit, signal, about);
    if (problem === null) await desk.apply(edit);
    return problem;
  };

  server.registerTool(
    'get_setup',
    {
      description: 'Reads the settings of Deskterity, the state of its tools and the known models.',
      annotations: { readOnlyHint: true },
    },
    async () => reply(await desk.describe()),
  );

  server.registerTool(
    'connect_tool',
    {
      description: `Connects an MCP server to Deskterity, for all the AIs. Give either "url" or "command" with "args". Where a secret is needed in "env" or "headers", write ${KEY}, for example {"Authorization": "Bearer ${KEY}"}: the user is asked for it. Services that use a login need no key.`,
      inputSchema: {
        name: z.string().describe('Short name: small letters, digits and "-"'),
        url: z.string().optional(),
        command: z.string().optional(),
        args: z.array(z.string()).optional(),
        env: pairs,
        headers: pairs,
      },
    },
    async ({ name, ...given }, { signal }) => {
      const { success, data: tool, error } = toolSchema.safeParse(given);
      if (!success) return reply(z.prettifyError(error), true);
      if (name === OWN_TOOL || desk.targetOf(name) !== null)
        return reply('This name is already used.', true);
      const secrets = [...Object.entries(tool.env ?? {}), ...Object.entries(tool.headers ?? {})];
      // Such a reference could send the key of another tool to this one.
      if (secrets.some(([, value]) => value.includes('${'))) {
        return reply(`Write ${KEY} where a secret is needed.`, true);
      }
      const keys = secrets.filter(([, value]) => value.includes(KEY)).map(([key]) => key);
      const problem = await desk.approve(
        name,
        (document) => document.setIn(['tools', name], document.createNode(tool)),
        signal,
      );
      if (problem !== null) return reply(problem, true);
      const values = keys.length === 0 ? {} : await desk.askKeys(name, keys, signal);
      if (values === null) return reply('The user did not give the key.', true);
      const fill = (texts: Record<string, string>): Record<string, string> =>
        Object.fromEntries(
          Object.entries(texts).map(([key, value]) => [
            key,
            value.replaceAll(KEY, () => values[key] ?? ''),
          ]),
        );
      await desk.addTool(name, {
        ...tool,
        ...(tool.env ? { env: fill(tool.env) } : {}),
        ...(tool.headers ? { headers: fill(tool.headers) } : {}),
      });
      return report(desk, name);
    },
  );

  server.registerTool(
    'manage_tool',
    {
      description: 'Switches a connected tool on or off, connects it again, or removes it.',
      inputSchema: { name: z.string(), action: z.enum(['on', 'off', 'retry', 'remove']) },
    },
    async ({ name, action }, { signal }) => {
      const target = desk.targetOf(name);
      if (target === null) return reply('This tool does not exist.', true);
      if (action === 'retry') {
        desk.retry(name);
        return report(desk, name);
      }
      const problem = await change(
        `${name}: ${action}`,
        (document) => {
          if (action === 'remove') document.deleteIn(['tools', name]);
          else document.setIn(['tools', name, 'enabled'], action === 'on');
        },
        signal,
        target,
      );
      if (problem !== null) return reply(problem, true);
      return action === 'on' ? report(desk, name) : reply('Done.');
    },
  );

  server.registerTool(
    'change_settings',
    {
      description:
        'Changes the settings of Deskterity: who does each kind of work, who makes images, videos and sounds, the permissions, the effort, the style of the answers and the fallbacks. Give only what changes. Models are written "provider/model", as in get_setup. Images, videos and sounds may also use "tool/name", "pc/ltx" (videos on the graphics card of the user, free), "api/google" (a paid key) or "app/gemini" (the subscription, with a hand of the user).',
      inputSchema: {
        choice: choice.optional(),
        // Only the person may give up being asked.
        approvals: approvals.exclude(['all']).optional(),
        effort: effort.optional(),
        answers: answers.unwrap().optional(),
        fallbacks: fallbacks.optional(),
        models: modelsShape.partial().optional(),
      },
    },
    async ({ models = {}, ...rest }, { signal }) => {
      const problem = await change(
        'config.yaml',
        (document) => {
          for (const [key, value] of Object.entries(rest)) {
            if (value !== undefined) document.setIn([key], document.createNode(value));
          }
          for (const [task, model] of Object.entries(models)) {
            if (model !== undefined) document.setIn(['models', task], model);
          }
        },
        signal,
      );
      return problem === null ? reply('Done.') : reply(problem, true);
    },
  );
  return server;
}
