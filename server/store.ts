import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { APPROVALS, EFFORTS, PROVIDER_IDS, TASKS, type Conversation } from '../shared/protocol.ts';
import { readSaved, replaceFile } from './saved.ts';

const usageSchema = z.object({
  input: z.number(),
  cached: z.number(),
  output: z.number(),
  paid: z.number(),
  energy: z.number().optional(),
  models: z
    .record(
      z.string(),
      z.object({
        input: z.number(),
        cached: z.number(),
        output: z.number(),
        cost: z.number().nullable(),
      }),
    )
    .optional(),
  billing: z.enum(['subscription', 'api']).optional(),
});

/** Checks the outline of a saved file: a damaged one must not stop the app. */
const saved = z.looseObject({
  id: z.uuid(),
  title: z.string(),
  folder: z.string(),
  apart: z.object({ project: z.string(), branch: z.string() }).loose().optional(),
  // The first version only knew Claude Code.
  provider: z.enum(PROVIDER_IDS).default('claude'),
  model: z.string(),
  approvals: z.enum(APPROVALS).default('ask'),
  effort: z.enum(EFFORTS).default('auto'),
  createdAt: z.number(),
  updatedAt: z.number(),
  sessionId: z.string().nullable(),
  origin: z.object({ sessionId: z.string(), app: z.string() }).optional(),
  named: z.string().optional(),
  scheduled: z.object({ id: z.string(), isSeen: z.literal(true).optional() }).optional(),
  cost: z.number().nullable(),
  usage: usageSchema.optional(),
  messages: z.array(z.looseObject({ id: z.string(), from: z.string(), text: z.string() })),
  agents: z.array(
    z.looseObject({ id: z.string(), status: z.string(), activities: z.array(z.any()) }),
  ),
  preview: z
    .looseObject({
      agentId: z.string(),
      page: z.string(),
      pages: z.array(z.string()),
      needsInternet: z.array(z.string()),
      version: z.string(),
    })
    .optional(),
  app: z
    .looseObject({
      agentId: z.string(),
      command: z.string(),
      folder: z.string(),
      port: z.number().optional(),
      status: z.enum(['starting', 'running', 'stopped', 'failed']),
      output: z.string(),
      version: z.number(),
    })
    .optional(),
  context: z.object({ used: z.number(), size: z.number().positive() }).optional(),
  team: z
    .array(
      z.looseObject({
        task: z.enum(TASKS),
        provider: z.enum(PROVIDER_IDS),
        model: z.string(),
        sessionId: z.string().nullable(),
        cost: z.number().nullable(),
        usage: usageSchema.optional(),
      }),
    )
    .optional(),
});

/** Keeps conversations as files, on this computer only. */
export class Store {
  private readonly folder: string;
  private writes: Promise<void> = Promise.resolve();

  constructor(folder: string) {
    this.folder = folder;
  }

  async load(): Promise<Conversation[]> {
    await mkdir(this.folder, { recursive: true });
    const names = (await readdir(this.folder)).filter((name) => name.endsWith('.json'));
    const loaded = await Promise.all(names.map((name) => this.read(name)));
    return loaded.filter((item) => item !== null);
  }

  save(conversation: Conversation): Promise<void> {
    const content = JSON.stringify(conversation);
    return this.enqueue(async () => {
      const target = this.file(conversation.id);
      await writeFile(`${target}.tmp`, content, 'utf8');
      await replaceFile(`${target}.tmp`, target);
    });
  }

  remove(id: string): Promise<void> {
    return this.enqueue(() => rm(this.file(id), { force: true }));
  }

  private enqueue(work: () => Promise<void>): Promise<void> {
    const next = this.writes.then(work);
    this.writes = next.catch((error: unknown) => console.error('Deskterity:', error));
    return next.catch(() => undefined);
  }

  private file(id: string): string {
    return path.join(this.folder, `${z.uuid().parse(id)}.json`);
  }

  private async read(name: string): Promise<Conversation | null> {
    const value = await readSaved(path.join(this.folder, name), saved);
    if (!value) return null;
    const conversation = value as unknown as Conversation;
    conversation.pending = [];
    // Nobody noted the end: Deskterity stopped at once.
    if (conversation.agents.some(({ status }) => status === 'working' || status === 'waiting'))
      conversation.isCut = true;
    for (const agent of conversation.agents) {
      agent.status = 'idle';
      for (const activity of agent.activities)
        if (activity.kind === 'think' && activity.state === 'running') activity.state = 'ok';
    }
    // It still waits for its quota.
    const [lead] = conversation.agents;
    if (lead && conversation.wakesAt !== undefined) lead.status = 'sleeping';
    return conversation;
  }
}
