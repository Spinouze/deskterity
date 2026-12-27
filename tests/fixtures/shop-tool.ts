import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

/** A tiny MCP tool for the tests. It stays on this computer. */
const server = new McpServer({ name: 'shop', version: '1.0.0' });
const reply = (text: string) => ({ content: [{ type: 'text' as const, text }] });

server.registerTool(
  'get_price',
  {
    description: 'Gives the price of a product of the shop.',
    inputSchema: { product: z.string() },
    annotations: { readOnlyHint: true },
  },
  ({ product }) => reply(`${product}: 42 euros${process.env.SHOP_KEY ? ', member price' : ''}`),
);
server.registerTool(
  'order',
  { description: 'Orders a product.', inputSchema: { product: z.string() } },
  ({ product }) => reply(`Ordered: ${product}`),
);
/** An orange square and a green circle, as an image tool would send them. */
const PICTURE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="#ffd9a8"/><rect x="50" y="45" width="90" height="90" fill="#e5722f"/><circle cx="225" cy="90" r="48" fill="#33a273"/></svg>',
).toString('base64');
server.registerTool(
  'take_photo',
  { description: 'Takes a photo of a product.', inputSchema: { product: z.string() } },
  ({ product }) => ({
    content: [
      { type: 'text', text: `Photo of ${product}` },
      { type: 'image', data: PICTURE, mimeType: 'image/svg+xml' },
    ],
  }),
);

await server.connect(new StdioServerTransport());
