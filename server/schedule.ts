import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { requestSchema, whenSchema, type Scheduled } from '../shared/protocol.ts';
import { nextOf, type When } from '../shared/schedule.ts';
import { readSaved, replaceFile } from './saved.ts';

const saved = z.array(
  z.object({
    id: z.uuid(),
    request: requestSchema,
    when: whenSchema,
    next: z.number().nullable(),
    missed: z.number().optional(),
    last: z
      .object({
        at: z.number(),
        conversationId: z.string().nullable(),
        problem: z.string().optional(),
      })
      .optional(),
  }),
);

/** After a longer time, what was planned may no longer be wanted: the person decides. */
export const TOO_LATE_MS = 24 * 60 * 60_000;

/** It left once and it is over: its answer stays among the conversations. */
const DONE_MS = 7 * 24 * 60 * 60_000;
const isDone = ({ when, next, last }: Scheduled, now: number): boolean =>
  when.kind === 'once' &&
  next === null &&
  last !== undefined &&
  !last.problem &&
  now - last.at > DONE_MS;

/** The requests that leave by themselves. They stay in a file, on this computer. */
export class Schedule {
  private readonly file: string;
  private all: Scheduled[] = [];
  private writes: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.file = file;
  }

  /** The newest first. A pause moves nothing under the pointer. */
  get list(): Scheduled[] {
    return this.all.toReversed();
  }

  get isActive(): boolean {
    return this.all.some(({ next }) => next !== null);
  }

  async load(): Promise<void> {
    this.all = ((await readSaved(this.file, saved)) ?? []) as Scheduled[];
  }

  find(id: string): Scheduled | undefined {
    return this.all.find((one) => one.id === id);
  }

  async add(request: Scheduled['request'], when: When, now: number): Promise<void> {
    this.all.push({ id: randomUUID(), request, when, next: nextOf(when, now) });
    await this.save();
  }

  /** Another moment, or a pause: it counts from now. */
  async change(
    one: Scheduled,
    { isOn, when, text, approvals }: Changes,
    now: number,
  ): Promise<void> {
    if (text !== undefined) one.request.text = text;
    if (approvals !== undefined) one.request.approvals = approvals;
    if (when) one.when = when;
    if (when || isOn !== undefined) {
      one.next = isOn === false ? null : nextOf(one.when, now);
      delete one.missed;
    }
    await this.save();
  }

  async remove(one: Scheduled): Promise<void> {
    this.all = this.all.filter((other) => other !== one);
    await this.save();
  }

  due(now: number): Scheduled[] {
    return this.all.filter(({ next }) => next !== null && next <= now);
  }

  /**
   * Those whose moment came. The next one is chosen at once: none leaves twice.
   * Null when nothing changed.
   */
  async take(now: number): Promise<Scheduled[] | null> {
    this.all = this.all.filter((one) => !isDone(one, now));
    const late = this.due(now);
    if (late.length === 0) return null;
    const ready: Scheduled[] = [];
    for (const one of late) {
      // A single one, even when several were missed while the computer was off.
      if (now - (one.next ?? now) > TOO_LATE_MS) one.missed = one.next ?? now;
      else ready.push(one);
      one.next = nextOf(one.when, now);
    }
    await this.save();
    return ready;
  }

  async note(one: Scheduled, last: NonNullable<Scheduled['last']>): Promise<void> {
    one.last = last;
    delete one.missed;
    await this.save();
  }

  private save(): Promise<void> {
    const content = JSON.stringify(this.all, null, 2);
    this.writes = this.writes
      .then(async () => {
        await writeFile(`${this.file}.tmp`, content, 'utf8');
        await replaceFile(`${this.file}.tmp`, this.file);
      })
      .catch((error: unknown) => console.error('Deskterity:', error));
    return this.writes;
  }
}

export interface Changes {
  isOn?: boolean | undefined;
  when?: When | undefined;
  text?: string | undefined;
  approvals?: Scheduled['request']['approvals'] | undefined;
}
