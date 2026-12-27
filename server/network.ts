import { lookup } from 'node:dns/promises';
import type { ProviderId } from '../shared/protocol.ts';

/** Where each AI works. The one of this computer needs nothing. */
const HOSTS: Record<ProviderId, string | null> = {
  claude: 'api.anthropic.com',
  codex: 'chatgpt.com',
  gemini: 'www.googleapis.com',
  online: 'ollama.com',
  local: null,
};

/** After a night, the computer is there before its network. Only the name is looked for. */
export async function isReachable(id: ProviderId): Promise<boolean> {
  const host = HOSTS[id];
  return host === null || lookup(host).then(Boolean, () => false);
}
