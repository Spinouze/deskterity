import type { Document } from 'yaml';
import { FOLDER, OWN_TOOL, type Config, type Tool } from '../shared/config.ts';
import type { ConfigState, ErrorCode, ToolInfo } from '../shared/protocol.ts';
import { diffTexts, FULL, toLines } from './describe.ts';
import { findFilms, type Films } from './films.ts';
import { isGoogleKey } from './google.ts';
import type { Pages, Send } from './pages.ts';
import { isSameFolder } from './projects.ts';
import type { Asked, SettingsMessage } from './requests.ts';
import type { Session } from './session.ts';
import type { SettingsFile } from './settings.ts';
import type { SetupDesk } from './setup.ts';
import { readTools } from './tool-text.ts';
import type { ToolHub } from './tools.ts';
import type { Vault } from './vault.ts';
import type { Workforce } from './workforce.ts';

interface SettingsDeskOptions {
  settings: SettingsFile;
  tools: ToolHub;
  vault: Vault;
  films?: Films;
  checkKey?: (key: string) => Promise<boolean>;
  workforce: Workforce;
  pages: Pages;
  /** The choices of the person, once there are some. */
  choices: () => Config | null;
  /** Everybody follows them from now on. */
  use: (settings: ConfigState) => void;
}

const nobody: Send = () => undefined;

/** The settings, the keys and the tools: the person changes them, or an AI that they allow. */
export class SettingsDesk {
  private readonly options: SettingsDeskOptions;

  constructor(options: SettingsDeskOptions) {
    this.options = options;
  }

  async receive(message: SettingsMessage, send: Send): Promise<ErrorCode | undefined> {
    const { settings, tools } = this.options;
    switch (message.type) {
      case 'configure':
        this.change(await settings.configure(message.config), send);
        return undefined;
      case 'import':
        this.change(await settings.import(message.yaml), send);
        return undefined;
      case 'set-key':
        return this.setKey(message);
      case 'set-films': {
        const { folder } = message;
        if (!FOLDER.test(folder) || !(await findFilms(folder))) return 'films-not-found';
        this.change(await settings.edit((document) => document.set('comfyui', folder)), send);
        return undefined;
      }
      case 'add-tool':
        return this.addTool(message, send);
      case 'retry-tool':
        tools.retry(message.name);
        return undefined;
      case 'switch-tool':
      case 'remove-tool':
        return this.changeTool(message, send);
    }
  }

  /** The settings follow what was just installed, or taken away. */
  async moveFilms(folder: string, isHere: boolean): Promise<void> {
    const { settings, films, choices } = this.options;
    const comfyui = choices()?.comfyui;
    const mustChange = isHere
      ? comfyui !== undefined && comfyui !== folder
      : comfyui !== undefined && isSameFolder(comfyui, folder);
    if (!mustChange) return films?.look(comfyui);
    const changed = await settings.edit((document) => {
      if (isHere) document.set('comfyui', folder);
      else document.delete('comfyui');
    });
    this.change(changed, nobody);
  }

  private change(settings: ConfigState, send: Send): void {
    // A wrong file only concerns the page that sent it.
    if (settings.config === null) return send({ type: 'settings', settings });
    this.options.use(settings);
    this.options.pages.broadcast({ type: 'settings', settings });
  }

  private async setKey({ service, key }: Asked<'set-key'>): Promise<ErrorCode | undefined> {
    const { vault, checkKey = isGoogleKey, workforce, pages } = this.options;
    if (key !== null) {
      const isKnown = await checkKey(key).catch(() => null);
      if (isKnown === null) return 'service-unreachable';
      if (!isKnown) return 'key-refused';
    }
    vault.setKey(service, key);
    pages.broadcast({ type: 'direct', direct: workforce.direct });
    return undefined;
  }

