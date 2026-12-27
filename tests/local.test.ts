import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readWindowsCards } from '../server/hardware.ts';
import { CATALOGUE, offersFor, ONLINE, suggestModel } from '../server/catalogue.ts';
import { contextFor, LocalAi, localUrls } from '../server/local.ts';
import { createLocalProvider } from '../server/providers.ts';
import { readingCommand, readsProject } from '../server/reading.ts';
import { ToolNames } from '../server/translator.ts';
import { selectModel, suggestConfig } from '../shared/config.ts';
import type { Approvals, LocalState } from '../shared/protocol.ts';

const GB = 1024 ** 3;
const HARDWARE = { graphics: 24, memory: 64 };
let home: string;
let server: Server;
let url: string;
let calls: { path: string; body: Record<string, unknown> }[];
let answers: Record<string, unknown>;
/** What Ollama says to a computer without an account. */
let refused: object | null;

const tag = (name: string, size: number, more = {}): object => ({ name, size: size * GB, ...more });
const show = (...capabilities: string[]): object => ({
  capabilities,
  model_info: { 'x.context_length': 131_072 },
});

beforeEach(async () => {
  home = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
  calls = [];
  refused = null;
  server = createServer((request, response) => {
    let text = '';
    request.on('data', (part) => (text += String(part)));
    request.on('end', () => {
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      const target = request.url ?? '';
      calls.push({ path: target, body });
      if (target === '/api/me' && refused) {
        response.statusCode = 401;
        response.end(JSON.stringify(refused));
        return;
      }
      const answer = answers[`${target} ${String(body.model)}`] ?? answers[target];
      if (answer === undefined) response.statusCode = 404;
      response.end(typeof answer === 'string' ? answer : JSON.stringify(answer ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  answers = {
    '/api/tags': {
      models: [
        tag('small:4b', 3),
        tag('large:20b', 14),
        tag('huge:120b', 65),
        tag('chat:7b', 5),
        tag('sorter:1b', 1),
        tag('large:cloud', 0, { remote_host: 'https://ollama.com' }),
        tag('deskterity-large:20b', 14),
        tag('deskterity-gone:1b', 1),
      ],
    },
    '/api/show': show('completion', 'tools'),
    '/api/show large:20b': show('completion', 'tools', 'thinking'),
    '/api/show chat:7b': show('completion'),
    '/api/show sorter:1b': show('embedding'),
    '/api/create': { status: 'success' },
    '/api/generate': { done: true },
    '/api/delete': '',
  };
});
afterEach(async () => {
  server.closeAllConnections();
  server.close();
  await rm(home, { recursive: true, force: true });
});

const ollama = (): LocalAi => new LocalAi(home, { ollama: url }, () => Promise.resolve(HARDWARE));

describe('The model advised', () => {
  it('depends on the computer', () => {
    const advise = (graphics: number, memory: number): string | undefined =>
      suggestModel({ graphics, memory })?.model;
    expect(advise(24, 64)).toBe('gpt-oss:20b');
    expect(advise(48, 64)).toBe('qwen4:35b-a3b');
    expect(advise(8, 16)).toBe('qwen3.5:4b');
    expect(suggestModel({ graphics: 0, memory: 32 })).toMatchObject({ isSlow: true });
    expect(suggestModel({ graphics: 2, memory: 8 })).toBeNull();
    expect(contextFor({ graphics: 24, memory: 64 }, 40_000)).toBe(40_000);
    expect(contextFor({ graphics: 8, memory: 16 }, 262_144)).toBe(32_768);
  });

  it('reads the memory of the cards of Windows', () => {
    const line = '    HardwareInformation.qwMemorySize    REG_QWORD    0x5ff800000\r\n';
    expect(readWindowsCards(`HKEY\r\n${line}\r\n`)[0]).toBeCloseTo(24, 0);
    expect(readWindowsCards('nothing')).toEqual([]);
  });
});

describe('Ollama', () => {
  it('only keeps what runs here and can use tools, the best first', async () => {
    const ai = ollama();
    const models = await ai.discover();
    expect(models.local.map(({ id }) => id)).toEqual([
      'ollama/large:20b',
      'ollama/small:4b',
      'ollama/huge:120b',
      'ollama/chat:7b',
    ]);
    expect(models.local.filter(({ onlyTalks }) => onlyTalks)).toHaveLength(1);
    // What runs elsewhere never passes for a model of this computer.
    expect(models.online).toEqual([{ id: 'ollama/large:cloud', name: 'large:cloud', efforts: [] }]);
    expect(ai.state).toMatchObject({ servers: ['Ollama'], ignored: 1 });
    // A copy whose model was removed is removed too, and nothing else.
    const removed = calls.filter(({ path: target }) => target === '/api/delete');
    expect(removed.map(({ body }) => body.model)).toEqual(['deskterity-gone:1b']);
  });

  it('gives an agent enough memory, without changing the model of the person', async () => {
    const ai = ollama();
    expect(await ai.prepare('default')).toEqual({
      model: 'deskterity-large:20b',
      address: expect.stringMatching(/^http:\/\/127\.0\.0\.1:\d+\/[\da-f]{48}\/ollama\/v1$/),
      label: 'large:20b',
      context: 65_536,
      canThink: true,
      onlyTalks: false,
    });
    expect(calls.at(-1)).toMatchObject({
      path: '/api/generate',
      body: { model: 'deskterity-large:20b' },
    });
    expect(calls.at(-2)).toMatchObject({
      path: '/api/create',
      body: { from: 'large:20b', parameters: { num_ctx: 65_536 } },
    });
    await expect(ai.prepare('ollama/other:1b')).rejects.toThrow('not on this computer');
  });

  it('follows a download, and says when it fails', async () => {
    const ai = ollama();
    const seen: LocalState['download'][] = [];
    ai.onChange = () => seen.push(ai.state.download);
    const part = (completed: number): string =>
      `${JSON.stringify({ status: 'pulling', digest: 'a', total: 100, completed })}\n`;
    answers['/api/pull'] = `${part(10)}${part(60)}{"status":"success"}\n`;
    await ai.pull('new:1b');
    expect(seen.map((download) => download?.percent)).toEqual([0, 10, 60, undefined]);

    answers['/api/pull'] = `${part(10)}{"error":"no space left"}\n`;
    await ai.pull('new:1b');
    expect(ai.state.download).toEqual({ model: 'new:1b', percent: 10, problem: 'no space left' });
    ai.cancel();
    expect(ai.state.download).toBeNull();

    answers['/api/pull'] = part(10);
    await ai.pull('new:1b');
    expect(ai.state.download?.problem).toContain('stopped');
  });
});

it('loads a model of LM Studio with enough memory, once', async () => {
  const model = {
    type: 'llm',
    key: 'openai/gpt-oss-20b',
    display_name: 'GPT-OSS 20B',
    size_bytes: 12 * GB,
    max_context_length: 131_072,
    capabilities: { trained_for_tool_use: true },
    loaded_instances: [{ id: 'first', config: { context_length: 4096 } }],
  };
  answers = {
    '/api/v1/models': { models: [model, { ...model, key: 'x', type: 'embedding' }] },
    '/api/v1/models/load': { instance_id: 'second' },
  };
  const ai = new LocalAi(home, { lmstudio: url }, () => Promise.resolve(HARDWARE));
  expect((await ai.discover()).local).toEqual([
    { id: 'lmstudio/openai/gpt-oss-20b', name: 'GPT-OSS 20B', efforts: [] },
  ]);
  expect((await ai.prepare('default')).model).toBe('second');
  model.loaded_instances[0] = { id: 'first', config: { context_length: 65_536 } };
  expect((await ai.prepare('default')).model).toBe('first');
});

it('translates the groups of tools of Codex, there and back', async () => {
  const call = { type: 'function_call', call_id: 'c', arguments: '{}' };
  const result = { type: 'function_call_output', call_id: 'c' };
  const event = { type: 'response.output_item.done', item: { ...call, name: 'mcp__shop__order' } };
  answers['/v1/responses'] = `event: x\ndata: ${JSON.stringify(event)}\n\ndata: [DONE]\n\n`;
  const ai = ollama();
  const { address } = await ai.prepare('default');
  const ask = (target: string): Promise<Response> =>
    fetch(`${target}/responses`, {
      method: 'POST',
      body: JSON.stringify({
        tools: [
          { type: 'function', name: 'exec_command' },
          { type: 'namespace', name: 'mcp__shop', tools: [{ type: 'function', name: 'order' }] },
          { type: 'namespace', name: 'message_user', tools: [{ type: 'function', name: 'ask' }] },
        ],
        input: [
          { ...call, namespace: 'mcp__shop', name: 'order' },
          { ...result, output: [{ type: 'input_text', text: 'Done' }, { type: 'input_image' }] },
        ],
      }),
    });
  const text = await (await ask(address)).text();
  expect(calls.at(-1)?.body).toEqual({
    tools: [
      { type: 'function', name: 'exec_command' },
      { type: 'function', name: 'mcp__shop__order' },
      expect.objectContaining({ name: 'read_file' }),
      expect.objectContaining({ name: 'write_file' }),
      expect.objectContaining({ name: 'edit_file' }),
    ],
    input: [
      { ...call, name: 'mcp__shop__order' },
      { ...result, output: 'Done\n[an image that you cannot see]' },
    ],
  });
  expect(text).toContain('"name":"order"');
  expect(text).toContain('"namespace":"mcp__shop"');
  expect(text).toContain('data: [DONE]');
  // Without the key of this launch, nothing answers.
  expect((await ask(address.replace(/[\da-f]{48}/, 'x'))).status).toBe(404);
  await ai.close();
});

it('reads the files of the project freely, and nothing else', async () => {
  const project = path.join(home, 'project');
  await mkdir(project);
  await writeFile(path.join(project, "l'été.txt"), 'x');
  await writeFile(path.join(home, 'secret.txt'), 'x');
  const reads = (file: string, cwd = project): Promise<boolean> =>
    readsProject(readingCommand(file), cwd, project);
  if (process.platform === 'win32') expect(await reads("l'été.txt")).toBe(true);
  await writeFile(path.join(project, 'a.txt'), 'x');
  expect(await reads('a.txt')).toBe(true);
  expect(await reads('../secret.txt')).toBe(false);
  expect(await reads(path.join(home, 'secret.txt'))).toBe(false);
  expect(await reads('project/a.txt', home)).toBe(false);
  expect(await reads('Env:PATH')).toBe(false);
  expect(await reads('missing.txt')).toBe(false);
  for (const end of ['; rm a.txt', ' | sh', '\nrm a.txt'])
    expect(await readsProject(readingCommand('a.txt') + end, project, project)).toBe(false);
});

it('lets a model without tools talk, but never gives it the work by itself', async () => {
  answers['/v1/responses'] = 'data: [DONE]\n\n';
  const ai = ollama();
  const ready = await ai.prepare('ollama/chat:7b');
  expect(ready.onlyTalks).toBe(true);
  const message = { type: 'message', role: 'user', content: 'Hi' };
  const body = {
    tools: [{ type: 'function', name: 'exec_command' }],
    tool_choice: 'auto',
    input: [message, { type: 'function_call_output', call_id: 'c', output: 'x' }],
  };
  await fetch(`${ready.address}/responses`, { method: 'POST', body: JSON.stringify(body) });
  expect(calls.at(-1)?.body).toEqual({ input: [message] });
  await ai.close();

  answers['/api/tags'] = { models: [tag('chat:7b', 5)] };
  const provider = createLocalProvider(ai);
  await provider.discover();
  const local = { ...provider.info, isFound: true };
  expect(suggestConfig([local]).fallbacks).toEqual([]);
});

it('turns the file tools into patches that the person can approve', () => {
  const names = new ToolNames();
  const call = (name: string, input: object): Record<string, unknown> => ({
    type: 'function_call',
    call_id: name,
    name,
    arguments: JSON.stringify(input),
  });
  const patchOf = (item: object): string => {
    const event = names.restore({ item }) as { item: { name: string; arguments: string } };
    expect(event.item.name).toBe('exec_command');
    return (JSON.parse(event.item.arguments) as { cmd: string }).cmd;
  };
  const write = call('write_file', { path: 'a.txt', content: 'one\nEOF\n' });
  expect(patchOf(write).split('\n')).toEqual([
    "apply_patch <<'EOF'",
    '*** Begin Patch',
    '*** Add File: a.txt',
    '+one',
    '+EOF',
    '*** End Patch',
    'EOF',
  ]);
  const edit = { path: 'a.txt\n*** Delete File: b', old_lines: 'one', new_lines: 'two' };
  const patch = patchOf(call('edit_file', edit));
  expect(patch).toContain('*** Update File: a.txt *** Delete File: b\n@@\n-one\n+two\n');
  // The model reads its own call again, not the patch.
  const sent = { type: 'function_call', call_id: 'write_file', name: 'exec_command' };
  expect(names.flatten({ input: [sent] }).input).toEqual([write]);
  // Reading stays in the sandbox and disturbs nobody. The rest is asked.
  const run = (cmd: string): unknown => {
    const item = call('exec_command', { cmd, sandbox_permissions: 'require_escalated' });
    return (names.restore({ item }) as { item: { arguments: string } }).item.arguments;
  };
  expect(run("Get-Content 'a.txt'")).not.toContain('escalated');
  expect(run('cat a.txt > b.txt')).toContain('escalated');
  expect(run('cat $(rm b.txt)')).toContain('escalated');
  expect(run('npm install')).toContain('escalated');
  // A broken call goes to Codex as it is, which explains the mistake.
  const broken = { ...write, arguments: '{' };
  expect(names.restore({ item: broken })).toEqual({ item: broken });
});

describe('The very large models', () => {
  const providers = (ai: LocalAi): ReturnType<typeof createLocalProvider> =>
    createLocalProvider(ai, 'online');

  it('need an account, which only Ollama may ask for', async () => {
    const ai = ollama();
    const signIn = 'https://ollama.com/connect?name=x';
    answers['/api/tags'] = { models: [tag('large:20b', 14)] };
    await ai.discover();
    expect(calls.some(({ path: target }) => target === '/api/me')).toBe(false);

    answers['/api/tags'] = { models: [tag('big:cloud', 0, { remote_host: 'https://ollama.com' })] };
    refused = { signin_url: signIn };
    await ai.discover();
    expect(ai.online.signInUrl).toBe(signIn);
    refused = { signin_url: 'https://example.com/connect' };
    await ai.discover();
    expect(ai.online.signInUrl).toBeNull();
  });

  it('are never chosen in place of the person', async () => {
    const provider = providers(ollama());
    await provider.discover();
    const online = { ...provider.info, isFound: true };
    const config = suggestConfig([online]);
    expect(JSON.stringify(config)).not.toContain('online');
    const chosen = { ...config, choice: 'default' as const };
    chosen.models = { default: 'online/ollama/large:cloud' };
    expect(selectModel(chosen, [online], 'x')).toMatchObject({ model: 'ollama/large:cloud' });
  });

  it('are used without a copy and with a limited context', async () => {
    const ai = ollama();
    expect(await ai.prepare('ollama/large:cloud', true)).toMatchObject({ model: 'large:cloud' });
    expect(calls.some(({ path: target }) => target === '/api/create')).toBe(false);
    await expect(ai.prepare('ollama/large:cloud')).rejects.toThrow('not on this computer');
    await expect(ai.prepare('ollama/large:20b', true)).rejects.toThrow();
  });
});

it('only offers what the computer can run, without the same model twice', () => {
  const offers = offersFor(HARDWARE);
  expect(offers.find(({ model }) => model === 'gpt-oss:20b')?.isSlow).toBe(false);
  expect(offers.find(({ model }) => model === 'qwen4:35b-a3b')?.isSlow).toBe(true);
  expect(offers.some(({ model }) => model === 'mistral-5-flash:422b-a24b')).toBe(false);
  expect(offersFor({ graphics: 0, memory: 4 })).toEqual([]);
  const all = [...CATALOGUE, ...ONLINE].map(({ model }) => model);
  expect(new Set(all).size).toBe(all.length);
});

it('accepts any other server by its address', async () => {
  answers = { '/v1/models': { data: [{ id: 'models/mine.gguf' }] } };
  const urls = localUrls({ DESKTERITY_LOCAL_URL: `${url}/v1/`, DESKTERITY_OLLAMA: `${url}/none` });
  const ai = new LocalAi(home, { ...urls, lmstudio: `${url}/none` }, () =>
    Promise.resolve(HARDWARE),
  );
  expect((await ai.discover()).local).toEqual([
    { id: 'server/models/mine.gguf', name: 'mine.gguf', efforts: [] },
  ]);
});

it('writes settings for Codex that are apart from those of the person', async () => {
  const ai = ollama();
  const text = await readFile(path.join(ai.configure(), 'config.toml'), 'utf8');
  // Git only leaves the closed space when the agents work freely.
  const rules = (mode: Approvals): Promise<string> =>
    readFile(path.join(ai.configure(mode), 'rules', 'default.rules'), 'utf8');
  expect(await rules('auto')).toContain('prefix_rule(pattern=["git","commit"], decision="allow")');
  expect(await rules('ask')).toBe('');
  expect(text).toMatch(/\[analytics\]\nenabled = false/);
});

it('takes over when the other AIs have no quota left, and is never chosen before them', async () => {
  const provider = createLocalProvider(ollama());
  await provider.discover();
  const local = { ...provider.info, isFound: true };
  const window = { used: 100, resetsAt: null };
  const claude = { id: 'claude' as const, isFound: true, models: [], quota: null };
  const config = suggestConfig([claude, local]);
  expect(config.models.default).toMatch(/^claude/);
  expect(config.fallbacks).toEqual(['claude', 'local']);
  const tired = { ...claude, quota: { fiveHour: window, week: null } };
  expect(selectModel(config, [tired, local], 'Fais un site')).toMatchObject({
    provider: 'local',
    insteadOf: 'claude',
  });
  expect(suggestConfig([local]).models.default).toBe('local/default');
});

it('answers in place of the person only when everything is allowed', async () => {
  const { answerAcp, AcpReader } = await import('../server/drivers/acp.ts');
  const { newConversation, Worklog } = await import('../server/worklog.ts');
  const askPermission = vi.fn(() => Promise.resolve('refuse' as const));
  const request = {
    sessionId: 's',
    toolCall: { toolCallId: 't', title: 'x', kind: 'execute', rawInput: {} },
    options: [
      { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
      { optionId: 'no', name: 'No', kind: 'reject_once' },
    ],
  };
  const answer = async (approvals: 'auto' | 'all'): Promise<unknown> => {
    const log = new Worklog(
      newConversation({
        id: 'c',
        provider: 'gemini',
        folder: home,
        model: 'default',
        approvals,
        effort: 'auto',
        text: 'x',
        now: 1,
      }),
    );
    const host = { log, tools: [], askPermission } as unknown as Parameters<typeof answerAcp>[2];
    return answerAcp('session/request_permission', request, host, new AcpReader(log));
  };
  expect(await answer('auto')).toEqual({ outcome: { outcome: 'selected', optionId: 'no' } });
  expect(await answer('all')).toEqual({ outcome: { outcome: 'selected', optionId: 'yes' } });
  expect(askPermission).toHaveBeenCalledTimes(1);
});
