import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import type { Activity, Approvals, Conversation, RunningApp } from '../shared/protocol.ts';
import { isFolder } from './computer.ts';
import type { Description } from './describe.ts';
import type { Decision } from './driver.ts';
import type { Made } from './makers.ts';
import type { Previews } from './preview.ts';
import type { Apps, Target } from './running.ts';
import { isUsualStart } from './usual.ts';

/** The AIs do not all wait long for a tool: they ask again instead. */
const WAIT_MS = 100_000;
/** What an AI needs to understand a problem. */
const MAX_REPORT = 6000;
/** What a person needs to have it repaired. */
const MAX_SHOWN = 2000;

/** What an AI wants to start. */
export interface Launch {
  command: string;
  /** From the project folder. */
  folder: string;
  port?: number | undefined;
}

/** The desk that starts it, and how it asks the person. */
export interface LaunchDesk {
  conversation: Conversation;
  agentId: string;
  askPermission: (
    description: Description,
    canRemember: boolean,
    signal: AbortSignal,
  ) => Promise<Decision>;
}

/** Working freely includes showing what was made: starting the project as usual is not asked. */
const isFree = (approvals: Approvals, command: string): boolean =>
  approvals === 'all' || (approvals === 'auto' && isUsualStart(command));

const failed = (text: string): Made => ({ status: 'failed', text });

/** The folder, when it is one of the project. */
async function folderOf(project: string, inside: string): Promise<string | null> {
  const folder = path.resolve(project, inside);
  if (!(await isFolder(folder))) return null;
  const from = path.relative(await realpath(project), await realpath(folder));
  return from.startsWith('..') || path.isAbsolute(from) ? null : folder;
}

export interface LauncherOptions {
  apps: Apps;
  previews: Previews;
  find: (conversationId: string) => Conversation | undefined;
  onChange: (conversation: Conversation) => void;
  waitMs?: number;
}

/** Shows the apps of the conversations while they run, once the person agrees. */
export class Launcher {
  private readonly options: LauncherOptions;
  /** The commands that the person always accepts, by conversation. */
  private readonly accepted = new Map<string, Set<string>>();
  private readonly starts = new Map<string, Promise<void>>();
  /** Why an app does not run, for the AIs: the person sees its own words. */
  private readonly problems = new Map<string, string>();

  constructor(options: LauncherOptions) {
    this.options = options;
    options.apps.onStopped = (id) => this.settle(id, 'stopped');
    options.apps.onEnded = (id, output) => {
      this.problems.set(id, 'It ran, then ended by itself.');
      this.settle(id, 'failed', output);
    };
  }

  /** A program does not outlive Deskterity: the person can start it again. */
  restore({ id, app }: Conversation): void {
    if (!app) return;
    if (app.status === 'starting' || app.status === 'running') app.status = 'stopped';
    app.host = this.options.previews.openApp(id);
  }

  async launch(desk: LaunchDesk, launch: Launch, signal: AbortSignal): Promise<Made> {
    const { conversation } = desk;
    const { approvals, folder: project, id } = conversation;
    const command = launch.command.trim();
    if (approvals === 'plan') {
      return failed('The user only wants a plan: nothing is started now.');
    }
    const folder = await folderOf(project, launch.folder);
    if (folder === null) return failed('This folder is not in the project.');
    const place = path.relative(project, folder).split(path.sep).join('/');
    const title = place === '' ? command : `cd ${place} && ${command}`;

    if (!isFree(approvals, command) && !this.accepted.get(id)?.has(title)) {
      const decision = await desk.askPermission(
        { kind: 'run', isApp: true, title, lines: [] },
        true,
        signal,
      );
      if (decision !== 'once' && decision !== 'always') {
        return failed('The user refused this command. Do not start the app in another way.');
      }
      if (decision === 'always') {
        this.accepted.set(id, (this.accepted.get(id) ?? new Set()).add(title));
      }
    }
    // The person may have moved or deleted the conversation while it was asked.
    if (this.options.find(id)?.folder !== project) return failed('This is over.');
    this.begin(conversation, desk.agentId, { command, folder: place, port: launch.port });
    return this.read(conversation, signal);
  }

