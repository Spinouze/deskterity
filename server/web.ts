import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import { z } from 'zod';
import { imageType, MEDIA_TYPES } from '../shared/media.ts';
import type { App } from './app.ts';
import type { Gate, Guard } from './guard.ts';
import { MAX_FILE_BYTES, type Attachments } from './attachments.ts';
import { MEDIA_NAME, type MediaStore } from './media.ts';
import type { Send } from './pages.ts';
import type { Phones } from './phones.ts';
import { fileOf, policyFor, policyForApp, type Previews, type Site } from './preview.ts';
import { forward, forwardSocket, isFromApp } from './proxy.ts';
import { forPhone } from './rights.ts';
import type { ToolHub } from './tools.ts';
import type { OfflineVoices } from './voices.ts';

const TYPES: Record<string, string> = {
  '.wav': 'audio/wav',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.ico': 'image/x-icon',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

/** `blob:` is for the pictures packed inside a 3D object. */
const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; " +
    "font-src 'self'; frame-src http://*.localhost:*; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:; base-uri 'none'; " +
    "form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

function reply(
  response: ServerResponse,
  status: number,
  body: string | Buffer,
  type = '.txt',
): void {
  const lasting = response.getHeader('Cache-Control');
  response.writeHead(status, {
    ...HEADERS,
    'Content-Type': TYPES[type] ?? 'text/plain; charset=utf-8',
    ...(lasting === undefined ? {} : { 'Cache-Control': lasting }),
  });
  response.end(body);
}

/** For what is named after its content: it never changes. */
const FOR_EVER = 'private, max-age=31536000, immutable';

/** An SVG image may hold scripts: opened alone, it can do nothing. */
const MEDIA_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'Cache-Control': FOR_EVER,
};

const typeOf = (file: string): string => {
  const extension = path.extname(file).toLowerCase();
  return TYPES[extension] ?? MEDIA_TYPES[extension] ?? 'application/octet-stream';
};

/** Sends a file of a project to the page that an agent made. */
async function sendPage(
  request: IncomingMessage,
  response: ServerResponse,
  site: Site,
): Promise<void> {
  // Such a program would stay in the browser and hide the next changes.
  if (request.method !== 'GET' || request.headers['service-worker'] !== undefined) {
    return reply(response, 405, 'Method not allowed');
  }
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  const { referer = '', host = '' } = request.headers;
  // A page in a folder often believes that it is at the root.
  const from = URL.canParse(referer) ? new URL(referer) : null;
  const beside = from?.host === host ? path.posix.dirname(from.pathname) + pathname : pathname;
  const file = (await fileOf(site.folder, pathname)) ?? (await fileOf(site.folder, beside));
  if (file === null) return reply(response, 404, 'Not found');
  const port = Number(host.split(':')[1]);
  return sendFile(file, request.headers.range, response, {
    'Content-Security-Policy': policyFor(site, port),
    'Referrer-Policy': 'same-origin',
    'X-DNS-Prefetch-Control': 'off',
  });
}

/** Hands a request to an app that runs, for the frame that shows it. */
async function sendApp(
  request: IncomingMessage,
  response: ServerResponse,
  app: App,
  owner: string,
): Promise<void> {
  if (!isFromApp(request)) return reply(response, 403, 'Forbidden');
  // Such a program would stay in the browser and hide the next changes.
  if (request.headers['service-worker'] !== undefined) {
    return reply(response, 405, 'Method not allowed');
  }
  const target = app.launcher.targetOf(owner);
  if (!target) return reply(response, 503, 'This app does not run');
  const { host = '' } = request.headers;
  const rules = {
    'content-security-policy': policyForApp(host, Number(host.split(':')[1])),
    'referrer-policy': 'same-origin',
  };
  await forward(request, response, target, rules, () => app.launcher.noteLive(owner));
}

