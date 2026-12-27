import { describe, expect, it } from 'vitest';
import { adviceRequest, adviseTeam, optionsFor, readAdvice } from '../server/advisor.ts';
import type { Host, StartDriver } from '../server/driver.ts';
import type { Means } from '../shared/config.ts';
import type { ModelInfo, ProviderId, ProviderInfo, ToolInfo } from '../shared/protocol.ts';

const provider = (
  id: ProviderId,
  models: ModelInfo[],
  used = 10,
  isFound = true,
): ProviderInfo => ({
  id,
  isFound,
  models,
  quota: { fiveHour: { used, resetsAt: null }, week: null },
});
const claude = provider('claude', [
  { id: 'fable', name: 'Fable 5.2' },
  { id: 'opus', name: 'Opus 5.6', efforts: ['low', 'medium', 'high'] },
  { id: 'haiku', name: 'Haiku 5.5', efforts: [] },
]);
const codex = provider('codex', [
  { id: 'gpt-astra', name: 'Astra' },
  { id: 'gpt-old-astra', name: 'Old Astra', isOlder: true },
]);
const gemini = provider('gemini', [{ id: 'carbon', name: 'Carbon' }], 99);
const local = provider('local', [
  { id: 'gpt-oss', name: 'GPT-OSS' },
  { id: 'chatty', name: 'Chatty', onlyTalks: true },
]);
const online = provider('online', [{ id: 'big', name: 'Big' }]);
const kling: ToolInfo = {
  name: 'kling',
  target: 'https://kling.test',
  status: 'ready',
  tools: ['text_to_video'],
  problem: null,
  loginUrl: null,
};
const means: Means = {
  providers: [claude, codex, gemini, local, online],
  tools: [kling],
  direct: [],
};
const answer = (team: object[]): string =>
  `Here it is:\n\`\`\`json\n${JSON.stringify({ summary: 'Une bonne équipe.', team })}\n\`\`\``;

describe('the request to the AI', () => {
  it('describes what is ready, and leaves out what must not be proposed', () => {
    const text = adviceRequest({ text: 'Fais un site de vélo', language: 'fr' }, means);
    expect(text).toContain('Fais un site de vélo');
    expect(text).toContain('"claude/opus"');
    expect(text).toContain('levels of effort: low, medium, high');
    expect(text).toContain('10% used');
    expect(text).toContain('"tool/kling"');
    expect(text).toContain('Write both in French');
    // Older, only talks, out of quota, or paid by use.
    for (const hidden of ['gpt-old-astra', 'chatty', 'gemini/carbon', 'online/big']) {
      expect(text).not.toContain(`"${hidden}"`);
      expect(text).not.toContain(`"local/${hidden}"`);
    }
  });

  it('works without any request', () => {
    const text = adviceRequest({ text: '  ', language: 'en' }, means);
    expect(text).toContain('wrote no request yet');
    expect(text).toContain('Write both in English');
  });

  it('only gives media to those who can make them', () => {
    const options = optionsFor(means);
    expect(options('image')).toContain('codex/gpt-astra');
    expect(options('image')).not.toContain('claude/opus');
    expect(options('video')).toContain('tool/kling');
    expect(options('video').some((ref) => ref.startsWith('codex/'))).toBe(false);
    expect(options('lead')).not.toContain('tool/kling');
  });
});

describe('a team that already works', () => {
  const lead = 'claude/haiku';

  it('tells the AI who leads', () => {
    expect(adviceRequest({ text: 'x', language: 'en', lead }, means)).toContain(
      'It is "claude/haiku" now',
    );
  });

  it('goes on with its lead when the AI proposes nobody', () => {
    const advice = readAdvice(
      answer([
        { role: 'lead', who: 'codex/unknown', why: 'x' },
        { role: 'code', who: 'codex/gpt-astra', why: 'y' },
      ]),
      means,
      Date.now(),
      lead,
    );
    expect(advice?.team).toEqual({ lead, code: 'codex/gpt-astra' });
    expect(advice?.reasons).toEqual({ code: 'y' });
  });
});

