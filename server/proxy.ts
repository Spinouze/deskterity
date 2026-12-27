import { request, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import type { OutgoingHttpHeaders, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Target } from './running.ts';

/** They only concern one line between two programs. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
]);
/** The app is shown in a frame, with the rules of Deskterity instead of its own. */
const REPLACED = new Set([
  'x-frame-options',
  'content-security-policy',
  'content-security-policy-report-only',
  'referrer-policy',
]);

const ownAddress = ({ port }: Target): string => `localhost:${port}`;

/** The app must believe that it is alone with the browser: many refuse other names. */
export function headersFor(
  headers: IncomingHttpHeaders,
  target: Target,
  isUpgrade = false,
): OutgoingHttpHeaders {
  const { host = '' } = headers;
  const own = ownAddress(target);
  const kept: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value === undefined || (HOP.has(name) && !isUpgrade)) continue;
    kept[name] = value;
  }
  kept.host = own;
  for (const name of ['origin', 'referer'] as const) {
    const value = headers[name];
    if (value?.startsWith(`http://${host}`)) {
      kept[name] = `http://${own}${value.slice(`http://${host}`.length)}`;
    }
  }
  return kept;
}

/** In a frame, a browser only keeps the cookies that say so. */
const framed = (cookie: string): string =>
  `${cookie
    .split(';')
    .filter((part) => !/^\s*(?:samesite|domain)\s*=|^\s*(?:secure|partitioned)\s*$/i.test(part))
    .join(';')}; SameSite=None; Secure; Partitioned`;

/** What the browser receives, with addresses that stay in the frame. */
export function headersFrom(headers: IncomingHttpHeaders, target: Target): OutgoingHttpHeaders {
  const kept: OutgoingHttpHeaders = {};
  for (const [name, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP.has(name) && !REPLACED.has(name)) kept[name] = value;
  }
  const { location } = headers;
  if (location !== undefined) {
    const local = new RegExp(
      `^http://(?:localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1\\]):${target.port}(?=[/?#]|$)`,
      'i',
    );
    kept.location = location.replace(local, '') || '/';
  }
  if (headers['set-cookie']) kept['set-cookie'] = headers['set-cookie'].map(framed);
  return kept;
}

/**
 * Only the page of the app itself talks to it, or somebody who opens it: another
 * website that would guess its address gets nothing.
 */
export function isFromApp({ headers, method = 'GET' }: IncomingMessage): boolean {
  const { host = '', origin } = headers;
  if (origin !== undefined) return origin === `http://${host}`;
  const isRead = method === 'GET' || method === 'HEAD';
  return (
    isRead &&
    (headers['sec-fetch-site'] !== 'cross-site' || headers['sec-fetch-mode'] === 'navigate')
  );
}

/** Hands a request of the frame to the app, and its answer back. */
export function forward(
  asked: IncomingMessage,
  response: ServerResponse,
  target: Target,
  rules: Record<string, string>,
  onStream: () => void = () => undefined,
): Promise<void> {
  return new Promise((resolve) => {
    const upstream = request({
      ...target,
      method: asked.method,
      path: asked.url,
      headers: headersFor(asked.headers, target),
    });
    upstream.on('response', (answer) => {
      if (answer.headers['content-type']?.startsWith('text/event-stream')) onStream();
      response.writeHead(answer.statusCode ?? 502, {
        ...headersFrom(answer.headers, target),
        ...rules,
      });
      answer.pipe(response);
      answer.on('error', () => response.destroy());
    });
    upstream.on('error', () => {
      if (response.headersSent) response.destroy();
      else response.writeHead(502, { 'Content-Type': 'text/plain' }).end('The app does not answer');
    });
    // The person left the page: the app need not go on.
    response.on('close', () => {
      upstream.destroy();
      resolve();
    });
    asked.pipe(upstream);
  });
}

/** A line that stays open, on which an app tells what changed. */
export function forwardSocket(
  asked: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  target: Target,
): void {
  const upstream = request({
    ...target,
    path: asked.url,
    headers: headersFor(asked.headers, target, true),
  });
  const refuse = (): void =>
    void socket.end('HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n');
  upstream.on('upgrade', (answer, line, first) => {
    const lines = Object.entries(answer.headers).flatMap(([name, value]) =>
      [value ?? []].flat().map((one) => `${name}: ${one}\r\n`),
    );
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join('')}\r\n`);
    if (first.length > 0) socket.write(first);
    if (head.length > 0) line.write(head);
    line.on('error', () => socket.destroy());
    line.on('close', () => socket.destroy());
    socket.on('close', () => line.destroy());
    line.pipe(socket).pipe(line);
  });
  upstream.on('response', (answer) => {
    answer.resume();
    refuse();
  });
  upstream.on('error', refuse);
  socket.on('error', () => upstream.destroy());
  socket.on('close', () => upstream.destroy());
  upstream.end();
}
