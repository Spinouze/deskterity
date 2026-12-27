import { listen, type Problem, type Recognizer } from './dictation.ts';
import type { Language } from './i18n.ts';

/** A silence of this length ends the sentence. */
export const PAUSE_MS = 2000;
/** Without a word, the microphone does not stay open. */
export const IDLE_MS = 180_000;
/** The end of the voice must not be heard by the microphone. */
const ECHO_MS = 350;
const QUICK_MS = 1000;
const MAX_QUICK_ENDS = 5;

export interface TalkState {
  step: 'listening' | 'speaking';
  heard: string;
}

interface TalkOptions {
  recognizer: Recognizer;
  language: Language;
  isHere: boolean;
  /** Ends once the text was read, or cut. */
  say: (text: string) => Promise<void>;
  hush: () => void;
  onSaid: (text: string) => void;
  onChange: (state: TalkState) => void;
  onClose: (reason: Problem | 'talkIdle' | null) => void;
  /** While an agent works, the person may be waiting in silence. */
  isBusy: () => boolean;
}

/** Each one speaks in turn: the person, then the agents, one at a time. */
export class Talk {
  private readonly options: TalkOptions;
  private readonly queue: string[] = [];
  private session: ReturnType<typeof listen> | null = null;
  private heard = '';
  private isSpeaking = false;
  private isClosed = false;
  private quickEnds = 0;
  private pause: ReturnType<typeof setTimeout> | undefined;
  private idle: ReturnType<typeof setTimeout> | undefined;
  private next: ReturnType<typeof setTimeout> | undefined;

  constructor(options: TalkOptions) {
    this.options = options;
  }

  open(): void {
    this.stayOpen();
    this.go();
  }

  close(reason: Problem | 'talkIdle' | null = null): void {
    if (this.isClosed) return;
    this.isClosed = true;
    for (const timer of [this.pause, this.idle, this.next]) clearTimeout(timer);
    this.session?.abort();
    if (this.isSpeaking) this.options.hush();
    this.options.onClose(reason);
  }

  /** Waits until the person has finished their sentence. */
  announce(text: string): void {
    if (this.isClosed) return;
    this.queue.push(text);
    this.stayOpen();
    this.go();
  }

  /** Without waiting for the silence. */
  sendNow(): void {
    clearTimeout(this.pause);
    const text = this.heard.trim();
    this.forget();
    if (text !== '' && !this.isClosed) {
      this.stayOpen();
      this.options.onSaid(text);
    }
    this.goSoon();
  }

  /** The words were wrong: the person says them again. */
  discard(): void {
    clearTimeout(this.pause);
    this.forget();
    this.show();
    this.goSoon();
  }

  /** Cuts what is read, and goes on. */
  skip(): void {
    if (this.isSpeaking) this.options.hush();
  }

  private forget(): void {
    this.heard = '';
    const { session } = this;
    this.session = null;
    session?.abort();
  }

  private stayOpen(): void {
    clearTimeout(this.idle);
    this.idle = setTimeout(() => {
      if (this.options.isBusy() || this.isSpeaking) this.stayOpen();
      else this.close('talkIdle');
    }, IDLE_MS);
  }

  private show(): void {
    this.options.onChange({ step: this.isSpeaking ? 'speaking' : 'listening', heard: this.heard });
  }

  /** Lets the browser close the microphone, or the end of the voice fade. */
  private goSoon(): void {
    clearTimeout(this.next);
    if (!this.isClosed) this.next = setTimeout(() => this.go(), ECHO_MS);
  }

  private go(): void {
    if (this.isClosed || this.isSpeaking || this.heard !== '') return;
    clearTimeout(this.next);
    const text = this.queue.shift();
    if (text !== undefined) void this.read(text);
    else if (this.session === null) this.hear();
  }

  private async read(text: string): Promise<void> {
    this.forget();
    this.isSpeaking = true;
    this.show();
    try {
      await this.options.say(text);
    } finally {
      this.isSpeaking = false;
      this.goSoon();
    }
  }

  private hear(): void {
    const { recognizer, language, isHere } = this.options;
    const startedAt = Date.now();
    let mine: ReturnType<typeof listen> | null = null;
    let hasEnded = false;
    mine = listen(
      recognizer,
      { language, isHere, before: '' },
      {
        onText: (text) => {
          if (this.session !== mine || this.isClosed) return;
          this.heard = text;
          this.quickEnds = 0;
          clearTimeout(this.pause);
          if (text !== '') this.pause = setTimeout(() => this.sendNow(), PAUSE_MS);
          this.stayOpen();
          this.show();
        },
        onEnd: (problem) => {
          hasEnded = true;
          // Stopped by this class, which knows what comes next.
          if (this.isClosed || (mine !== null && this.session !== mine)) return;
          this.session = null;
          if (problem !== null) return this.close(problem);
          // Browsers stop listening by themselves after a while.
          if (this.heard !== '') return this.sendNow();
          this.quickEnds = Date.now() - startedAt < QUICK_MS ? this.quickEnds + 1 : 0;
          if (this.quickEnds > MAX_QUICK_ENDS) return this.close('voiceFailed');
          this.goSoon();
        },
      },
    );
    if (hasEnded) return;
    this.session = mine;
    this.show();
  }
}
