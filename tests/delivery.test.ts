import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Host } from '../server/driver.ts';
import { TurnQueue } from '../server/rpc.ts';
import { Session } from '../server/session.ts';
import { newConversation } from '../server/worklog.ts';

let session: Session;
let hosts: Host[] = [];
let sent: string[] = [];
let mustFail = false;

beforeEach(() => {
  hosts = [];
  sent = [];
  mustFail = false;
  const conversation = newConversation({
    id: '3f0c5c0e-8f0f-4a53-9a43-0a6b1b2c3d4e',
    provider: 'claude',
    model: 'default',
    folder: process.cwd(),
    approvals: 'ask',
    effort: 'auto',
    text: 'Hello',
    now: Date.now(),
  });
  session = new Session(conversation, {
    start: (host) => {
      if (mustFail) throw new Error('The disk is full');
      hosts.push(host);
      return {
        send: (text) => void sent.push(text),
        judge: async () => undefined,
        interrupt: async () => undefined,
        compact: async () => true,
        close: () => undefined,
      };
    },
    tools: () => [],
    collect: async () => [],
    onChange: () => undefined,
    onQuota: () => undefined,
  });
});

const answer = (text: string): void => {
  const host = hosts.at(-1) as Host;
  host.log.conversation.sessionId ??= 'kept-1';
  host.log.finishText(text);
  host.log.endTurn(null);
  host.turnEnded();
};
const lead = () => session.log.lead;

describe('a message on its way to an AI', () => {
  it('goes to a new conversation of the AI when the former one is gone', () => {
    session.send('Paint the door');
    answer('It is blue.');
    session.close();
    session.send('And the wall?');
    expect(hosts).toHaveLength(2);
    hosts[1]?.ended('No conversation found with session ID: kept-1');
    expect(hosts).toHaveLength(3);
    expect(session.log.conversation.sessionId).toBeNull();
    const again = sent.at(-1) ?? '';
    expect(again).toContain('Your own record of this conversation is gone');
    expect(again).toContain('Assistant: It is blue.');
    // It is the request, not a part of what was said before.
    expect(again.match(/And the wall\?/g)).toHaveLength(1);
    expect(again.endsWith('And the wall?')).toBe(true);
    expect(lead().status).toBe('working');
    expect(session.log.conversation.messages.some(({ from }) => from === 'error')).toBe(false);
  });

  it('does not try again for another problem', () => {
    session.send('Paint the door');
    answer('It is blue.');
    session.close();
    session.send('And the wall?');
    hosts[1]?.ended('Not logged in');
    expect(hosts).toHaveLength(2);
    expect(lead().status).toBe('failed');
    expect(session.log.conversation.sessionId).toBe('kept-1');
  });

  it('is told again when the program died before reading it', () => {
    session.send('Paint the door');
    hosts[0]?.ended('Exit code 1');
    session.send('Go on');
    expect(sent.at(-1)).toContain('it did not reach you:\nPaint the door');
    answer('It is blue.');
    session.send('Thanks');
    expect(sent.at(-1)).not.toContain('did not reach you');
  });

  it('keeps the request when only a thought arrived', () => {
    session.send('Paint the door');
    session.log.appendThought(lead(), 'Checking');
    hosts[0]?.ended('Exit code 1');
    session.send('Go on');
    expect(sent.at(-1)).toContain('it did not reach you:\nPaint the door');
  });

  it('is not told again once the AI did something', () => {
    session.send('Paint the door');
    hosts[0]?.log.finishText('I start.');
    hosts[0]?.ended('Exit code 1');
    session.send('Go on');
    expect(sent.at(-1)).toBe('Go on');
  });

  it('says when the AI cannot start, instead of working for ever', () => {
    mustFail = true;
    session.send('Paint the door');
    expect(lead().status).toBe('failed');
    expect(session.log.conversation.messages.at(-1)).toMatchObject({
      from: 'error',
      text: 'The disk is full',
    });
  });
});

describe('what changed since the AI last listened', () => {
  it('stays with the conversation until the AI answers', () => {
    session.send('Paint the door');
    answer('It is blue.');
    session.move('D:\\Elsewhere');
    const { conversation } = session.log;
    expect(conversation.untold).toEqual([{ kind: 'folder', from: process.cwd() }]);
    session.send('Go on');
    expect(sent.at(-1)).toContain('Your work folder is now D:\\Elsewhere');
    // It never read this message.
    hosts.at(-1)?.ended('Exit code 1');
    expect(conversation.untold).toHaveLength(1);
    session.send('Again');
    expect(sent.at(-1)).toContain('Your work folder is now D:\\Elsewhere');
    answer('Done.');
    expect(conversation.untold).toBeUndefined();
    session.send('Thanks');
    expect(sent.at(-1)).toBe('Thanks');
  });
});

describe('Stop, before the work has started', () => {
  it('drops what waits and tells the one that gets ready', async () => {
    let open = (): void => undefined;
    const done: string[] = [];
    const queue = new TurnQueue<string>(async (turn, isWanted) => {
      if (turn === 'first') await new Promise<void>((resolve) => (open = resolve));
      if (isWanted()) done.push(turn);
    });
    queue.push('first');
    queue.push('second');
    queue.clear();
    queue.push('third');
    open();
    await vi.waitFor(() => expect(done).toEqual(['third']));
  });
});
