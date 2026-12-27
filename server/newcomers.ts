import os from 'node:os';
import path from 'node:path';
import type { ErrorCode, Installable, ProviderId, SetUpMessage } from '../shared/protocol.ts';
import type { Send } from './pages.ts';
import type { Terminals } from './terminals.ts';
import type { Workforce } from './workforce.ts';

interface Official {
  windows: string;
  others: string;
}

/** The command that each maker gives to install its program, word for word. */
const OFFICIAL: Record<Installable, Official> = {
  // https://code.claude.com/docs/en/setup
  claude: {
    windows: 'irm https://claude.ai/install.ps1 | iex',
    others: 'curl -fsSL https://claude.ai/install.sh | bash',
  },
  // https://learn.chatgpt.com/docs/codex/cli
  codex: {
    windows: 'irm https://chatgpt.com/codex/install.ps1 | iex',
    others: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
  },
  // https://antigravity.google/docs/getting-started
  gemini: {
    windows: 'irm https://antigravity.google/cli/install.ps1 | iex',
    others: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
  },
};

const isWindows = process.platform === 'win32';

/** What the person reads before they accept. It is all that runs. */
export const commandFor = (id: Installable, windows = isWindows): string =>
  OFFICIAL[id][windows ? 'windows' : 'others'];

/** The console of the system runs it, without the habits of the person. */
export function consoleFor(command: string): { file: string; args: string[] } {
  if (!isWindows) return { file: '/bin/sh', args: ['-c', command] };
  const { SystemRoot = 'C:\\Windows' } = process.env;
  return {
    file: path.join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    // For this console only: OpenAI gives its command with this setting.
    args: ['-NoLogo', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command],
  };
}

function surroundings(): NodeJS.ProcessEnv {
  // Codex would ask whether it must start at once: nobody could use it there.
  const env: NodeJS.ProcessEnv = { ...process.env, CODEX_NON_INTERACTIVE: '1' };
  // Those of a newer PowerShell stop the one of Windows from finding its own commands.
  delete env.PSModulePath;
  return env;
}

interface NewcomersOptions {
  terminals?: Terminals;
  workforce: Workforce;
  /** Looks for these AIs again, and tells every page. */
  discover: (only: readonly ProviderId[]) => Promise<void>;
  commandOf?: (id: Installable) => string;
}

/**
 * Installs an AI for somebody who has none, with the command of its maker and before their eyes.
 * It only starts when the person asks for it: no agent can.
 */
export class Newcomers {
  private readonly options: NewcomersOptions;

  constructor(options: NewcomersOptions) {
    this.options = options;
  }

  async receive({ provider, step }: SetUpMessage, send: Send): Promise<ErrorCode | undefined> {
    const { terminals, workforce, commandOf = commandFor } = this.options;
    if (!terminals || send.isPhone) return 'terminal-refused';
    const found = workforce.provider(provider).find?.() ?? null;
    // What the person already has is never replaced.
    if (step === 'install' && found !== null) return this.look(provider).then(() => undefined);
    if (step === 'sign-in' && found === null) return 'agent-missing';
    // The two others have accounts, that sign in with them.
    if (step === 'sign-in' && provider !== 'gemini') return 'invalid-request';
    const program =
      found === null ? consoleFor(commandOf(provider)) : { file: found, args: ['login'] };
    return terminals.setUp(
      {
        ...program,
        who: { provider, step },
        folder: os.homedir(),
        env: surroundings(),
        onEnd: async (exitCode) => {
          await this.look(provider);
          return step === 'sign-in'
            ? exitCode === 0
            : (workforce.provider(provider).find?.() ?? null) !== null;
        },
      },
      send,
    );
  }

  private async look(provider: Installable): Promise<void> {
    // Codex also makes the AIs of the computer work.
    const concerned = provider === 'codex' ? (['codex', 'local', 'online'] as const) : [provider];
    await this.options
      .discover(concerned)
      .catch((error: unknown) => console.error('Deskterity:', error));
  }
}