/** Sends a media, or the part of it that a video player asks for. */
async function sendFile(
  file: string,
  range: string | undefined,
  response: ServerResponse,
  headers: Record<string, string>,
): Promise<void> {
  const info = await stat(file).catch(() => null);
  if (!info) return reply(response, 404, 'Not found');
  const { size } = info;
  const [, from = '', to = ''] = /^bytes=(\d*)-(\d*)$/.exec(range ?? '') ?? [];
  const isPart = from !== '' || to !== '';
  // "-500" means the last 500 bytes.
  const start = from === '' ? (isPart ? Math.max(size - Number(to), 0) : 0) : Number(from);
  const end = from === '' || to === '' ? size - 1 : Math.min(Number(to), size - 1);
  if (isPart && start > end) {
    response.writeHead(416, { ...HEADERS, 'Content-Range': `bytes */${size}` }).end();
    return;
  }
  response.writeHead(isPart ? 206 : 200, {
    ...HEADERS,
    'Content-Type': typeOf(file),
    ...headers,
    'Content-Length': end - start + 1,
    'Accept-Ranges': 'bytes',
    ...(isPart ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  });
  // Players often stop halfway: that is not a problem.
  await pipeline(createReadStream(file, { start, end }), response).catch(() => undefined);
}

/** The person comes back from the website of a tool, without the cookie. */
async function finishLogin(
  { searchParams }: URL,
  response: ServerResponse,
  tools: ToolHub,
): Promise<void> {
  try {
    const code = searchParams.get('code');
    if (code === null) throw new Error(searchParams.get('error') ?? 'No code.');
    await tools.finishLogin(searchParams.get('state') ?? '', code);
    reply(
      response,
      200,
      'Connecté. Tu peux fermer cet onglet.\nSigned in. You can close this tab.',
    );
  } catch (error) {
    console.error('Deskterity:', error);
    reply(response, 400, 'La connexion a échoué. Réessaie depuis Deskterity.\nThe login failed.');
  }
}

/** Keeps a file that the person gives with a message. Its name comes in a header. */
async function receiveFile(
  request: IncomingMessage,
  response: ServerResponse,
  attachments: Attachments,
): Promise<void> {
  if (Number(request.headers['content-length'] ?? 0) > MAX_FILE_BYTES) {
    return reply(response, 413, 'Too big');
  }
  const { 'x-name': name = '' } = request.headers;
  const file = await attachments.add(decodeURIComponent(String(name)), request);
  reply(response, 200, JSON.stringify(file), '.json');
}

const speech = z.strictObject({
  language: z.enum(['fr', 'en']),
  voice: z.string().max(40),
  text: z.string().min(1).max(1000),
});
const MAX_SPEECH_BYTES = 10_000;

/** Reads one sentence with a voice of this computer. */
async function sendSpeech(
  request: IncomingMessage,
  response: ServerResponse,
  voices: OfflineVoices,
): Promise<void> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_SPEECH_BYTES) return reply(response, 413, 'Too long');
    chunks.push(chunk);
  }
  const { language, voice, text } = speech.parse(JSON.parse(Buffer.concat(chunks).toString()));
  reply(response, 200, await voices.say(language, voice, text), '.wav');
}

/** What a page needs, on the computer and on a phone. */
interface Rooms {
  media: MediaStore;
  /** Where the page itself is. */
  folder: string;
  voices?: OfflineVoices | undefined;
  attachments?: Attachments | undefined;
}

