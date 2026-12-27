import os from 'node:os';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { imageType } from '../shared/media.ts';
import { CLIENT } from './client.ts';
import { CodexReader } from './drivers/codex.ts';
import type { Replay, SentPicture } from './imports.ts';
import { ownWords } from './old-words.ts';
import { RpcProcess } from './rpc.ts';

const PAGE = 20;
const MAX_LISTED = 1000;

const thread = z.object({
  id: z.string(),
  preview: z.string().catch(''),
  name: z.string().nullish(),
  model: z.string().nullish(),
  cwd: z.string(),
  updatedAt: z.number(),
  originator: z.string().nullish(),
  parentThreadId: z.string().nullish(),
});
export type OldThread = z.infer<typeof thread> & { isArchived: boolean };

const cursor = z.string().nullish();
const threads = z.object({ data: z.array(thread), nextCursor: cursor });
const turns = z.object({
  data: z.array(
    z.object({
      startedAt: z.number().nullish(),
      completedAt: z.number().nullish(),
      items: z.array(z.looseObject({ type: z.string() })),
    }),
  ),
  nextCursor: cursor,
});
const said = z.object({
  content: z.array(
    z.looseObject({
      type: z.string(),
      text: z.string().optional(),
      path: z.string().optional(),
      url: z.string().optional(),
    }),
  ),
});

/** Asks Codex about its former conversations. Nothing is sent to its service, nor changed. */
export class OldCodex {
  private readonly rpc: RpcProcess;
  private readonly ready: Promise<void>;

  constructor(command: string) {
    this.rpc = new RpcProcess(command, ['app-server'], os.homedir(), {
      onNotification: () => undefined,
      onRequest: () => Promise.reject(new Error('Not supported.')),
      onExit: () => undefined,
    });
    this.ready = this.rpc
      .call('initialize', {
        clientInfo: CLIENT,
        capabilities: { experimentalApi: true, requestAttestation: false },
      })
      .then(() => this.rpc.notify('initialized'));
  }

  close(): void {
    this.rpc.close();
  }

  async list(): Promise<OldThread[]> {
    await this.ready;
    const found = new Map<string, OldThread>();
    for (const isArchived of [false, true]) {
      let next: string | null | undefined = null;
      do {
        const page: z.infer<typeof threads> = threads.parse(
          await this.rpc.call('thread/list', {
            archived: isArchived,
            cursor: next,
            limit: 100,
            sortKey: 'updated_at',
            modelProviders: [],
          }),
        );
        // The same one may be there twice, after it was taken up again.
        for (const one of page.data)
          if (one.parentThreadId == null && !found.has(one.id))
            found.set(one.id, { ...one, isArchived });
        next = page.nextCursor;
      } while (next && found.size < MAX_LISTED);
    }
    return [...found.values()];
  }

  async replay({ id, model }: OldThread, replay: Replay): Promise<void> {
    await this.ready;
    const reader = new CodexReader(replay.log);
    reader.mainThread = id;
    replay.log.lead.model = model ?? null;
    let next: string | null | undefined = null;
    do {
      const page: z.infer<typeof turns> = turns.parse(
        await this.rpc.call('thread/turns/list', {
          threadId: id,
          cursor: next,
          limit: PAGE,
          sortDirection: 'asc',
          itemsView: 'full',
        }),
      );
      for (const { startedAt, completedAt, items } of page.data) {
        // Codex only keeps the hours of the whole turn.
        replay.at((startedAt ?? completedAt ?? NaN) * 1000);
        for (const [index, item] of items.entries()) {
          if (index === items.length - 1) replay.at((completedAt ?? NaN) * 1000);
          if (item.type === 'userMessage') {
            const { data } = said.safeParse(item);
            if (data) await this.say(data.content, replay);
          } else if (item.type === 'contextCompaction') {
            replay.log.summarized();
          } else {
            reader.read('item/started', { threadId: id, item });
            reader.read('item/completed', { threadId: id, item });
          }
        }
      }
      next = page.nextCursor;
    } while (next);
  }

  private async say(content: z.infer<typeof said>['content'], replay: Replay): Promise<void> {
    const words = content.flatMap(({ type, text }) => (type === 'text' ? (text ?? '') : []));
    const pictures = await Promise.all(
      content.map(async (one): Promise<SentPicture | null> => {
        const [, type, data] = /^data:(image\/[\w+.-]+);base64,(.+)$/s.exec(one.url ?? '') ?? [];
        if (one.type === 'image' && type !== undefined && data !== undefined) return { type, data };
        const kind = one.path === undefined ? null : imageType(one.path);
        if (one.type !== 'localImage' || one.path === undefined || kind === null) return null;
        const bytes = await readFile(one.path).catch(() => null);
        return (
          bytes && { type: kind, data: bytes.toString('base64'), name: path.basename(one.path) }
        );
      }),
    );
    replay.say(
      ownWords(words.join('\n\n')),
      pictures.filter((one) => one !== null),
    );
  }
}