  private async addTool(
    { text, name }: Asked<'add-tool'>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { settings, tools } = this.options;
    let added: Record<string, Tool>;
    try {
      added = readTools(text, name);
    } catch {
      return 'not-a-tool';
    }
    const taken = [OWN_TOOL, ...tools.infos.map((tool) => tool.name)];
    if (taken.some((one) => Object.hasOwn(added, one))) return 'tool-exists';
    this.change(await settings.edit(this.adding(added)), send);
    return undefined;
  }

  private async changeTool(
    message: Asked<'switch-tool' | 'remove-tool'>,
    send: Send,
  ): Promise<ErrorCode | undefined> {
    const { settings, tools, vault, choices } = this.options;
    const { name } = message;
    if (!tools.infos.some((tool) => tool.name === name)) return 'invalid-request';
    const { [name]: removed, ...others } = choices()?.tools ?? {};
    const changed = await settings.edit((document) => {
      if (message.type === 'remove-tool') document.deleteIn(['tools', name]);
      else document.setIn(['tools', name, 'enabled'], message.isOn);
    });
    this.change(changed, send);
    if (message.type === 'remove-tool' && removed && changed.config)
      vault.forget(removed, Object.values(others));
    return undefined;
  }

  /** The file only receives the names of the keys. */
  private adding(tools: Record<string, Tool>): (document: Document) => void {
    const hidden = Object.entries(tools).map(
      ([name, tool]) => [name, this.options.vault.hide(name, tool)] as const,
    );
    return (document) => {
      for (const [name, tool] of hidden) {
        document.setIn(['tools', name], document.createNode(tool));
      }
    };
  }

  /** Lets the AI of a conversation prepare changes, that the person accepts. */
  deskFor(session: Session): SetupDesk {
    const { settings, tools, vault, workforce } = this.options;
    const { lead } = session.log;
    const clean = ({ loginUrl: _, ...info }: ToolInfo): Omit<ToolInfo, 'loginUrl'> => ({
      ...info,
      target: vault.redact(info.target),
      problem: info.problem === null ? null : vault.redact(info.problem),
    });
    const apply = async (change: (document: Document) => void): Promise<void> => {
      this.change(await settings.edit(change), nobody);
    };
    return {
      describe: async () => {
        const { config } = await settings.read();
        const { tools: _, ...choices } = config ?? { tools: {} };
        return {
          settings: choices,
          tools: tools.infos.map(clean),
          models: workforce.infos
            .filter(({ isFound }) => isFound)
            .flatMap(({ id, models }) => models.map((model) => `${id}/${model.id}`)),
        };
      },
      approve: async (subject, change, signal, about = '') => {
        const { before, after } = await settings.preview(change);
        if (after.config === null) return after.problem ?? 'Deskterity is not set up yet.';
        // What is accepted here acts with the rights of the person: nothing of it is cut.
        const changed = diffTexts(before, after.yaml, FULL);
        if (changed.length === 0) return 'Nothing would change.';
        const lines = [...toLines(about, ' ', FULL), ...changed];
        const description = { kind: 'setup' as const, title: subject, lines };
        const decision = await session.askPermission(lead.id, description, false, signal);
        return decision === 'once' ? null : 'The user refused this change.';
      },
      apply,
      askKeys: async (tool, keys, signal) => {
        const items = keys.map((key) => ({
          question: `${tool}: ${key}`,
          header: '',
          multiSelect: false,
          isSecret: true,
          options: [],
        }));
        const answers = await session.askQuestions(lead.id, items, signal);
        return (
          answers &&
          Object.fromEntries(keys.map((key) => [key, answers[`${tool}: ${key}`]?.trim() ?? '']))
        );
      },
      addTool: (name, tool) => apply(this.adding({ [name]: tool })),
      targetOf: (name) => {
        const info = tools.infos.find((tool) => tool.name === name);
        return info ? clean(info).target : null;
      },
      retry: (name) => tools.retry(name),
      outcome: async (name) => {
        const info = await tools.outcome(name);
        return info && clean(info);
      },
    };
  }
}