/** Everything that a page may read or give, once the gate let it in. */
async function serveRooms(
  request: IncomingMessage,
  response: ServerResponse,
  gate: Gate,
  { media, folder, voices, attachments }: Rooms,
): Promise<void> {
  const { pathname } = new URL(request.url ?? '/', 'http://localhost');
  if (request.method === 'POST') {
    // Another website could send something, even if it cannot read the answer.
    if (!gate.hasOwnOrigin(request)) return reply(response, 403, 'Forbidden');
    if (pathname === '/speech' && voices) return sendSpeech(request, response, voices);
    if (pathname === '/files' && attachments) return receiveFile(request, response, attachments);
  }
  if (request.method !== 'GET') return reply(response, 405, 'Method not allowed');

  const [, name = ''] = /^\/media\/(.+)$/.exec(pathname) ?? [];
  if (MEDIA_NAME.test(name)) {
    const file = path.join(media.folder, name);
    return sendFile(file, request.headers.range, response, MEDIA_HEADERS);
  }

  const [, given = ''] = /^\/files\/([0-9a-f-]+)$/.exec(pathname) ?? [];
  if (given !== '' && attachments) {
    const found = await attachments.find(given);
    // Only the images are shown: another file could hide a page.
    if (!found || imageType(found.name) === null) return reply(response, 404, 'Not found');
    return sendFile(attachments.pathOf(found), undefined, response, MEDIA_HEADERS);
  }

  const root = path.resolve(folder);
  const file = path.resolve(root, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(root + path.sep)) return reply(response, 404, 'Not found');
  try {
    const body = await readFile(file);
    // Their name changes with what they hold.
    if (pathname.startsWith('/assets/')) response.setHeader('Cache-Control', FOR_EVER);
    reply(response, 200, body, path.extname(file));
  } catch {
    reply(response, 404, 'Not found');
  }
}

async function serve(
  request: IncomingMessage,
  response: ServerResponse,
  app: App,
  guard: Guard,
  tools: ToolHub,
  previews: Previews,
  rooms: Rooms,
): Promise<void> {
  const site = previews.siteOf(request.headers.host);
  if (site && 'owner' in site) return sendApp(request, response, app, site.owner);
  if (site) return sendPage(request, response, site);
  if (!guard.hasOwnHost(request)) return reply(response, 403, 'Forbidden');
  const url = new URL(request.url ?? '/', 'http://localhost');
  const [, tool] = /^\/mcp\/([a-z0-9-]+)$/.exec(url.pathname) ?? [];
  if (tool !== undefined) return tools.handle(tool, request, response);
  const isRead = request.method === 'GET';
  if (isRead && url.pathname === '/oauth/callback') return finishLogin(url, response, tools);

  if (isRead && guard.matches(url.searchParams.get('key') ?? '')) {
    // The key leaves the address bar at once and stays in a protected cookie.
    response.writeHead(303, { ...HEADERS, Location: '/', 'Set-Cookie': guard.cookie });
    response.end();
    return;
  }
  if (!guard.hasCookie(request)) {
    return reply(
      response,
      403,
      'Ouvre Deskterity avec son lanceur.\nPlease open Deskterity with its launcher.',
    );
  }
  return serveRooms(request, response, guard, rooms);
}

/** A stranger learns nothing, and the person learns what to do. */
function turnAway(response: ServerResponse, french: string, english: string): void {
  const line = (language: string, text: string): string => `<p lang="${language}">${text}</p>`;
  const page =
    '<!doctype html><meta charset="utf-8"><title>Deskterity</title>' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<body style="margin:0;padding:15vh 24px;font:20px/1.5 system-ui;color:#f3efe6;background:#17191f">' +
    `${line('fr', french)}${line('en', english)}`;
  reply(response, 403, page, '.html');
}

/** Only the page, its files and its live connection: a phone finds nothing else there. */
async function servePhone(
  request: IncomingMessage,
  response: ServerResponse,
  phones: Phones,
  rooms: Rooms,
): Promise<void> {
  if (!phones.hasOwnHost(request)) return reply(response, 403, 'Forbidden');
  const code = new URL(request.url ?? '/', 'http://localhost').searchParams.get('code');
  // Some phones look at a link before the person opens it: the code would be used up.
  const isLooking = request.headers['sec-purpose'] !== undefined;
  if (code !== null && request.method === 'GET' && !isLooking) {
    const cookie =
      phones.renew(request) ?? (await phones.enter(code, request.headers['user-agent']));
    if (cookie === null) {
      return turnAway(
        response,
        'Ce code ne marche plus. Affiche un nouveau code sur ton ordinateur.',
        'This code no longer works. Show a new code on your computer.',
      );
    }
    // The code leaves the address bar at once.
    response.writeHead(303, { ...HEADERS, Location: '/', 'Set-Cookie': cookie }).end();
    return;
  }
  const cookie = phones.renew(request);
  if (cookie === null) {
    return turnAway(
      response,
      'Ce téléphone n’a pas accès à Deskterity. Sur ton ordinateur, ouvre Réglages, puis Téléphone, et scanne le code.',
      'This phone cannot open Deskterity. On your computer, open Settings, then Phone, and scan the code.',
    );
  }
  response.setHeader('Set-Cookie', cookie);
  return serveRooms(request, response, phones, rooms);
}

