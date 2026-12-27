import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Order } from '../server/makers.ts';
import { createMakerServer, type MakerDesk } from '../server/setup.ts';
import { OWN_CARD } from '../shared/services.ts';

const make = vi.fn<MakerDesk['make']>(async () => ({ status: 'done', text: 'Saved.' }));
const client = new Client({ name: 'test', version: '1' });
const connect = async (): Promise<void> => {
  const server = createMakerServer({
    isSelf: () => false,
    makers: (task) => (task === 'sound' ? [] : [OWN_CARD]),
    make,
    wait: async () => ({ status: 'done', text: '' }),
  });
  const [ours, theirs] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(theirs), client.connect(ours)]);
};
const ask = async (more: object): Promise<Order | undefined> => {
  make.mockClear();
  const given = { prompt: 'A cat', file: 'videos/cat.mp4', ...more };
  await client.callTool({ name: 'make_video', arguments: given });
  return make.mock.calls[0]?.[0];
};

afterEach(() => client.close());

describe('the tools that make media', () => {
  it('asks for little, and names the three shapes', async () => {
    await connect();
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name)).toEqual(['make_image', 'make_video', 'wait_media']);
    const video = tools.find(({ name }) => name === 'make_video');
    expect(video?.inputSchema.required).toEqual(['prompt', 'file']);
    expect(video?.inputSchema.properties?.shape).toMatchObject({
      enum: ['wide', 'tall', 'square'],
    });
    expect(video?.description).toContain(OWN_CARD);
  });

  it('understands a shape written in another way', async () => {
    await connect();
    const shapes = { '16:9': 'wide', '9:16': 'tall', '1024x1024': 'square', Portrait: 'tall' };
    for (const [shape, expected] of Object.entries(shapes)) {
      expect(await ask({ shape })).toMatchObject({ shape: expected });
    }
    expect(await ask({})).toMatchObject({ shape: 'wide', seconds: 8 });
    expect(await ask({ shape: 'triangle' })).toBeUndefined();
  });
});
