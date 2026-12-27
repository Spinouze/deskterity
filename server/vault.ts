import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import { rename, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import type { Tool } from '../shared/config.ts';
import { readSaved } from './saved.ts';

export interface Login {
  client?: OAuthClientInformationMixed | undefined;
  tokens?: OAuthTokens | undefined;
}

const saved = z.object({
  secrets: z.record(z.string(), z.string()).default({}),
  logins: z.record(z.string(), z.looseObject({})).default({}),
});

const REFERENCE = /\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g;
const toSecretName = (text: string): string => text.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

/**
 * Keys and logins of the tools, apart from the configuration so that the YAML
 * file can be shared. The configuration only holds their names: ${LIKE_THIS}.
 */
export class Vault {
  private readonly file: string;
  private secrets: Record<string, string> = {};
  private logins: Record<string, Login> = {};
  private writes: Promise<void> = Promise.resolve();

  constructor(file: string) {
    this.file = file;
  }

  async load(): Promise<void> {
    const data = await readSaved(this.file, saved);
    if (!data) return;
    this.secrets = data.secrets;
    this.logins = data.logins;
  }

  /** The person removed a tool: its keys go too, unless another one uses them. */
  forget(tool: Tool, others: Tool[]): void {
    const namesIn = ({ env = {}, headers = {} }: Tool): string[] =>
      [...Object.values(env), ...Object.values(headers)].flatMap((value) =>
        [...value.matchAll(REFERENCE)].map(([, name = '']) => name),
      );
    const kept = new Set(others.flatMap(namesIn));
    for (const name of namesIn(tool)) if (!kept.has(name)) delete this.secrets[name];
    if (tool.url !== undefined && !others.some(({ url }) => url === tool.url))
      delete this.logins[tool.url];
    this.save();
  }

  /** Replaces the keys of a tool by their names, and keeps them here. */
  hide(name: string, tool: Tool): Tool {
    const keep = (wanted: string, value: string): string => {
      if (value === '' || value.search(REFERENCE) !== -1) return value;
      const [, prefix = '', secret = value] = /^(Bearer |Basic |Token )(.+)$/i.exec(value) ?? [];
      const isTaken = this.secrets[wanted] !== undefined && this.secrets[wanted] !== secret;
      const key = isTaken ? toSecretName(`${name}_${wanted}`) : wanted;
      this.secrets[key] = secret;
      return `${prefix}\${${key}}`;
    };
    const hideAll = (
      values: Record<string, string> | undefined,
      toName: (key: string) => string,
    ): Record<string, string> | undefined =>
      values &&
      Object.fromEntries(
        Object.entries(values).map(([key, value]) => [key, keep(toSecretName(toName(key)), value)]),
      );
    const env = hideAll(tool.env, (key) => key);
    const headers = hideAll(tool.headers, (key) => `${name}_${key}`);
    this.save();
    return { ...tool, ...(env ? { env } : {}), ...(headers ? { headers } : {}) };
  }

  /** A key of Deskterity itself. No tool can name it: a reference has no ":". */
  key(service: string): string | null {
    return this.secrets[`deskterity:${service}`] ?? null;
  }

  setKey(service: string, key: string | null): void {
    if (key === null) delete this.secrets[`deskterity:${service}`];
    else this.secrets[`deskterity:${service}`] = key;
    this.save();
  }

  /** Puts the keys back, just before a tool is used. */
  reveal(values: Record<string, string> = {}): Record<string, string> {
    return Object.fromEntries(
      Object.entries(values).map(([key, value]) => [
        key,
        value.replace(REFERENCE, (_, name: string) => {
          const secret = this.secrets[name] ?? process.env[name];
          if (secret === undefined) throw new Error(`\${${name}} ?`);
          return secret;
        }),
      ]),
    );
  }

  /** Removes the keys from a text that an AI will read. */
  redact(text: string): string {
    const secrets = Object.values(this.secrets).filter(({ length }) => length >= 6);
    return secrets.reduce((clean, secret) => clean.replaceAll(secret, '***'), text);
  }

  /** Logins belong to an address: another one never receives them. */
  login(url: string): Login {
    return this.logins[url] ?? {};
  }

  changeLogin(url: string, changes: Login): void {
    this.logins[url] = { ...this.logins[url], ...changes };
    this.save();
  }

  forgetLogin(url: string): void {
    delete this.logins[url];
    this.save();
  }

  /** Resolves once everything is on the disk. */
  saved(): Promise<void> {
    return this.writes;
  }

  private save(): void {
    const content = JSON.stringify({ secrets: this.secrets, logins: this.logins });
    this.writes = this.writes
      .then(async () => {
        await writeFile(`${this.file}.tmp`, content, { encoding: 'utf8', mode: 0o600 });
        await rename(`${this.file}.tmp`, this.file);
      })
      .catch((error: unknown) => console.error('Deskterity:', error));
  }
}
