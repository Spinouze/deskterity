import type {
  Billing,
  Context,
  Conversation,
  Effort,
  Tokens,
  Pending,
  QuestionItem,
  Quota,
} from '../shared/protocol.ts';
import type { Description } from './describe.ts';
import type { Worklog } from './worklog.ts';

/** A tool lent by Deskterity, as an AI connects to it. */
export interface Endpoint {
  name: string;
  url: string;
  headers: Record<string, string>;
  /** Deskterity shows each change of its own settings: the AI need not ask before. */
  asksItself?: true;
  /** How many things it can do. */
  size: number;
}

export type Decision = 'once' | 'always' | 'refuse' | 'cancelled';

export interface Work extends Tokens {
  /** Null when the program does not tell: then it is the one of the lead. */
  model: string | null;
  /** Only when the program gives its price itself. */
  dollars?: number;
}

/** What an AI may ask the session that hosts it. */
export interface Host {
  readonly log: Worklog;
  readonly tools: Endpoint[];
  /** A level that the model accepts, or "auto" to leave it to the program. */
  readonly effort: Effort;
  /** A single question: it leaves nothing in the history of the program. */
  readonly isOnce?: boolean;
  changed(): void;
  billing(billing: Billing): void;
  /** What was used since the last time. */
  used(work: Work): void;
  /** `isStart` when it was read before a request: the difference is what the work took. */
  quota(quota: Quota, isStart?: boolean): void;
  /** How long the conversation is, for the AI. */
  context(context: Context): void;
  /** One answer is over. */
  turnEnded(): void;
  /** The program of the AI stopped, with the reason when it failed. */
  ended(problem: string | null): void;
  /** Stops the agent until the person decides. */
  askPermission(
    agentId: string,
    description: Description,
    canRemember: boolean,
    signal?: AbortSignal,
  ): Promise<Decision>;
  /** Answers by question, or null when the question was cancelled. */
  askQuestions(
    agentId: string,
    items: QuestionItem[],
    signal?: AbortSignal,
  ): Promise<Record<string, string> | null>;
}

/** An image of the person, for the AIs that can see. */
export interface Picture {
  path: string;
  type: string;
  /** In base 64. */
  data: string;
}

/** An AI at work in one conversation. */
export interface Driver {
  send(text: string, pictures?: Picture[], busy?: boolean): void;
  interrupt(): Promise<void>;
  /** From now on the AI judges by itself what is safe, even in the middle of its work. */
  judge(): Promise<void>;
  /** Replaces the conversation by a summary, for the AI only. False when it could not. */
  compact(): Promise<boolean>;
  /** The conversation has another title: the app of the AI shows it too, when it can. */
  rename?(): Promise<void>;
  close(): void;
}

export type StartDriver = (host: Host) => Driver;

type WithoutId<T> = T extends unknown ? Omit<T, 'id'> : never;
export type NewPending = WithoutId<Pending>;

/** The AI does not find the conversation that it kept: it was cleaned, or made elsewhere. */
const IS_FORGOTTEN =
  /no (?:conversation|rollout|session|thread)|(?:session|thread|conversation|resource)[^.\n]{0,80}not found|not found[^.\n]{0,80}(?:session|thread|conversation)|unknown (?:session|thread)/i;
export const isForgotten = (problem: string): boolean => IS_FORGOTTEN.test(problem);

/** The record belongs to another app: only a copy of it can be used. */
export const isBorrowed = ({ sessionId, origin }: Conversation): boolean =>
  sessionId !== null && sessionId === origin?.sessionId;
