import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';

/** Answers like ComfyUI, without a graphics card. */
const after = (name: string): string => process.argv[process.argv.indexOf(name) + 1] ?? '';
const out = after('--output-directory');
const pages = new Map<string, WebSocket>();

interface Asked {
  client_id: string;
  prompt: Record<string, { inputs: Record<string, unknown> }>;
}

function work({ client_id, prompt }: Asked): void {
  const tell = (type: string, data: object): void =>
    pages.get(client_id)?.send(JSON.stringify({ type, data }));
  const text = String(prompt.wanted?.inputs.text);
  tell('executing', { node: 'first' });
  tell('progress', { node: 'first', value: 4, max: 8 });
  if (text === 'hang') return;
  if (text === 'crash') process.exit(3);
  if (text === 'fail') return tell('execution_error', { exception_message: 'Out of memory' });
  tell('executing', { node: 'save' });
  writeFileSync(path.join(out, `${String(prompt.save?.inputs.filename_prefix)}_1_.mp4`), text);
  tell('execution_success', {});
}

const server = createServer((request, response) => {
  const parts: Buffer[] = [];
  request.on('data', (part: Buffer) => parts.push(part));
  request.on('end', () => {
    response.end(JSON.stringify({ prompt_id: 'p' }));
    if (request.url === '/api/prompt') work(JSON.parse(Buffer.concat(parts).toString()) as Asked);
  });
});
new WebSocketServer({ server }).on('connection', (socket, request) => {
  pages.set(new URL(request.url ?? '', 'http://x').searchParams.get('clientId') ?? '', socket);
});
server.listen(Number(after('--port')), '127.0.0.1');
