import type { ChatMessage, Conversation } from '../shared/protocol.ts';
import { TASK, translate, type Language } from './i18n.ts';
import { faceOfAgent } from './model.ts';

/** A name that every system accepts. */
export const fileNameOf = (title: string): string =>
  `${
    title
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
      .replace(/[. ]+$/, '') || 'conversation'
  }.md`;

function authorOf(conversation: Conversation, message: ChatMessage, language: Language): string {
  const { from, teammate, model, provider, by } = message;
  const task = teammate ? TASK[teammate][language] : null;
  if (from === 'user') {
    const you = translate(language, 'you');
    return task ? `${you} (${task})` : you;
  }
  if (from === 'error') return translate(language, 'problem');
  const { name } = faceOfAgent(conversation, {
    model,
    ...(teammate ? { teammate } : {}),
    ...(provider ? { provider } : {}),
    ...(by ? { by } : {}),
  });
  return task ? `${name} (${task})` : name;
}

/** The whole conversation as a text that any program can open. */
export function toMarkdown(conversation: Conversation, language: Language): string {
  const { title, folder, messages } = conversation;
  const parts = [`# ${title}`, folder];
  for (const message of messages) {
    if (message.from === 'note') {
      parts.push(`*${translate(language, 'summarized')}*`);
      continue;
    }
    const text = message.text.trim();
    const names = [...(message.files ?? []).map(({ name }) => name)];
    if (text === '' && names.length === 0 && !message.media) continue;
    const when = new Date(message.at).toLocaleString(language);
    parts.push(`## ${authorOf(conversation, message, language)}, ${when}`);
    if (names.length > 0) parts.push(names.map((name) => `- ${name}`).join('\n'));
    if (message.media) parts.push(message.media.map(({ file }) => `- ${file}`).join('\n'));
    if (text !== '') parts.push(text);
  }
  return `${parts.join('\n\n')}\n`;
}

/** The browser saves it like any other download. */
export function saveText(name: string, text: string): void {
  const address = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = address;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(address), 10_000);
}
