import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  DEFAULT_MODEL,
  type Approvals,
  type LocalState,
  type ModelInfo,
  type OnlineState,
} from '../shared/protocol.ts';
import { nameOf, offersFor, ONLINE, suggestModel } from './catalogue.ts';
import { Translator } from './translator.ts';
import { readHardware, type Hardware } from './hardware.ts';

const ANSWER_MS = 3000;
/** Loading a large model from a slow disk takes minutes. */
export const LOADING_MS = 15 * 60_000;

export const LOCAL_SERVERS = {
  ollama: 'Ollama',
  lmstudio: 'LM Studio',
  /** Any other server that speaks the Responses API of OpenAI. */
  server: 'Server',
} as const;
type ServerId = keyof typeof LOCAL_SERVERS;
export type ServerUrls = Partial<Record<ServerId, string>>;

const trimmed = (url: string): string => url.replace(/\/+$/, '');

export function localUrls(env: NodeJS.ProcessEnv = process.env): ServerUrls {
  const other = env.DESKTERITY_LOCAL_URL;
  return {
    ollama: trimmed(env.DESKTERITY_OLLAMA ?? 'http://127.0.0.1:11434'),
    lmstudio: trimmed(env.DESKTERITY_LMSTUDIO ?? 'http://127.0.0.1:1234'),
    ...(other ? { server: trimmed(other).replace(/\/v1$/, '') } : {}),
  };
}

/** Enough for long work, without paying to send a whole library each time. */
const ONLINE_CONTEXT = 200_000;

/** An agent reads many files: the usual 4,000 words of memory are not enough. */
export const contextFor = ({ graphics }: Hardware, max: number): number =>
  Math.min(max, graphics >= 15 ? 65_536 : 32_768);

const ollamaLoaded = z.object({ models: z.array(z.object({ name: z.string() })) });
const ollamaTags = z.object({
  models: z.array(
    z.object({ name: z.string(), size: z.number(), remote_host: z.string().nullish() }),
  ),
});
const ollamaModel = z.object({
  capabilities: z.array(z.string()).default([]),
  model_info: z.record(z.string(), z.unknown()).default({}),
});
const lmStudioModels = z.object({
  models: z.array(
    z.object({
      type: z.string(),
      key: z.string(),
      display_name: z.string(),
      size_bytes: z.number(),
      max_context_length: z.number(),
      capabilities: z
        .object({ trained_for_tool_use: z.boolean().nullish(), reasoning: z.unknown().optional() })
        .nullish(),
      loaded_instances: z
        .array(z.object({ id: z.string(), config: z.object({ context_length: z.number() }) }))
        .default([]),
    }),
  ),
});
const loadedModel = z.object({ instance_id: z.string() });
const otherModels = z.object({ data: z.array(z.object({ id: z.string() })) });
const pullEvent = z.object({
  error: z.string().optional(),
  digest: z.string().optional(),
  total: z.number().optional(),
  completed: z.number().optional(),
});

const refusal = z.object({ signin_url: z.string() });

interface LocalModel {
  server: ServerId;
  name: string;
  label: string;
  bytes: number;
  maxContext: number;
  canThink: boolean;
  /** It was made without tools, like many models that people make themselves. */
  onlyTalks: boolean;
  /** Runs at Ollama, not here. */
  isOnline?: true;
}

/** A model that is ready to work for Codex. */
export interface Ready {
  model: string;
  /** Where Codex finds it. */
  address: string;
  label: string;
  context: number;
  canThink: boolean;
  onlyTalks: boolean;
}

