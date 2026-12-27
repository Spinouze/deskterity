import { readFile, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { parse, parseDocument, stringify, type Document } from 'yaml';
import { z } from 'zod';
import { configSchema, toolSchema, type Config, type Tool } from '../shared/config.ts';
import type { ConfigState } from '../shared/protocol.ts';
import { replaceFile, setAside } from './saved.ts';

const HEADER = `# Deskterity
# choice:    auto (an AI for each kind of work) | default (always the same)
# approvals: auto (works freely in the project) | edits | ask | plan | all (the AI can do anything)
# effort:    auto | low | medium | high | xhigh | max | ultra (each model does its closest level)
# summary:   30 to 90, how full a conversation gets (in %) before its summary, or off
# awake:     true keeps the computer awake while agents work
# resume:    true goes on, at the start, with the work that was cut when Deskterity stopped
# history:   true keeps the files as they were before each request, to go back
# wishes:    what every AI must know or do, in your words
# notes:     true lets the AIs read the AGENTS.md or CLAUDE.md of each project
# editor:    folder | vscode | cursor | windsurf | zed, what opens the files
# whenEmpty: ask | wait | relay, when a quota runs out during the work
# copies:    busy | always | never, when a new conversation works in a copy of its project:
#            "busy" is when an agent already works there
# models:    provider/model, with claude, codex, gemini or local, and "default" to
#            leave the choice to the program. Only "default:" is required.
# fallbacks: who takes over when an AI is missing or has no quota left
# tools:     MCP tools lent to every AI, by name, with "command" and "args", or "url"

`;

type Reading = { config: Config } | { problem: string };

/** Unknown keys are refused, so that a typing mistake never goes unnoticed. */
export function readConfig(text: string): Reading {
  try {
    const result = configSchema.safeParse(parse(text));
    return result.success ? { config: result.data } : { problem: z.prettifyError(result.error) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

export const writeConfig = (config: unknown): string => HEADER + stringify(config);

/** The tools that can still be read in a file with a mistake. */
export function toolsIn(yaml: string): Record<string, Tool> {
  try {
    const tools: unknown = parseDocument(yaml).toJS()?.tools;
    if (typeof tools !== 'object' || tools === null) return {};
    return Object.fromEntries(
      Object.entries(tools).flatMap(([name, tool]) => {
        const { data } = toolSchema.safeParse(tool);
        return data ? [[name, data]] : [];
      }),
    );
  } catch {
    return {};
  }
}

const isSameTool = (a: Tool, b: Tool | undefined): boolean =>
  isDeepStrictEqual({ ...a, enabled: true }, { ...b, enabled: true });

/** The configuration lives in one YAML file that can also be edited by hand. */
export class SettingsFile {
  readonly file: string;
  private changes: Promise<unknown> = Promise.resolve();

  constructor(file: string) {
    this.file = file;
  }

  async read(): Promise<ConfigState> {
    let yaml: string;
    try {
      yaml = await readFile(this.file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return { file: this.file, config: null, yaml: '', problem: null };
    }
    return this.state(yaml);
  }

  /**
   * Takes a text, that may come from someone else. A tool can run a program, so
   * the new ones stay off until the person switches them on. In the same way, only
   * the person may choose to never be asked.
   */
  import(yaml: string): Promise<ConfigState> {
    return this.next(async (before) => {
      const reading = readConfig(yaml);
      if ('problem' in reading) return yaml;
      const known = before.config?.tools ?? {};
      const added = Object.entries(reading.config.tools).filter(
        ([name, tool]) => tool.enabled !== false && !isSameTool(tool, known[name]),
      );
      const { approvals } = reading.config;
      const isOpen = approvals === 'all' && before.config?.approvals !== 'all';
      // A program is started from this folder: only the person says where it is.
      const { comfyui } = reading.config;
      const isMoved = comfyui !== undefined && comfyui !== before.config?.comfyui;
      if (added.length === 0 && !isOpen && !isMoved) return yaml;
      const document = parseDocument(yaml);
      if (isOpen) document.set('approvals', 'ask');
      if (isMoved) document.delete('comfyui');
      for (const [name] of added) document.setIn(['tools', name, 'enabled'], false);
      return document.toString();
    });
  }

  /** Takes the settings of the page. Tools have their own page. */
  configure(config: unknown): Promise<ConfigState> {
    return this.next(async (before) => {
      // A mistake in the file must not cost the tools that it holds.
      if (before.config === null && before.yaml !== '') await setAside(this.file);
      const tools = before.config?.tools ?? toolsIn(before.yaml);
      return writeConfig({ ...(config as object), tools });
    });
  }

  /** What a change would give, without making it. */
  async preview(
    change: (document: Document) => void,
  ): Promise<{ before: string; after: ConfigState }> {
    const { yaml } = await this.read();
    const document = parseDocument(yaml);
    change(document);
    return { before: yaml, after: this.state(document.toString()) };
  }

  /** Changes one part of the file and keeps the rest, comments included. */
  edit(change: (document: Document) => void): Promise<ConfigState> {
    return this.next(async ({ yaml }) => {
      const document = parseDocument(yaml);
      change(document);
      return document.toString();
    });
  }

  /** One change at a time, each one from the result of the last. */
  private next(write: (before: ConfigState) => Promise<string>): Promise<ConfigState> {
    const change = this.changes.then(async () => this.save(await write(await this.read())));
    this.changes = change.catch(() => undefined);
    return change;
  }

  /** A wrong text is not saved. */
  private async save(yaml: string): Promise<ConfigState> {
    const state = this.state(yaml);
    if (state.config === null) return state;
    const draft = `${this.file}.tmp`;
    await writeFile(draft, yaml, { encoding: 'utf8', mode: 0o600 });
    await replaceFile(draft, this.file);
    return state;
  }

  private state(yaml: string): ConfigState {
    const reading = readConfig(yaml);
    return 'config' in reading
      ? { file: this.file, yaml, config: reading.config, problem: null }
      : { file: this.file, yaml, config: null, problem: reading.problem };
  }
}
