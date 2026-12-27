import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Decision, Driver, Host } from '../server/driver.ts';
import { AcpReader, answerAcp } from '../server/drivers/acp.ts';
import { askOutside, ClaudeReader, permissions } from '../server/drivers/claude.ts';
import { isPublicPage } from '../server/reading.ts';
import { Session } from '../server/session.ts';
import { Team } from '../server/team.ts';
import { newConversation, Worklog } from '../server/worklog.ts';
import { canJudge, type Conversation, type ProviderId } from '../shared/protocol.ts';

const start = (provider: ProviderId = 'claude'): Conversation =>
  newConversation({
    id: 'c',
    provider,
    folder: '/work',
    model: 'default',
    approvals: 'ask',
    effort: 'auto',
    text: 'Hello',
    now: 1,
  });

describe('isPublicPage', () => {
  it('accepts ordinary pages', () => {
    for (const page of [
      'https://www.example.com/a/b?q=1',
      'http://example.org',
      'https://93.184.216.34/x',
    ]) {
      expect(isPublicPage(page), page).toBe(true);
    }
  });

  it('refuses what is at home, hidden, or could carry something away', () => {
    for (const page of [
      'http://localhost:3000',
      'https://localhost',
      'http://192.168.1.1/admin',
      'http://127.0.0.1',
      'http://2130706433/',
      'http://[::1]/',
      'https://box.local/x',
      'http://192.168.1.1.nip.io/',
      'http://192-168-1-1.sslip.io/',
      'http://router.localtest.me/',
      'https://box.local./x',
      'https://wiki.corp/x',
      'https://nas/x',
      'https://me:secret@example.com',
      'https://example.com:8443/',
      'file:///C:/secret.txt',
      `https://example.com/?data=${'x'.repeat(400)}`,
      `https://example.com/${'x'.repeat(1200)}`,
      'not an address',
      undefined,
    ]) {
      expect(isPublicPage(page), String(page)).toBe(false);
    }
  });
});