type Answer = (request: IncomingMessage, response: ServerResponse) => Promise<void>;

const answering = (answer: Answer): Server =>
  createServer((request, response) => {
    answer(request, response).catch((error: unknown) => {
      console.error('Deskterity:', error);
      if (!response.headersSent) reply(response, 400, 'Bad request');
    });
  });

/** More than this on its way to a page, in bytes: it cannot keep up. */
const MAX_WAITING = 2_000_000;

/** Joins a page that the gate let in. A phone neither asks nor receives everything. */
function join(page: WebSocket, app: App, isPhone: boolean): () => void {
  const send: Send = (message) => {
    const shown = isPhone ? forPhone(message) : message;
    if (shown && page.readyState === page.OPEN) page.send(JSON.stringify(shown));
  };
  send.isLate = () => page.bufferedAmount > MAX_WAITING;
  send.isPhone = isPhone;
  page.on('message', (data) => void app.receive(String(data), send));
  return app.connect(send);
}

const refuse = (socket: Duplex): void => {
  socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
};
const newSockets = (): WebSocketServer =>
  new WebSocketServer({ noServer: true, maxPayload: 1_000_000 });

/** How often to look whether a phone is still there: it may leave without a word. */
const PULSE_MS = 20_000;

/** What answers the phones, apart from what answers the computer. */
export function createPhoneServer(app: App, phones: Phones, rooms: Rooms): Server {
  const server = answering((request, response) => servePhone(request, response, phones, rooms));
  const sockets = newSockets();
  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy());
    const phone = phones.phoneOf(request);
    if (!phone || !phones.hasOwnOrigin(request)) return refuse(socket);
    sockets.handleUpgrade(request, socket, head, (page) => {
      const disconnect = join(page, app, true);
      const leave = phones.arrive(phone.id, () => page.terminate());
      let isAlive = true;
      page.on('pong', () => (isAlive = true));
      const pulse = setInterval(() => {
        if (!isAlive) return page.terminate();
        isAlive = false;
        page.ping();
      }, PULSE_MS);
      const end = (): void => {
        clearInterval(pulse);
        disconnect();
        leave();
      };
      page.on('close', end);
      page.on('error', end);
    });
  });
  return server;
}

export function createWebServer(
  app: App,
  guard: Guard,
  tools: ToolHub,
  media: MediaStore,
  folder: string,
  previews: Previews,
  voices?: OfflineVoices,
  attachments?: Attachments,
): Server {
  const rooms = { media, folder, voices, attachments };
  const server = answering((request, response) =>
    serve(request, response, app, guard, tools, previews, rooms),
  );
  const sockets = newSockets();

  server.on('upgrade', (request, socket, head) => {
    // Without this, a connection cut at the wrong moment would stop the whole program.
    socket.on('error', () => socket.destroy());
    const site = previews.siteOf(request.headers.host);
    const target = site && 'owner' in site && app.launcher.targetOf(site.owner);
    if (target && request.headers.origin !== undefined && isFromApp(request)) {
      app.launcher.noteLive(site.owner);
      forwardSocket(request, socket, head, target);
      return;
    }
    if (!guard.hasOwnHost(request) || !guard.hasOwnOrigin(request) || !guard.hasCookie(request)) {
      return refuse(socket);
    }
    sockets.handleUpgrade(request, socket, head, (page) => {
      const disconnect = join(page, app, false);
      page.on('close', disconnect);
      page.on('error', disconnect);
    });
  });
  return server;
}
