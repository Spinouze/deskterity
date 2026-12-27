import type { Approvals, ClientMessage, ProviderInfo, ServerMessage } from '../shared/protocol.ts';

/**
 * What a phone may ask: to work with the agents. The settings, the tools, the keys, the folders
 * and what is installed only change on the computer. What is not here is refused.
 */
const FOR_PHONES: ReadonlySet<ClientMessage['type']> = new Set([
  'open',
  'read-less',
  'search',
  'files',
  'create',
  'advise',
  'send',
  'answer',
  'decide',
  'stop',
  'go-on',
  'adjust',
  'staff',
  'compact',
  'duplicate',
  'rename',
  'place',
  'move',
  'changes',
  'undo',
  'redo',
  'schedule',
  'reschedule',
  'unschedule',
  'run-scheduled',
  'spending',
  // To look at the work, to keep it and to send it. The rest changes the files.
  'git-look',
  'git-file',
  'git-version',
  'git-save',
  'git-send',
  'git-suggest',
  // The work of the agents joins the project where they would have done it. Nothing is lost.
  'copy-look',
  'copy-join',
]);

/** How the agents would ask for permission after this message. */
function approvalsIn(message: ClientMessage): Approvals | undefined {
  if (message.type === 'schedule') return message.request.approvals;
  return 'approvals' in message ? message.approvals : undefined;
}

/**
 * Letting the agents do everything without asking is decided in front of the computer.
 * `isOpen` says that it already is so, there or in the settings.
 */
export function mayAsk(message: ClientMessage, isOpen: (message: ClientMessage) => boolean) {
  if (!FOR_PHONES.has(message.type)) return false;
  return approvalsIn(message) !== 'all' || isOpen(message);
}

/** What a phone receives: nothing about the computer itself. Null when it is not its business. */
export function forPhone(message: ServerMessage): ServerMessage | null {
  switch (message.type) {
    // A console can do everything on the computer.
    case 'terminals':
    case 'terminal-opened':
    case 'terminal-output':
    // With them, a phone could let another one in.
    case 'phones':
    case 'startup':
    case 'films':
    case 'folder':
    case 'old':
      return null;
    case 'provider':
      return { ...message, provider: withoutEmails(message.provider) };
    case 'tools':
      return { ...message, tools: message.tools.map(withoutAddress) };
    case 'settings':
      return { ...message, settings: withoutTools(message.settings) };
    case 'hello':
      return {
        ...message,
        isPhone: true,
        providers: message.providers.map(withoutEmails),
        tools: message.tools.map(withoutAddress),
        settings: withoutTools(message.settings),
        projectsHome: '',
        films: null,
        startup: null,
        phones: null,
        terminals: null,
        damaged: [],
      };
    default:
      return message;
  }
}

type Hello = Extract<ServerMessage, { type: 'hello' }>;

const withoutEmails = (info: ProviderInfo): ProviderInfo =>
  info.accounts
    ? { ...info, accounts: info.accounts.map(({ email: _, ...account }) => account) }
    : info;

/** An address or a command may hold a secret. */
const withoutAddress = (tool: Hello['tools'][number]): Hello['tools'][number] => ({
  ...tool,
  target: '',
  problem: null,
  loginUrl: null,
});

const withoutTools = ({ config }: Hello['settings']): Hello['settings'] => ({
  file: '',
  yaml: '',
  problem: null,
  config: config && { ...config, tools: {}, comfyui: undefined },
});