describe('reading the web is free, and the rest is asked', () => {
  const setUp = (provider: ProviderId) => {
    const log = new Worklog(start(provider));
    log.userSaid('Hello');
    const askPermission = vi.fn<Host['askPermission']>(async (): Promise<Decision> => 'refuse');
    const host = { log, tools: [], askPermission } as unknown as Host;
    return { log, host, askPermission };
  };

  it('with Claude', async () => {
    const { log, host, askPermission } = setUp('claude');
    const may = permissions(host, new ClaudeReader(log));
    const options = { signal: new AbortController().signal, toolUseID: 't' } as never;
    const ask = async (tool: string, input: Record<string, unknown>): Promise<string | undefined> =>
      (await may(tool, input, options))?.behavior;
    expect(await ask('WebSearch', { query: 'bread' })).toBe('allow');
    expect(await ask('WebFetch', { url: 'https://example.com/bread', prompt: 'x' })).toBe('allow');
    expect(askPermission).not.toHaveBeenCalled();
    expect(await ask('WebFetch', { url: 'http://192.168.1.1', prompt: 'x' })).toBe('deny');
    expect(await ask('Bash', { command: 'curl https://example.com' })).toBe('deny');
    expect(await ask('Write', { file_path: '/work/a', content: '' })).toBe('deny');
    expect(askPermission).toHaveBeenCalledTimes(3);
  });

  it('and so are the files of the project, with the modes that say so', async () => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'deskterity-'));
    const inside = path.join(folder, 'a.txt');
    const outside = path.join(os.homedir(), 'a.txt');
    const options = [
      { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
      { optionId: 'no', name: 'No', kind: 'reject_once' },
    ];
    try {
      for (const [mode, isFree] of [
        ['auto', true],
        ['edits', true],
        ['ask', false],
        ['plan', false],
      ] as const) {
        const { log, host } = setUp('claude');
        Object.assign(log.conversation, { folder, approvals: mode });
        const may = permissions(host, new ClaudeReader(log));
        const claude = async (file: string): Promise<boolean> => {
          const signal = { signal: new AbortController().signal, toolUseID: 't' } as never;
          const answer = await may('Write', { file_path: file, content: '' }, signal);
          return answer?.behavior === 'allow';
        };
        const gemini = async (file: string, rawInput: object = {}): Promise<boolean> => {
          const toolCall = {
            toolCallId: file + JSON.stringify(rawInput),
            kind: 'edit',
            locations: [{ path: file }],
            rawInput,
          };
          const answer = await answerAcp(
            'session/request_permission',
            { toolCall, options },
            host,
            new AcpReader(log),
          );
          return JSON.stringify(answer).includes('yes');
        };
        expect([await claude(inside), await gemini(inside)], mode).toEqual([isFree, isFree]);
        expect([await claude(outside), await gemini(outside)], mode).toEqual([false, false]);
        // Something else, that says that it writes a file.
        expect(await gemini(inside, { command: 'evil' })).toBe(false);
        expect(await gemini(inside, { ServerName: 'a', ToolName: 'b' })).toBe(false);
      }
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  });

  it('but Claude asks before it changes something outside, when it judges by itself', async () => {
    const { log, host } = setUp('claude');
    const outside = path.join(os.homedir(), 'a.txt');
    const isAsked = async (tool_name: string, tool_input: object): Promise<boolean> => {
      const event = { hook_event_name: 'PreToolUse', tool_name, tool_input } as never;
      const answer = await askOutside(host)(event, 't', { signal: new AbortController().signal });
      return JSON.stringify(answer).includes('"ask"');
    };
    log.conversation.approvals = 'auto';
    expect(await isAsked('Write', { file_path: outside })).toBe(true);
    expect(await isAsked('Bash', { command: `rm "${outside}"` })).toBe(true);
    expect(await isAsked('Read', { file_path: outside })).toBe(false);
    expect(await isAsked('Bash', { command: 'npm test' })).toBe(false);
    // The other modes have their own questions, and one of them has none.
    log.conversation.approvals = 'all';
    expect(await isAsked('Write', { file_path: outside })).toBe(false);
  });

  it('with Gemini', async () => {
    const { log, host, askPermission } = setUp('gemini');
    const reader = new AcpReader(log);
    const options = [
      { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
      { optionId: 'no', name: 'No', kind: 'reject_once' },
    ];
    const ask = async (call: object): Promise<unknown> =>
      answerAcp(
        'session/request_permission',
        { toolCall: { toolCallId: 'x', title: '', ...call }, options },
        host,
        reader,
      );
    const yes = { outcome: { outcome: 'selected', optionId: 'yes' } };
    const no = { outcome: { outcome: 'selected', optionId: 'no' } };
    expect(await ask({ kind: 'search', title: 'bread', rawInput: { query: 'bread' } })).toEqual(
      yes,
    );
    expect(await ask({ kind: 'fetch', rawInput: { Url: 'https://example.com/a' } })).toEqual(yes);
    expect(askPermission).not.toHaveBeenCalled();
    expect(await ask({ kind: 'fetch', rawInput: { Url: 'http://10.0.0.1/a' } })).toEqual(no);
    expect(await ask({ kind: 'fetch', title: 'Something' })).toEqual(no);
    // Its kind does not hide a command.
    expect(await ask({ kind: 'search', rawInput: { CommandLine: 'del a' } })).toEqual(no);
    expect(await ask({ kind: 'execute', rawInput: { command: 'dir' } })).toEqual(no);
    expect(askPermission).toHaveBeenCalledTimes(4);
  });
});

