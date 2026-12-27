import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import type { IncomingMessage, Server } from 'node:http';
import { z } from 'zod';
import {
  PHONE_KINDS,
  PLACES,
  type PhoneAccess,
  type PhoneKind,
  type Place,
} from '../shared/protocol.ts';
import { findHome, isLocal, isNear, isOwnAddress } from './addresses.ts';
import type { Anywhere } from './anywhere.ts';
import { isSameSecret, type Gate } from './guard.ts';
import { readSaved, replaceFile } from './saved.ts';

const saved = z.object({
  isOn: z.boolean(),
  place: z.enum(PLACES).default('home'),
  phones: z.array(
    z.object({
      id: z.string(),
      kind: z.enum(PHONE_KINDS),
      /** Never the secret itself: this file opens nothing. */
      hash: z.string(),
      addedAt: z.number(),
      seenAt: z.number(),
    }),
  ),
});
type Saved = z.infer<typeof saved>;
type SavedPhone = Saved['phones'][number];

/** Enough to take the phone and scan. */
export const CODE_MS = 10 * 60_000;
const MAX_PHONES = 10;
const YEAR_S = 365 * 24 * 60 * 60;

const hashOf = (secret: string): string => createHash('sha256').update(secret).digest('hex');

export function kindOf(agent = ''): PhoneKind {
  if (/iphone/i.test(agent)) return 'iphone';
  if (/ipad/i.test(agent)) return 'ipad';
  return /android/i.test(agent) ? 'android' : 'other';
}

interface Options {
  file: string;
  port: number;
  /** The access from anywhere. */
  anywhere?: Anywhere;
  /** Tests stay on this computer. */
  host?: string;
  find?: typeof findHome;
  isNear?: (address: string | undefined) => boolean;
  isOwnAddress?: (address: string) => boolean;
}

/**
 * The phones that may look at Deskterity and talk to it. Nothing listens on the network until the
 * person asks for it, and never when they come from anywhere: see `anywhere.ts`. Each phone enters
 * once with a code that it scans, then has its own secret.
 */
export class Phones implements Gate {
  onChange: () => void = () => undefined;
  /** Makes what answers the phones. */
  createServer: (() => Server) | null = null;
  private readonly options: Options;
  private state: Saved = { isOn: false, place: 'home', phones: [] };
  private server: Server | null = null;
  private code: { value: string; until: number } | null = null;
  private expiry: NodeJS.Timeout | undefined;
  private door: string | null = null;
  /** The person wants a code as soon as the way is open. */
  private isAwaited = false;
  private turns: Promise<void> = Promise.resolve();
  private readonly here = new Map<string, Set<() => void>>();
  private writes: Promise<void> = Promise.resolve();

  constructor(options: Options) {
    this.options = options;
    const { anywhere } = options;
    if (anywhere) {
      anywhere.onChange = () => {
        this.onChange();
        // The address may have changed under the code that is shown.
        if (anywhere.origin !== null && (this.isAwaited || this.code)) void this.invite();
      };
    }
  }

  private get place(): Place {
    return this.state.place;
  }

  /** Somebody may come from elsewhere at any time. */
  get isExpected(): boolean {
    return this.server !== null && this.state.phones.length > 0;
  }

  get access(): PhoneAccess {
    const isOpen = this.code !== null && this.code.until > Date.now();
    const { anywhere } = this.options;
    return {
      isOn: this.server !== null,
      place: this.place,
      tunnel: anywhere?.isPossible ? anywhere.tunnel : null,
      phones: this.state.phones.map(({ hash: _, ...phone }) => ({
        ...phone,
        isHere: this.here.has(phone.id),
      })),
      isInviting: isOpen,
      door: isOpen ? this.door : null,
    };
  }

  async load(): Promise<void> {
    this.state = (await readSaved(this.options.file, saved)) ?? this.state;
    if (!this.state.isOn) return;
    if (this.place === 'anywhere' && !this.options.anywhere?.isPossible) {
      // The program is gone. The person decides again: the house is never opened in its place.
      this.state = { ...this.state, isOn: false, place: 'home' };
      return this.save();
    }
    // Another program may have the port today: everything else must still start.
    await this.inTurn(() => this.open()).catch((error: unknown) =>
      console.error('Deskterity:', error),
    );
  }