  /** The person wants it again: they have already seen what is started. */
  again(conversation: Conversation): boolean {
    const { app } = conversation;
    if (!app || app.status === 'starting') return false;
    this.begin(conversation, app.agentId, app);
    return true;
  }

  /** How it goes, for an AI. Waits until it has started, or not. */
  async read(conversation: Conversation, signal: AbortSignal): Promise<Made> {
    const { id } = conversation;
    const late = setTimeout(this.options.waitMs ?? WAIT_MS, null, { signal, ref: false });
    await Promise.race([this.starts.get(id), late]).catch(() => undefined);
    const { app } = conversation;
    if (!app) return failed('No app was started in this conversation.');
    const output = (this.options.apps.outputOf(id) || app.output).slice(-MAX_REPORT);
    const words = output ? `\nIts last words:\n${output}` : '';
    const target = this.targetOf(id);
    switch (app.status) {
      case 'starting':
        return { status: 'working', text: `Still starting. Call read_app to know more.${words}` };
      case 'running':
        return {
          status: 'done',
          text: `The app runs, and the user sees it on your screen in Deskterity. You can reach it at http://localhost:${target?.port}.${words}`,
        };
      case 'stopped':
        return { status: 'done', text: 'The app is stopped.' };
      case 'failed':
        return failed(`The app does not run. ${this.problems.get(id) ?? ''}${words}`);
    }
  }

  async stop({ id }: Conversation): Promise<void> {
    this.settle(id, 'stopped');
    await this.options.apps.stop(id);
  }

  /** The conversation left its project, or is deleted. */
  async forget(conversation: Conversation): Promise<void> {
    await this.stop(conversation);
    this.accepted.delete(conversation.id);
    this.problems.delete(conversation.id);
    this.starts.delete(conversation.id);
  }

  close(): Promise<void> {
    return this.options.apps.close();
  }

  targetOf(id: string): Target | null {
    return this.options.apps.targetOf(id);
  }

  noteLive(id: string): void {
    this.options.apps.noteLive(id);
  }

  /** Files changed: an app that does not follow them by itself is shown again. */
  noteChange(conversation: Conversation, { kind }: Activity): void {
    const { app, id } = conversation;
    if (app?.status !== 'running' || this.options.apps.isLive(id)) return;
    // Most commands only read: the person would lose what they are trying for nothing.
    if (kind !== 'write' && kind !== 'edit') return;
    app.version += 1;
    this.options.onChange(conversation);
  }

  private begin(
    conversation: Conversation,
    agentId: string,
    { command, folder, port }: Pick<RunningApp, 'command' | 'folder' | 'port'>,
  ): void {
    const { apps, onChange, previews } = this.options;
    const { id } = conversation;
    const app: RunningApp = {
      agentId,
      command,
      folder,
      port,
      status: 'starting',
      output: '',
      version: Date.now(),
      host: previews.openApp(id),
    };
    conversation.app = app;
    onChange(conversation);
    const order = { command, folder: path.resolve(conversation.folder, folder), port };
    const start = apps
      .start(id, order)
      .catch((error: unknown) => ({ problem: String(error), output: '' }))
      .then((outcome) => {
        // Stopped, or started again, since then.
        if (conversation.app !== app || app.status !== 'starting') return;
        if ('target' in outcome) {
          app.status = 'running';
          onChange(conversation);
        } else {
          this.problems.set(id, outcome.problem);
          this.settle(id, 'failed', outcome.output || outcome.problem);
        }
      });
    this.starts.set(id, start);
  }

  private settle(id: string, status: 'stopped' | 'failed', output = ''): void {
    const conversation = this.options.find(id);
    const { app } = conversation ?? {};
    if (!conversation || !app || (app.status !== 'starting' && app.status !== 'running')) return;
    app.status = status;
    app.output = output.slice(-MAX_SHOWN);
    this.options.onChange(conversation);
  }
}
