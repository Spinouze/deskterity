import type { ToolInfo } from '../shared/protocol.ts';
import type { Language } from './i18n.ts';

interface KnownTool {
  /** The short name that the AIs see. */
  id: string;
  name: string;
  /** What to paste to connect it. */
  text: string;
  help: Record<Language, string>;
  /** Signing in to the service comes next. */
  hasAccount: boolean;
}

/** Tools that work with every AI without a key to copy. Checked with their makers. */
export const KNOWN_TOOLS: KnownTool[] = [
  {
    id: 'context7',
    name: 'Context7',
    text: 'https://mcp.context7.com/mcp',
    help: {
      fr: 'Le mode d’emploi à jour des outils de programmation.',
      en: 'The latest manuals of programming tools.',
    },
    hasAccount: false,
  },
  {
    id: 'deepwiki',
    name: 'DeepWiki',
    text: 'https://mcp.deepwiki.com/mcp',
    help: {
      fr: 'Pose des questions sur n’importe quel projet public de GitHub.',
      en: 'Ask questions about any public project of GitHub.',
    },
    hasAccount: false,
  },
  {
    id: 'hugging-face',
    name: 'Hugging Face',
    text: 'https://huggingface.co/mcp',
    help: {
      fr: 'Cherche des modèles d’IA, des données et des articles.',
      en: 'Finds AI models, data and papers.',
    },
    hasAccount: false,
  },
  {
    id: 'playwright',
    name: 'Playwright',
    text: 'npx -y @playwright/mcp@latest',
    help: {
      fr: 'Un navigateur que tes IA pilotent pour essayer un site. Se télécharge au premier usage.',
      en: 'A browser that your AIs drive to try a website. Downloaded at its first use.',
    },
    hasAccount: false,
  },
  {
    id: 'notion',
    name: 'Notion',
    text: 'https://mcp.notion.com/mcp',
    help: { fr: 'Lit et écrit tes pages Notion.', en: 'Reads and writes your Notion pages.' },
    hasAccount: true,
  },
  {
    id: 'linear',
    name: 'Linear',
    text: 'https://mcp.linear.app/mcp',
    help: { fr: 'Suit tes tâches dans Linear.', en: 'Follows your tasks in Linear.' },
    hasAccount: true,
  },
];

/** The name that people know. */
export const knownName = (id: string): string =>
  KNOWN_TOOLS.find((one) => one.id === id)?.name ?? id;

/** Those that are not connected yet. */
export const missingTools = (tools: ToolInfo[]): KnownTool[] =>
  KNOWN_TOOLS.filter(
    ({ id, text }) => !tools.some(({ name, target }) => name === id || target === text),
  );
