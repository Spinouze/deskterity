/**
 * What the programs write around the words of the person. Only names that are known go away: a page
 * that the person pasted also has blocks.
 */
const NAMES = [
  '(?:system|task|local-command|t3|environment|user|project|answer|ide|subagent|ci-monitor|side-sessions)[-_][a-z_-]+',
  'team|wake|relay|media|apps|permissions|collaboration_mode|turn_aborted|skill',
].join('|');
const BLOCK = new RegExp(`<(${NAMES})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>`, 'g');
const COMMAND = /<command-name>\s*(\/[^<\s]+)\s*<\/command-name>/;
const ARGUMENTS = /<command-args>([\s\S]*?)<\/command-args>/;
/** The Codex app lists the files first, then gives the request. */
const REQUEST = /^# Files mentioned by the user[\s\S]*?^## My request[^\n]*\n/m;
/** The Claude app says so what was pasted: the words stay. */
const PASTED = /<\/?pasted_content\b[^>]*>\n?/g;
const STOPPED = /^\[Request interrupted by user[^\]]*\]$/;

/** The words that the person wrote. Empty when the message came from a program. */
export function ownWords(text: string): string {
  const command = COMMAND.exec(text)?.[1];
  if (command !== undefined && text.trimStart().startsWith('<command-'))
    return [command, ARGUMENTS.exec(text)?.[1]?.trim()].filter(Boolean).join(' ');
  const words = text.replace(REQUEST, '').replace(BLOCK, '').replace(PASTED, '').trim();
  return STOPPED.test(words) ? '' : words;
}
