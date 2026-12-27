import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/** Compares without telling, by its duration, how close the guess is. */
export function isSameSecret(given: string, expected: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Decides who may talk to a server. */
export interface Gate {
  hasOwnHost(request: IncomingMessage): boolean;
  hasOwnOrigin(request: IncomingMessage): boolean;
  hasCookie(request: IncomingMessage): boolean;
}

/**
 * Agents can change files and run commands, so only the page opened by this
 * launch may talk to the server: other websites and programs are refused.
 */
export class Guard implements Gate {
  readonly key: string;
  private readonly port: number;

  constructor(port: number, key = randomBytes(32).toString('base64url')) {
    this.key = key;
    this.port = port;
  }

  get cookie(): string {
    return `${this.cookieName}=${this.key}; HttpOnly; SameSite=Strict; Path=/`;
  }

  /** Stops DNS rebinding: the address must be the local one, by name. */
  hasOwnHost(request: IncomingMessage): boolean {
    return this.hosts.includes(request.headers.host ?? '');
  }

  hasOwnOrigin(request: IncomingMessage): boolean {
    return this.hosts.some((host) => request.headers.origin === `http://${host}`);
  }

  hasCookie(request: IncomingMessage): boolean {
    const cookies = (request.headers.cookie ?? '').split(/;\s*/);
    return cookies.some((cookie) => {
      const [name, value] = cookie.split('=', 2);
      return name === this.cookieName && this.matches(value ?? '');
    });
  }

  matches(value: string): boolean {
    return isSameSecret(value, this.key);
  }

  private get cookieName(): string {
    return `deskterity-${this.port}`;
  }

  private get hosts(): string[] {
    return [`127.0.0.1:${this.port}`, `localhost:${this.port}`];
  }
}