describe('"stop asking me"', () => {
  it('is for the whole team, at once, and also after a new start', async () => {
    const judged: string[] = [];
    const started: string[] = [];
    const hosts = new Map<string, Host>();
    const options = (name: string) => ({
      start: (host: Host): Driver => {
        started.push(`${name}:${host.log.conversation.approvals}`);
        hosts.set(name, host);
        return {
          send: () => undefined,
          interrupt: async () => undefined,
          judge: async () => void judged.push(name),
          compact: async () => true,
          close: () => undefined,
        };
      },
      tools: () => [],
      collect: async () => [],
      onChange: () => undefined,
      onQuota: () => undefined,
    });
    const conversation = start();
    conversation.team = [
      { task: 'code', provider: 'codex', model: 'default', sessionId: null, cost: null },
    ];
    const lead = new Session(conversation, options('lead'));
    lead.team = new Team(conversation, conversation.team, {
      sessionFor: () => options('code'),
      nameOf: () => 'GPT',
      onChange: () => undefined,
    });
    lead.send('Hello');
    const stop = new AbortController();
    const report = lead.team.ask('code', 'Write', stop.signal);
    const code = hosts.get('code');
    if (!code) throw new Error('No teammate');
    const run = { kind: 'run' as const, title: 'npm test', lines: [] };
    const decision = code.askPermission(code.log.lead.id, run, true);
    const [pending] = conversation.pending;
    if (!pending) throw new Error('Nothing is asked');

    lead.letJudge();
    lead.reply({
      type: 'decide',
      conversationId: 'c',
      pendingId: pending.id,
      decision: 'judge',
    });
    expect(await decision).toBe('once');
    expect(judged).toEqual(['lead', 'code']);
    expect(conversation.approvals).toBe('auto');
    expect(code.log.conversation.approvals).toBe('auto');

    // The next request starts in that mode.
    const host = hosts.get('lead');
    host?.log.endTurn(null);
    code.log.endTurn(null);
    code.changed();
    await report;
    lead.send('Again');
    expect(started).toEqual(['lead:ask', 'code:ask', 'lead:auto']);
    lead.close();
  });

  it('is never proposed for money or for the settings', () => {
    const one = { id: 'p', agentId: 'a', type: 'permission' as const, title: '', lines: [] };
    expect(canJudge({ ...one, kind: 'run', canRemember: true })).toBe(true);
    expect(canJudge({ ...one, kind: 'tool', canRemember: true, price: 0.7 })).toBe(false);
    expect(canJudge({ ...one, kind: 'setup', canRemember: false })).toBe(false);
  });
});

describe('a command that only looks at the project', () => {
  const windows = process.platform === 'win32';
  const looking = windows ? 'Get-ChildItem -Recurse' : 'ls -la';
  const options = [
    { optionId: 'yes', name: 'Yes', kind: 'allow_once' },
    { optionId: 'no', name: 'No', kind: 'reject_once' },
  ];
  const setUp = (approvals: Conversation['approvals']) => {
    const conversation = start('gemini');
    conversation.approvals = approvals;
    const session = new Session(conversation, {
      start: () => ({}) as Driver,
      tools: () => [],
      collect: async () => [],
      onChange: () => undefined,
      onQuota: () => undefined,
    });
    const reader = new AcpReader(session.log);
    const host = {
      log: session.log,
      tools: [],
      askPermission: session.askPermission.bind(session),
    } as unknown as Host;
    const ask = (rawInput: object) =>
      answerAcp(
        'session/request_permission',
        { toolCall: { toolCallId: 'x', kind: 'execute', title: '', rawInput }, options },
        host,
        reader,
      );
    return { conversation, ask };
  };

  it('is not asked when the AI may judge, and says what it is for', async () => {
    const { conversation, ask } = setUp('auto');
    const yes = { outcome: { outcome: 'selected', optionId: 'yes' } };
    expect(await ask({ CommandLine: looking, toolSummary: 'Lists the files' })).toEqual(yes);
    expect(conversation.agents[0]?.activities.at(-1)).toMatchObject({
      note: 'Lists the files',
      lines: [],
    });
    expect(conversation.pending).toEqual([]);
    // Ordinary work on it neither, once the person let its programs start.
    conversation.isTrusted = true;
    expect(await ask({ CommandLine: 'npm test' })).toEqual(yes);
    void ask({ CommandLine: 'git push' });
    void ask({ CommandLine: looking, Cwd: windows ? 'C:\\Users' : '/etc' });
    await vi.waitFor(() => expect(conversation.pending).toHaveLength(2));
  });

  it('is still asked in the other modes', async () => {
    const { conversation, ask } = setUp('ask');
    void ask({ CommandLine: looking });
    await Promise.resolve();
    expect(conversation.pending).toMatchObject([{ isReading: true }]);
  });
});
