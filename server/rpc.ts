import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { z } from 'zod';

const TIME_TO_LEAVE_MS = 2000;

const rpcId = z.union([z.string(), z.number()]);
const rpcMessage = z.object({
  id: rpcId.nullish(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number(), message: z.string() }).nullish(),
});
export type RpcId = z.infer<typeof rpcId>;

export class RpcError extends Error {
  readonly code: number;
  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

export interface RpcHandlers {
  onNotification: (method: string, params: unknown) => void;
  /** Its result, or its error, is sent back to the program. */
  onRequest: (method: string, params: unknown, id: RpcId) => Promise<unknown>;
  onExit: (problem: string | null) => void;
}

interface Call {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

const running = new Set<ChildProcessWithoutNullStreams>();

/** Before Deskterity stops: a program that does not leave by itself is closed. */
export async function closePrograms(): Promise<void> {
  if (running.size === 0) return;
  const gone = Promise.all(
    [...running].map((child) => new Promise((resolve) => child.once('close', resolve))),
  );
  await Promise.race([gone, new Promise((resolve) => setTimeout(resolve, TIME_TO_LEAVE_MS))]);
  for (const child of running) child.kill();
}

/** Talks JSON-RPC, one message per line, with a program started for it. */
export class RpcProcess {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly handlers: RpcHandlers;
  private readonly calls = new Map<RpcId, Call>();
  private lastId = 0;
  private closed = false;
  private complaint = '';

  constructor(
    command: string,
    args: string[],
    cwd: string,
    handlers: RpcHandlers,
    env = process.env,
  ) {
    this.handlers = handlers;
    this.child = spawn(command, args, { cwd, env, windowsHide: true, stdio: 'pipe' });
    running.add(this.child);
    this.child.once('close', () => running.delete(this.child));
    createInterface({ input: this.child.stdout }).on('line', (line) => this.receive(line));
    this.child.stderr.on('data', (data) => {
      this.complaint = `${this.complaint}${String(data)}`.slice(-1000);
    });
    // Writing to a program that just stopped is reported by its exit.
    this.child.stdin.on('error', () => undefined);
    this.child.on('error', (error) => this.exited(error.message));
    this.child.on('close', (code) =>
      this.exited(code === 0 ? null : this.complaint.trim() || `Exit code ${code}`),
    );
  }

  call(method: string, params: unknown): Promise<unknown> {
    if (this.closed) return Promise.reject(new Error('The program is closed.'));
    const id = ++this.lastId;
    return new Promise((resolve, reject) => {
      this.calls.set(id, { resolve, reject });
      this.write({ id, method, params });
    });
  }

  notify(method: string, params?: unknown): void {
    this.write({ method, params });
  }

  close(): void {
    this.exited(null);
    this.child.stdin.end();
    setTimeout(() => this.child.kill(), TIME_TO_LEAVE_MS).unref();
  }

  private exited(problem: string | null): void {
    if (this.closed) return;
    this.closed = true;
    for (const { reject } of this.calls.values()) {
      reject(new Error(problem ?? 'The program is closed.'));
    }
    this.calls.clear();
    this.handlers.onExit(problem);
  }

  private receive(line: string): void {
    if (this.closed) return;
    let message: z.infer<typeof rpcMessage>;
    try {
      message = rpcMessage.parse(JSON.parse(line));
    } catch {
      return; // Not a message: some programs also print plain text.
    }
    const { id, method, params, result, error } = message;
    if (method !== undefined) {
      if (id == null) this.handlers.onNotification(method, params);
      else void this.answer(id, method, params);
      return;
    }
    const call = id == null ? undefined : this.calls.get(id);
    if (id == null || !call) return;
    this.calls.delete(id);
    if (error) call.reject(new RpcError(error.code, error.message));
    else call.resolve(result);
  }

  private async answer(id: RpcId, method: string, params: unknown): Promise<void> {
    try {
      this.write({ id, result: await this.handlers.onRequest(method, params, id) });
    } catch (error) {
      const code = error instanceof RpcError ? error.code : -32603;
      const message = error instanceof Error ? error.message : String(error);
      this.write({ id, error: { code, message } });
    }
  }

  private write(message: object): void {
    if (this.child.stdin.writable) {
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
    }
  }
}

/** One request at a time: the next one leaves when the answer is over. */
export class TurnQueue<Turn> {
  private readonly turns: Turn[] = [];
  private readonly run: (turn: Turn, isWanted: () => boolean) => Promise<void>;
  private isRunning = false;
  private stops = 0;

  /** `isWanted` tells whether the person still wants it: getting ready may take a while. */
  constructor(run: (turn: Turn, isWanted: () => boolean) => Promise<void>) {
    this.run = run;
  }

  /** The person pressed stop: what waits never leaves. */
  clear(): void {
    this.turns.length = 0;
    this.stops += 1;
  }

  get hasWaiting(): boolean {
    return this.turns.length > 0;
  }

  push(turn: Turn): void {
    this.turns.push(turn);
    if (!this.isRunning) void this.next();
  }

  private async next(): Promise<void> {
    this.isRunning = true;
    for (let turn = this.turns.shift(); turn !== undefined; turn = this.turns.shift()) {
      const { stops } = this;
      await this.run(turn, () => this.stops === stops);
    }
    this.isRunning = false;
  }
}