async function call(
  url: string,
  body?: object,
  method = 'POST',
  wait = ANSWER_MS,
): Promise<unknown> {
  const response = await fetch(url, {
    ...(body ? { method, body: JSON.stringify(body) } : {}),
    headers: { 'content-type': 'application/json' },
    signal: AbortSignal.timeout(wait),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(text.slice(0, 500) || `${response.status} ${url}`);
  return text === '' ? null : JSON.parse(text);
}

const OWN = 'deskterity-';
/** Ollama only gives more context to a model that has a name of its own. */
const ownName = (name: string): string => OWN + name.replace(/[^\w.:-]/g, '-');

async function listOllama(url: string): Promise<{ models: LocalModel[]; ignored: number }> {
  const { models } = ollamaTags.parse(await call(`${url}/api/tags`));
  const own = models.filter(({ name }) => name.startsWith(OWN));
  const others = models.filter((model) => !own.includes(model));

  // Without its model, our copy would only keep the disk busy.
  const kept = new Set(others.map(({ name }) => ownName(name)));
  for (const { name } of own) {
    if (!kept.has(name))
      await call(`${url}/api/delete`, { model: name }, 'DELETE').catch(() => null);
  }

  const known = await Promise.all(
    others.map(async ({ name, size, remote_host: host }): Promise<LocalModel | null> => {
      const answer = await call(`${url}/api/show`, { model: name }).catch(() => null);
      const { data } = ollamaModel.safeParse(answer);
      if (!data?.capabilities.includes('completion')) return null;
      const [, length] =
        Object.entries(data.model_info).find(([key]) => key.endsWith('.context_length')) ?? [];
      return {
        server: 'ollama',
        name,
        label: nameOf(name) ?? name.replace(/:latest$/, ''),
        bytes: size,
        maxContext: typeof length === 'number' ? length : 32_768,
        canThink: data.capabilities.includes('thinking'),
        onlyTalks: !data.capabilities.includes('tools'),
        // It must never pass for a model of this computer.
        ...(host ? { isOnline: true as const } : {}),
      };
    }),
  );
  const usable = known.filter((model) => model !== null);
  return { models: usable, ignored: others.length - usable.length };
}

async function listLmStudio(url: string): Promise<{ models: LocalModel[]; ignored: number }> {
  const { models } = lmStudioModels.parse(await call(`${url}/api/v1/models`));
  const chats = models.filter(({ type }) => type === 'llm');
  return {
    models: chats.map((model) => ({
      server: 'lmstudio',
      name: model.key,
      label: model.display_name,
      bytes: model.size_bytes,
      maxContext: model.max_context_length,
      canThink: model.capabilities?.reasoning != null,
      onlyTalks: !model.capabilities?.trained_for_tool_use,
    })),
    ignored: models.length - chats.length,
  };
}

async function listOther(url: string): Promise<{ models: LocalModel[]; ignored: number }> {
  const { data } = otherModels.parse(await call(`${url}/v1/models`));
  const models = data.map(({ id }) => ({
    server: 'server' as const,
    name: id,
    label: id.split(/[\\/]/).at(-1) ?? id,
    bytes: 0,
    maxContext: 32_768,
    canThink: false,
    onlyTalks: false,
  }));
  return { models, ignored: 0 };
}

const LISTS = { ollama: listOllama, lmstudio: listLmStudio, server: listOther };
const idOf = ({ server, name }: LocalModel): string => `${server}/${name}`;

/** Only a page of Ollama itself may ask for an account of Ollama. */
async function readSignIn(url: string): Promise<string | null> {
  const response = await fetch(`${url}/api/me`, {
    method: 'POST',
    signal: AbortSignal.timeout(ANSWER_MS),
  });
  if (response.ok) return null;
  const { data } = refusal.safeParse(await response.json());
  return data && new URL(data.signin_url).origin === 'https://ollama.com' ? data.signin_url : null;
}

export interface Found {
  local: ModelInfo[];
  online: ModelInfo[];
}

/** Finds the AIs that run on this computer, and prepares them for the agents. */
/**
 * The closed space of Codex protects ".git", and a small model forgets to ask for more. When it
 * works freely, the commands of Git that only keep the work, on this computer, leave it.
 */
const GIT_RULES = [
  ['init'],
  ['add'],
  ['commit'],
  ['switch', '-c'],
  ['config', ['user.name', 'user.email']],
]
  .map((words) => `prefix_rule(pattern=${JSON.stringify(['git', ...words])}, decision="allow")\n`)
  .join('');

export class LocalAi {
  /** Settings of Codex for local work, apart from the account of the person. */
  readonly home: string;
  state: LocalState = {
    servers: [],
    ignored: 0,
    suggestion: null,
    offers: [],
    download: null,
  };
  online: OnlineState = { hasServer: false, offers: ONLINE, signInUrl: null };
  onChange: () => void = () => undefined;
  private readonly urls: ServerUrls;
  private readonly readHardware: () => Promise<Hardware>;
  private hardware: Promise<Hardware> | null = null;
  private models: LocalModel[] = [];
  private looking: Promise<Found> | null = null;
  private readonly translator: Translator;
  private pulling: AbortController | null = null;

  constructor(home: string, urls: ServerUrls = localUrls(), hardware = readHardware) {
    this.home = home;
    this.urls = urls;
    this.translator = new Translator(urls);
    this.readHardware = hardware;
  }

  /** The first model of each list is the one used by default. */
  discover(): Promise<Found> {
    this.looking ??= this.look().finally(() => {
      this.looking = null;
    });
    return this.looking;
  }

  private async look(): Promise<Found> {
    this.hardware ??= this.readHardware();
    const hardware = await this.hardware;
    const servers: string[] = [];
    let ignored = 0;
    const models: LocalModel[] = [];
    await Promise.all(
      (Object.keys(LISTS) as ServerId[]).map(async (id) => {
        const url = this.urls[id];
        const found = url === undefined ? null : await LISTS[id](url).catch(() => null);
        if (!found) return;
        servers.push(LOCAL_SERVERS[id]);
        models.push(...found.models);
        ignored += found.ignored;
      }),
    );
    const suggestion = suggestModel(hardware);
    // The advised model first, then the largest that fits, then those that would be slow.
    const room = Math.max(hardware.graphics, hardware.memory / 4) * 1024 ** 3;
    const rank = ({ name, bytes }: LocalModel): number =>
      name === suggestion?.model ? Infinity : bytes <= room ? bytes : -bytes;
    this.models = models.sort(
      (a, b) =>
        Number(a.onlyTalks) - Number(b.onlyTalks) ||
        rank(b) - rank(a) ||
        a.label.localeCompare(b.label),
    );
    const offers = offersFor(hardware);
    this.state = { ...this.state, servers: servers.sort(), ignored, suggestion, offers };
    const list = (isOnline: boolean): ModelInfo[] =>
      this.models
        .filter((model) => (model.isOnline ?? false) === isOnline)
        .map((model) => ({
          id: idOf(model),
          name: model.label,
          ...(model.onlyTalks ? { onlyTalks: true as const } : {}),
          ...(model.canThink ? {} : { efforts: [] }),
        }));
    const found = { local: list(false), online: list(true) };
    const url = this.urls.ollama;
    const mustAsk = found.online.length > 0 && url !== undefined;
    this.online = {
      ...this.online,
      hasServer: servers.includes(LOCAL_SERVERS.ollama),
      // Asked only once an online model was added: this one question leaves the computer.
      signInUrl: mustAsk ? await readSignIn(url).catch(() => this.online.signInUrl) : null,
    };
    return found;
  }

  /** Written before each start of Codex. Nothing is sent to its makers. */
  configure(approvals: Approvals = 'ask'): string {
    mkdirSync(path.join(this.home, 'rules'), { recursive: true });
    const rules = approvals === 'auto' ? GIT_RULES : '';
    writeFileSync(path.join(this.home, 'rules', 'default.rules'), rules);
    const settings = `# Written by Deskterity, for the AIs of this computer.
web_search = "disabled"
check_for_update_on_startup = false

[analytics]
enabled = false

[feedback]
enabled = false

[otel]
metrics_exporter = "none"

[agents]
enabled = false

[skills.bundled]
enabled = false

# Without it, Codex has no closed space on Windows and asks for every command.
[windows]
sandbox = "unelevated"

[features]
goals = false
apps = false
plugins = false
`;
    writeFileSync(path.join(this.home, 'config.toml'), settings);
    return this.home;
  }

  async prepare(id: string, isOnline = false): Promise<Ready> {
    if (this.models.length === 0) await this.discover();
    const model = this.models.find(
      (one) => (one.isOnline ?? false) === isOnline && (id === DEFAULT_MODEL || idOf(one) === id),
    );
    if (!model) throw new Error(`${id}: this model is not on this computer any more.`);
    const { server, name, label, canThink, onlyTalks } = model;
    const context = isOnline
      ? Math.min(model.maxContext, ONLINE_CONTEXT)
      : contextFor(await (this.hardware ??= this.readHardware()), model.maxContext);
    return {
      model: isOnline ? name : await this.load(server, name, context),
      address: await this.translator.address(server, onlyTalks),
      label,
      context,
      canThink,
      onlyTalks,
    };
  }

  private async load(server: ServerId, name: string, context: number): Promise<string> {
    const url = this.urls[server];
    if (server === 'ollama') {
      const own = ownName(name);
      const parameters = { num_ctx: context };
      const body = { model: own, from: name, parameters, stream: false };
      await call(`${url}/api/create`, body, 'POST', LOADING_MS);
      // Loaded now, so that the page can say why the first answer takes time.
      await call(`${url}/api/generate`, { model: own, stream: false }, 'POST', LOADING_MS);
      return own;
    }
    if (server === 'lmstudio') {
      const { models } = lmStudioModels.parse(await call(`${url}/api/v1/models`));
      const loaded = models
        .find(({ key }) => key === name)
        ?.loaded_instances.find(({ config }) => config.context_length >= context);
      if (loaded) return loaded.id;
      const body = { model: name, context_length: context };
      const answer = await call(`${url}/api/v1/models/load`, body, 'POST', LOADING_MS);
      return loadedModel.parse(answer).instance_id;
    }
    return name;
  }

  /** Downloads a model with Ollama. The page follows it. */
  get isPulling(): boolean {
    return this.pulling !== null;
  }

  async pull(model: string): Promise<void> {
    if (this.pulling) return;
    const controller = new AbortController();
    this.pulling = controller;
    let percent = 0;
    this.show({ model, percent, problem: null });
    try {
      const response = await fetch(`${this.urls.ollama}/api/pull`, {
        method: 'POST',
        body: JSON.stringify({ model }),
        signal: controller.signal,
      });
      if (!response.body) throw new Error(`${response.status}`);
      const parts = new Map<string, { total: number; completed: number }>();
      let rest = '';
      let isOver = false;
      const read = (line: string): void => {
        if (line.trim() === '') return;
        const value: unknown = JSON.parse(line);
        const { error, digest, total, completed = 0 } = pullEvent.parse(value);
        if (error !== undefined) throw new Error(error);
        if ((value as { status?: unknown }).status === 'success') isOver = true;
        if (digest === undefined || total === undefined) return;
        parts.set(digest, { total, completed });
        const sum = (key: 'total' | 'completed'): number =>
          [...parts.values()].reduce((all, part) => all + part[key], 0);
        // A new part must not make the bar go back.
        const next = Math.max(percent, Math.floor((100 * sum('completed')) / (sum('total') || 1)));
        if (next === percent) return;
        percent = next;
        this.show({ model, percent, problem: null });
      };
      const decoder = new TextDecoder();
      for await (const chunk of response.body) {
        const lines = (rest + decoder.decode(chunk, { stream: true })).split('\n');
        rest = lines.pop() ?? '';
        lines.forEach(read);
      }
      read(rest);
      if (!isOver) throw new Error('The download stopped before its end.');
      this.show(null);
    } catch (error) {
      const problem = error instanceof Error ? error.message : String(error);
      this.show(controller.signal.aborted ? null : { model, percent, problem });
    } finally {
      this.pulling = null;
    }
  }

  /** Gives the space back to the disk. */
  async remove(model: string): Promise<void> {
    for (const name of [ownName(model), model]) {
      await call(`${this.urls.ollama}/api/delete`, { model: name }, 'DELETE').catch(() => null);
    }
  }

  /** Leaves the graphics card. The models come back by themselves at the next question. */
  async rest(): Promise<void> {
    const url = this.urls.ollama;
    if (url === undefined) return;
    const { models } = ollamaLoaded.parse(await call(`${url}/api/ps`));
    await Promise.all(
      models.map(({ name }) =>
        call(`${url}/api/generate`, { model: name, keep_alive: 0, stream: false }),
      ),
    );
  }

  /** Ollama keeps what it received: the download goes on from there next time. */
  cancel(): void {
    this.pulling?.abort();
    if (!this.pulling) this.show(null);
  }

  async close(): Promise<void> {
    this.pulling?.abort();
    await this.translator.close();
  }

  private show(download: LocalState['download']): void {
    this.state = { ...this.state, download };
    this.onChange();
  }
}
