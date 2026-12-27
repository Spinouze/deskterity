import type {
  AccountMessage,
  ClientMessage,
  GitMessage,
  TerminalMessage,
} from '../shared/protocol.ts';

type Kind = ClientMessage['type'];
export type Asked<Wanted extends Kind> = Extract<ClientMessage, { type: Wanted }>;

const group =
  <const Kinds extends readonly Kind[]>(...kinds: Kinds) =>
  (message: ClientMessage): message is Asked<Kinds[number]> =>
    (kinds as readonly Kind[]).includes(message.type);
type In<Group> = Group extends (message: ClientMessage) => message is infer Message & ClientMessage
  ? Message
  : never;

// What a page can ask, by subject: a file answers to each one.

export const isForTerminals = (message: ClientMessage): message is TerminalMessage =>
  message.type.startsWith('terminal-');
export const isForGit = (message: ClientMessage): message is GitMessage =>
  message.type.startsWith('git-');
export const isAboutAccounts = (message: ClientMessage): message is AccountMessage =>
  message.type.startsWith('account-');

/** What leaves by itself. */
export const isAboutPlans = group('schedule', 'reschedule', 'unschedule', 'run-scheduled');
export type PlanMessage = In<typeof isAboutPlans>;

/** The projects, the folders and the files. */
export const isAboutPlaces = group(
  'browse',
  'create-folder',
  'create-project',
  'add-project',
  'rename-project',
  'remove-project',
  'project-wishes',
  'open-folder',
  'files',
  'copy-look',
);
export type PlaceMessage = In<typeof isAboutPlaces>;

/** What Deskterity installs or changes on this computer. */
export const isAboutComputer = group(
  'startup',
  'phones',
  'phone-place',
  'remove-phone',
  'open-data',
  'voice',
  'pull-model',
  'remove-model',
  'cancel-pull',
  'install-films',
  'films',
);
export type ComputerMessage = In<typeof isAboutComputer>;

/** The settings, the keys and the tools. */
export const isAboutSettings = group(
  'configure',
  'import',
  'set-key',
  'set-films',
  'add-tool',
  'retry-tool',
  'switch-tool',
  'remove-tool',
);
export type SettingsMessage = In<typeof isAboutSettings>;
