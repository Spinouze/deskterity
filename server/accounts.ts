import { randomUUID } from 'node:crypto';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { MAIN_ACCOUNT, MAX_ACCOUNTS, SEVERAL, type Several } from '../shared/protocol.ts';
import { readSaved, replaceFile } from './saved.ts';

/** Where the program of each AI looks for its account, its settings and its conversations. */
const HOME: Record<Several, string> = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' };

/**
 * They come before the account that is signed in: another one than the chosen one would answer.
 * An address of the person belongs to their main one: the sign-in of the others must not go there.
 */
const KEYS: Record<Several, readonly string[]> = {
  claude: [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_BASE_URL',
    'ANTHROPIC_PROFILE',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_FOUNDRY',
    'CLAUDE_CODE_USE_VERTEX',
  ],
  codex: ['OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'CODEX_ACCESS_TOKEN'],
};

/** How each program signs in and out by itself. Deskterity never sees a password. */
export const SIGN_IN: Record<Several, string[]> = {
  claude: ['auth', 'login'],
  codex: ['login'],
};
/** Only where the sign-in is not in the folder of the account: on a Mac, Claude Code hides it. */
export const signOut = (provider: Several, platform = process.platform): string[] | null =>
  provider === 'claude' && platform === 'darwin' ? ['auth', 'logout'] : null;

const CODEX_SETTINGS = `# Written by Deskterity, for one more account.
# The sign-in stays in this folder: elsewhere, it would take the place of the main one.
cli_auth_credentials_store = "file"
check_for_update_on_startup = false

# Without it, Codex has no closed space on Windows and asks for every command.
[windows]
sandbox = "unelevated"
`;

const kept = z.object({
  id: z.union([z.literal(MAIN_ACCOUNT), z.uuid()]),
  provider: z.enum(SEVERAL),
  name: z.string(),
  /** What the person pays each month, in US dollars. */
  price: z.number().min(0).optional(),
});
export type Kept = z.infer<typeof kept>;
const saved = z.object({
  /** The account of new conversations, when it is not the main one. */
  usual: z.partialRecord(z.enum(SEVERAL), z.string()).default({}),
  list: z.array(kept).default([]),
});

/**
 * The accounts that the person added to an AI. The main one is where the program always put it,
 * and nothing changes there. Each other one has a folder of its own, that the program fills.
 */
export class Accounts {
  private readonly home: string;
  private data: z.infer<typeof saved> = { usual: {}, list: [] };
  private writes: Promise<void> = Promise.resolve();

  /** `home` is the folder of Deskterity. */
  constructor(home: string) {
    this.home = path.resolve(home);
  }

  async load(): Promise<void> {
    this.data = (await readSaved(this.file, saved)) ?? this.data;
  }

  /** The main one first. Without a name, the page gives it one. */
  of(provider: Several): Kept[] {
    const own = this.data.list.filter((one) => one.provider === provider);
    const main = own.find(({ id }) => id === MAIN_ACCOUNT);
    return [main ?? { id: MAIN_ACCOUNT, provider, name: '' }, ...own.filter((one) => one !== main)];
  }

  find(provider: Several, id: string): Kept | undefined {
    return this.of(provider).find((one) => one.id === id);
  }

  usual(provider: Several): string {
    const id = this.data.usual[provider];
    return id !== undefined && this.find(provider, id) ? id : MAIN_ACCOUNT;
  }

  async add(provider: Several, name: string): Promise<Kept | null> {
    if (this.of(provider).length >= MAX_ACCOUNTS) return null;
    const one: Kept = { id: randomUUID(), provider, name };
    const folder = this.placeOf(one);
    await mkdir(folder, { recursive: true, mode: 0o700 });
    if (provider === 'codex') await writeFile(path.join(folder, 'config.toml'), CODEX_SETTINGS);
    this.data.list.push(one);
    await this.save();
    return one;
  }

  async edit(provider: Several, id: string, changes: Partial<Pick<Kept, 'name' | 'price'>>) {
    const one = this.find(provider, id);
    if (!one) return;
    // The main one is only written down once there is something to say about it.
    if (!this.data.list.includes(one)) this.data.list.push(one);
    Object.assign(one, changes);
    await this.save();
  }

  async use(provider: Several, id: string): Promise<void> {
    if (id === MAIN_ACCOUNT) delete this.data.usual[provider];
    else this.data.usual[provider] = id;
    await this.save();
  }

  /** Its folder goes with it, and so does what signed it in. The main one always stays. */
  async remove(provider: Several, id: string): Promise<void> {
    const one = this.find(provider, id);
    if (!one || id === MAIN_ACCOUNT) return;
    this.data.list = this.data.list.filter((other) => other !== one);
    if (this.data.usual[provider] === id) delete this.data.usual[provider];
    await this.save();
    await rm(this.placeOf(one), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  /** Null for the main one: its place is the business of the program. */
  folderOf(provider: Several, id: string): string | null {
    const one = this.find(provider, id);
    return one === undefined || id === MAIN_ACCOUNT ? null : this.placeOf(one);
  }

  /** The folders of all the added ones. */
  folders(provider: Several): { id: string; folder: string }[] {
    return this.of(provider).flatMap((one) =>
      one.id === MAIN_ACCOUNT ? [] : [{ id: one.id, folder: this.placeOf(one) }],
    );
  }

  /** What the program finds around it, so that it works with this account. */
  around(provider: Several, id: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
    const folder = this.folderOf(provider, id);
    if (folder === null) return env;
    const dropped = [HOME[provider], ...KEYS[provider]];
    return {
      // Windows does not look at the capital letters of these names.
      ...Object.fromEntries(
        Object.entries(env).filter(([name]) => !dropped.includes(name.toUpperCase())),
      ),
      [HOME[provider]]: folder,
    };
  }

  private get file(): string {
    return path.join(this.home, 'ai-accounts.json');
  }

  /** The names are made here, never by the person: they cannot lead elsewhere. */
  private placeOf({ provider, id }: Kept): string {
    return path.join(this.home, 'ai-accounts', `${provider}-${id}`);
  }

  private save(): Promise<void> {
    const text = JSON.stringify(this.data, null, 2);
    this.writes = this.writes
      .catch(() => undefined)
      .then(async () => {
        const draft = `${this.file}.new`;
        await writeFile(draft, text, { mode: 0o600 });
        await replaceFile(draft, this.file);
      });
    return this.writes;
  }
}
