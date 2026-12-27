import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Conversation } from '../shared/protocol.ts';
import type { Driver, Host } from '../server/driver.ts';
import { codexDriver } from '../server/drivers/codex.ts';
import { newConversation, Worklog } from '../server/worklog.ts';

/** Stands for `codex app-server`: writes down what it is asked, and answers just enough. */
const STAND_IN = `
const { appendFileSync } = require('node:fs');
const lines = require('node:readline').createInterface({ input: process.stdin });
lines.on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  appendFileSync('asked.txt', JSON.stringify([method, params]) + '\\n');
  const thread = { id: method === 'thread/resume' ? params.threadId : 'new-thread' };
  const isOld = process.env.OLD_CODEX === 'yes' && method === 'thread/name/set';
  const answer = isOld
    ? { error: { code: -32601, message: 'unknown method' } }
    : { result: method.startsWith('thread/') ? { thread, model: 'gpt' } : { turn: { id: 'active' } } };
  process.stdout.write(JSON.stringify({ id, ...answer }) + '\\n');
});
`;

describe('the title of a conversation, in ChatGPT', () => {
  let folder = '';
  let driver: Driver | null = null;
  let ended: string[] = [];

  beforeEach(async () => {
    folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
    // Node reads it as its own program: "node app-server".
    await writeFile(path.join(folder, 'app-server'), STAND_IN);
    ended = [];
  });
  afterEach(async () => {
    driver?.close();
    driver = null;
    vi.unstubAllEnvs();
    await vi.waitFor(() => rm(folder, { recursive: true, force: true }), { timeout: 15_000 });
  });

  const names = async (): Promise<unknown[]> => {
    const text = await readFile(path.join(folder, 'asked.txt'), 'utf8').catch(() => '');
    const asked = text.split('\n').filter(Boolean);
    return asked
      .map((line) => JSON.parse(line) as [string, unknown])
      .filter(([method]) => method === 'thread/name/set')
      .map(([, params]) => params);
  };

  /** Starts Codex for a conversation, and waits until it is ready. */
  const start = async (more: Partial<Conversation> = {}, isOnce = false): Promise<Conversation> => {
    const conversation = newConversation({
      id: 'c',
      provider: 'codex',
      folder,
      model: 'default',
      approvals: 'ask',
      effort: 'auto',
      text: 'Une page pour ma boulangerie\nAvec les horaires',
      now: 1,
    });
    Object.assign(conversation, more);
    const billing = vi.fn();
    const host = {
      log: new Worklog(conversation, () => 2),
      tools: [],
      effort: 'auto',
      isOnce,
      changed: () => undefined,
      billing,
      quota: () => undefined,
      ended: (problem: string | null) => void ended.push(problem ?? ''),
    } as unknown as Host;
    driver = codexDriver(process.execPath)(host);
    const asked = (): Promise<string> => readFile(path.join(folder, 'asked.txt'), 'utf8');
    await vi.waitFor(async () => expect(await asked()).toContain('account/read'), {
      timeout: 10_000,
    });
    return conversation;
  };

  it('steers a running turn without interrupting it', async () => {
    await start();
    driver?.send('Build');
    const asked = () => readFile(path.join(folder, 'asked.txt'), 'utf8');
    await vi.waitFor(async () => expect(await asked()).toContain('turn/start'));
    driver?.send('How far?', [], true);
    await vi.waitFor(async () => expect(await asked()).toContain('turn/steer'));
    expect(await asked()).toContain('"expectedTurnId":"active"');
    expect(await asked()).not.toContain('turn/interrupt');
  });

  it('is the one of Deskterity, not the beginning of its instructions', async () => {
    const conversation = await start();
    expect(await names()).toEqual([
      { threadId: 'new-thread', name: 'Une page pour ma boulangerie' },
    ]);
    expect(conversation.named).toBe('Une page pour ma boulangerie');
  });

  it('is given to the conversations that never had it', async () => {
    await start({ sessionId: 'old' });
    expect(await names()).toEqual([{ threadId: 'old', name: 'Une page pour ma boulangerie' }]);
  });

  it('is left alone when it did not change here: it may have changed there', async () => {
    await start({ sessionId: 'old', named: 'Une page pour ma boulangerie' });
    expect(await names()).toEqual([]);
  });

  it('is given again to the copy of a conversation', async () => {
    const origin = { sessionId: 'theirs', app: 'codex' };
    await start({ sessionId: 'theirs', origin, named: 'Une page pour ma boulangerie' });
    expect(await names()).toEqual([
      { threadId: 'new-thread', name: 'Une page pour ma boulangerie' },
    ]);
  });

  it('follows a new title', async () => {
    const conversation = await start({ sessionId: 'old', named: 'Une page pour ma boulangerie' });
    conversation.title = 'Boulangerie';
    await driver?.rename?.();
    expect(await names()).toEqual([{ threadId: 'old', name: 'Boulangerie' }]);
  });

  it('is not needed for a single question, which leaves nothing there', async () => {
    await start({}, true);
    expect(await names()).toEqual([]);
  });

  it('stops nothing with an older Codex', async () => {
    vi.stubEnv('OLD_CODEX', 'yes');
    const conversation = await start();
    expect(await names()).toHaveLength(1);
    expect(conversation.named).toBeUndefined();
    expect(ended).toEqual([]);
  });
});