describe('the answer of the AI', () => {
  it('becomes a team with its reasons', () => {
    expect(
      readAdvice(
        answer([
          { role: 'lead', who: 'claude/opus@high', why: 'Très fort   pour décider' },
          { role: 'code', who: 'codex/gpt-astra', why: 'Écrit du code solide' },
          { role: 'video', who: 'tool/kling', why: 'Fait des vidéos' },
        ]),
        means,
      ),
    ).toEqual({
      summary: 'Une bonne équipe.',
      team: { lead: 'claude/opus@high', code: 'codex/gpt-astra', video: 'tool/kling' },
      reasons: {
        lead: 'Très fort pour décider',
        code: 'Écrit du code solide',
        video: 'Fait des vidéos',
      },
    });
  });

  it('forgets the seats that cannot work', () => {
    const advice = readAdvice(
      answer([
        { role: 'lead', who: 'claude/haiku@high', why: 'x' },
        { role: 'lead', who: 'claude/opus', why: 'twice' },
        { role: 'image', who: 'claude/opus', why: 'cannot paint' },
        { role: 'code', who: 'codex/invented', why: 'unknown' },
        { role: 'review', who: 'gemini/carbon', why: 'no quota' },
        { role: 'write', who: 'online/big', why: 'paid' },
        { role: 'cook', who: 'claude/opus', why: 'no such role' },
      ]),
      means,
    );
    // Haiku has no levels of effort.
    expect(advice?.team).toEqual({ lead: 'claude/haiku' });
    expect(advice?.reasons).toEqual({ lead: 'x' });
  });

  it('does not make the lead talk to itself', () => {
    const advice = readAdvice(
      answer([
        { role: 'code', who: 'claude/opus@high', why: 'same one' },
        { role: 'lead', who: 'claude/opus', why: 'x' },
        { role: 'review', who: 'codex/gpt-astra', why: 'y' },
      ]),
      means,
    );
    expect(advice?.team).toEqual({ lead: 'claude/opus', review: 'codex/gpt-astra' });
    expect(advice?.reasons).toEqual({ lead: 'x', review: 'y' });
  });

  it('is refused without a lead or without JSON', () => {
    expect(readAdvice(answer([{ role: 'code', who: 'claude/opus' }]), means)).toBeNull();
    expect(readAdvice('I cannot do that.', means)).toBeNull();
    expect(readAdvice('{"team": "me"}', means)).toBeNull();
  });
});

describe('adviseTeam', () => {
  /** An AI that only does what the test tells it. */
  const ask = (act: (host: Host) => void, signal = new AbortController().signal) => {
    const seen = { closed: 0, host: null as Host | null, received: '' };
    const start: StartDriver = (host) => {
      seen.host = host;
      return {
        send: (text) => {
          seen.received = text;
          setImmediate(() => act(host));
        },
        judge: async () => undefined,
        interrupt: async () => undefined,
        compact: async () => true,
        close: () => void (seen.closed += 1),
      };
    };
    const advice = adviseTeam(
      { by: { provider: 'claude', model: 'opus' }, text: 'Un site', language: 'fr' },
      means,
      { start, onQuota: () => undefined },
      signal,
    );
    return { advice, seen };
  };
  const finish = (host: Host, text: string, problem: string | null = null): void => {
    if (text) host.log.finishText(text);
    host.log.endTurn(problem);
    host.changed();
  };
  const good = answer([{ role: 'lead', who: 'claude/opus', why: 'Le plus solide' }]);

  it('asks once, without tools, then closes the AI', async () => {
    const { advice, seen } = ask((host) => finish(host, good));
    expect(await advice).toMatchObject({ by: 'claude', team: { lead: 'claude/opus' } });
    expect(seen.received).toContain('Un site');
    expect(seen.host?.tools).toEqual([]);
    expect(seen.host?.isOnce).toBe(true);
    expect(seen.host?.log.conversation.approvals).toBe('plan');
    expect(seen.closed).toBe(1);
  });

  it('refuses everything that the AI wants to do', async () => {
    const { advice } = ask(async (host) => {
      const description = { kind: 'run' as const, title: 'dir', lines: [] };
      const decision = await host.askPermission(host.log.lead.id, description, false);
      finish(host, decision === 'refuse' ? good : 'It was allowed!');
    });
    expect((await advice).team.lead).toBe('claude/opus');
  });

  it('fails when the AI fails or answers something else', async () => {
    await expect(ask((host) => finish(host, '', 'No quota')).advice).rejects.toThrow('No quota');
    await expect(ask((host) => finish(host, 'Hello')).advice).rejects.toThrow('No team');
  });

  it('stops when the person no longer waits', async () => {
    const controller = new AbortController();
    const { advice, seen } = ask(() => controller.abort(), controller.signal);
    await expect(advice).rejects.toThrow();
    expect(seen.closed).toBe(1);
  });
});