  turn(isOn: boolean): Promise<void> {
    return this.inTurn(async () => {
      if (isOn && !this.server) await this.open();
      if (!isOn) await this.stop();
      this.state.isOn = isOn;
      await this.save();
      if (isOn && this.state.phones.length === 0) await this.invite();
      this.onChange();
    });
  }

  /** The former way closes first. A phone then scans again: the address is not the same. */
  choose(place: Place): Promise<void> {
    return this.inTurn(async () => {
      if (place === this.place) return;
      if (place === 'anywhere' && !this.options.anywhere?.isPossible) {
        throw new Error('The program of the private access is missing.');
      }
      const wasOn = this.server !== null;
      if (wasOn) await this.stop();
      this.state.place = place;
      await this.save();
      if (wasOn) {
        await this.open();
        await this.invite();
      }
      this.onChange();
    });
  }

  /** Closes, and signs this computer out of the Tailscale account. */
  async forget(): Promise<void> {
    await this.turn(false);
    await this.inTurn(async () => this.options.anywhere?.forget());
    this.onChange();
  }

  /** A new code, for one phone. The former one is no longer worth anything. */
  async invite(): Promise<void> {
    if (!this.server) return;
    const from = await this.findAddress();
    this.isAwaited = this.place === 'anywhere' && from === null;
    if (this.isAwaited) return this.onChange();
    const value = randomBytes(16).toString('base64url');
    this.code = { value, until: Date.now() + CODE_MS };
    clearTimeout(this.expiry);
    this.expiry = setTimeout(() => this.hide(), CODE_MS).unref();
    this.door = from && `${from}/?code=${value}`;
    this.onChange();
  }

  /** Nobody looks at the code any more. */
  hide(): void {
    clearTimeout(this.expiry);
    this.code = null;
    this.isAwaited = false;
    this.onChange();
  }

  async remove(id: string): Promise<void> {
    this.state.phones = this.state.phones.filter((one) => one.id !== id);
    for (const leave of this.here.get(id) ?? []) leave();
    await this.save();
    this.onChange();
  }

  /** The cookie of a phone that brings the right code. Null for anybody else. */
  async enter(code: string, agent: string | undefined): Promise<string | null> {
    const { code: wanted } = this;
    if (!wanted || wanted.until < Date.now() || !isSameSecret(code, wanted.value)) return null;
    this.code = null;
    const id = randomUUID();
    const secret = randomBytes(32).toString('base64url');
    const now = Date.now();
    const phone = { id, kind: kindOf(agent), hash: hashOf(secret), addedAt: now, seenAt: now };
    this.state.phones = [...this.state.phones, phone].slice(-MAX_PHONES);
    await this.save();
    this.onChange();
    return this.cookieOf(`${id}.${secret}`);
  }

  /** Asked again at each visit, so that a phone in use never has to scan again. */
  renew(request: IncomingMessage): string | null {
    const value = this.valueOf(request);
    return value !== null && this.phoneOf(request) ? this.cookieOf(value) : null;
  }

  phoneOf(request: IncomingMessage): SavedPhone | null {
    const [id, secret = ''] = this.valueOf(request)?.split('.', 2) ?? [];
    const phone = this.state.phones.find((one) => one.id === id);
    return phone && isSameSecret(hashOf(secret), phone.hash) ? phone : null;
  }

  /** Remembers that a phone looks now, and how to send it away. */
  arrive(id: string, leave: () => void): () => void {
    const all = this.here.get(id) ?? new Set();
    this.here.set(id, all.add(leave));
    this.see(id);
    return () => {
      if (!all.delete(leave)) return;
      if (all.size === 0 && this.here.get(id) === all) this.here.delete(id);
      this.see(id);
    };
  }

  isNear(address: string | undefined): boolean {
    return this.place === 'anywhere' ? isLocal(address) : (this.options.isNear ?? isNear)(address);
  }

