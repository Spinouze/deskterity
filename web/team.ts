import { fromRef, isAi, toolOf } from '../shared/config.ts';
import {
  DEFAULT_MODEL,
  JOB_ROLE,
  type Agent,
  type Conversation,
  type ProviderId,
  type ProviderInfo,
  type Role,
  type Task,
} from '../shared/protocol.ts';
import { faceOf } from '../shared/services.ts';
import { PROVIDER } from './i18n.ts';
import { brandOf, modelColor, modelLabel, seedOf } from './model.ts';

export type Seat = 'lead' | Task;

export const roleOfSeat = (seat: Seat): Role => (seat === 'lead' ? 'plan' : JOB_ROLE[seat]);

const BRAND_SEED: Record<ProviderId, number> = {
  claude: 3,
  codex: 7,
  gemini: 12,
  local: 16,
  online: 20,
};

/** There are six haircuts: those who often work together come first, and never look the same. */
const FACES: Seat[] = [
  'lead',
  'code',
  'image',
  'review',
  'write',
  'video',
  'plan',
  'design',
  'search',
  'test',
  'sound',
  '3d',
  'quick',
];

/** The same character from the choice of the team to the end of the work. */
export const seedOfSeat = (provider: ProviderId, seat: Seat): number =>
  BRAND_SEED[provider] + 5 * FACES.indexOf(seat);

export function seedOfAgent(conversation: Conversation, agent: Agent): number {
  const brand = brandOf(conversation, agent);
  if (agent.parentId === null) return seedOfSeat(brand, 'lead');
  if (agent.job) return seedOfSeat(brand, agent.job);
  return seedOf(conversation.id + agent.id);
}

/** What people call the AI that builds the team. On a computer, only the model has a name. */
export function chiefNameOf(ref: string, providers: ProviderInfo[]): string {
  const { provider } = fromRef(ref);
  const isBrand = provider !== 'local' && provider !== 'online';
  return isBrand ? PROVIDER[provider].name : faceOfRef(ref, providers).name;
}

/** How a seat is shown: the AI, or the tool that does the work. */
export function faceOfRef(ref: string, providers: ProviderInfo[]): { name: string; color: string } {
  if (!isAi(ref)) return faceOf(toolOf(ref) ?? ref);
  const { provider, model } = fromRef(ref);
  const isUsual = model === DEFAULT_MODEL && provider !== 'local' && provider !== 'online';
  return {
    name: isUsual ? PROVIDER[provider].name : modelLabel(providers, { provider, model }, ''),
    color: modelColor(provider, model),
  };
}