  hasOwnHost(request: IncomingMessage): boolean {
    const { host = '' } = request.headers;
    if (this.place === 'anywhere') return this.farOrigin?.host === host;
    const [address = '', port] = host.split(':');
    return (
      port === String(this.options.port) && (this.options.isOwnAddress ?? isOwnAddress)(address)
    );
  }

  hasOwnOrigin(request: IncomingMessage): boolean {
    const { host, origin } = request.headers;
    const wanted = this.place === 'anywhere' ? this.farOrigin?.origin : `http://${host}`;
    return this.hasOwnHost(request) && origin === wanted;
  }

  hasCookie(request: IncomingMessage): boolean {
    return this.phoneOf(request) !== null;
  }

  async close(): Promise<void> {
    await this.inTurn(() => this.stop());
    await this.writes;
  }

  private get farOrigin(): URL | null {
    const origin = this.options.anywhere?.origin ?? null;
    return origin === null ? null : new URL(origin);
  }

  private async findAddress(): Promise<string | null> {
    if (this.place === 'anywhere') return this.farOrigin?.origin ?? null;
    const address = await (this.options.find ?? findHome)();
    return address && `http://${address}:${this.options.port}`;
  }

  /** Two clicks in a row never open and close at the same time. */
  private inTurn(change: () => Promise<void>): Promise<void> {
    const done = this.turns.then(change);
    this.turns = done.catch(() => undefined);
    return done;
  }

  /** Another Deskterity of the same computer has its own phones. */
  private get cookie(): string {
    return `deskterity-phone-${this.options.port}`;
  }

  private see(id: string): void {
    const phone = this.state.phones.find((one) => one.id === id);
    if (phone) phone.seenAt = Date.now();
    void this.save();
    this.onChange();
  }

  private cookieOf(value: string): string {
    const isSecure = this.place === 'anywhere' && this.farOrigin?.protocol === 'https:';
    const rules = `HttpOnly; SameSite=Lax; Path=/; Max-Age=${YEAR_S}${isSecure ? '; Secure' : ''}`;
    return `${this.cookie}=${value}; ${rules}`;
  }

  private valueOf(request: IncomingMessage): string | null {
    const cookies = (request.headers.cookie ?? '').split(/;\s*/);
    const start = `${this.cookie}=`;
    return cookies.find((one) => one.startsWith(start))?.slice(start.length) ?? null;
  }

  private async open(): Promise<void> {
    const { anywhere, port, host = '0.0.0.0' } = this.options;
    if (this.place === 'home') return this.listen(host);
    // Nothing of the network reaches this door: only the private access, from this computer.
    await this.listen('127.0.0.1');
    anywhere?.start(`127.0.0.1:${port}`);
  }

  private listen(host: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = this.createServer?.();
      if (!server) return reject(new Error('Nothing answers the phones.'));
      server.once('error', reject);
      // The box of the house has no reason to give an address of the internet to this port.
      server.on('connection', (socket) => {
        if (!this.isNear(socket.remoteAddress)) socket.destroy();
      });
      server.listen(this.options.port, host, () => {
        server.off('error', reject);
        server.on('error', (error) => console.error('Deskterity:', error));
        this.server = server;
        resolve();
      });
    });
  }

  private async stop(): Promise<void> {
    clearTimeout(this.expiry);
    this.code = null;
    this.isAwaited = false;
    for (const all of [...this.here.values()]) for (const leave of [...all]) leave();
    const { server } = this;
    this.server = null;
    await Promise.all([
      this.options.anywhere?.stop(),
      server &&
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ]);
  }

  private save(): Promise<void> {
    const content = JSON.stringify(this.state, null, 2);
    const { file } = this.options;
    this.writes = this.writes
      .then(async () => {
        await writeFile(`${file}.tmp`, content, { encoding: 'utf8', mode: 0o600 });
        await replaceFile(`${file}.tmp`, file);
      })
      .catch((error: unknown) => console.error('Deskterity:', error));
    return this.writes;
  }
}
