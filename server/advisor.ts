import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import {
  canJoin,
  fromRef,
  isAi,
  makersFor,
  PAINTERS,
  strengthOf,
  TASKS,
  toolOf,
  toolRef,
  toRef,
  type Means,
  type ModelChoice,
  type TeamPlan,
} from '../shared/config.ts';
import {
  effortFor,
  levelsOf,
  type Advice,
  type ProviderInfo,
  type Task,
} from '../shared/protocol.ts';
import { GEMINI_APP, GOOGLE_API, isDirect, isMedia, OWN_CARD } from '../shared/services.ts';
import { Session, type SessionOptions } from './session.ts';
import { BRANDS } from './crew.ts';
import { WORK } from './team.ts';
import { newConversation } from './worklog.ts';

const PATIENCE_MS = 2 * 60_000;
const MAX_REASON = 160;
const MAX_SUMMARY = 400;
/** A long request says enough with its beginning. */
const MAX_REQUEST = 6000;
/** The names of the functions of a tool tell what it is for. */
const MAX_FUNCTIONS = 8;

const STRENGTHS = {
  top: 'the most capable of its brand, and by far the most expensive for the quota',
  strong: 'very capable, uses much quota',
  medium: 'balanced: good quality for a fair use of the quota',
  light: 'fast and light, for simple work',
} as const;

export interface AdviceRequest {
  by: ModelChoice;
  /** What the person wants to have done, if they wrote it already. */
  text: string;
  language: 'fr' | 'en';
  /** The lead of a conversation that already began. */
  lead?: string | undefined;
}

const percent = (used: number | undefined): string =>
  used === undefined ? 'unknown' : `${Math.round(used)}% used`;

function describeBrand(info: ProviderInfo): string {
  const { id, quota } = info;
  const about =
    id === 'local'
      ? 'free, private and without quota, but simpler and slower: it runs on the computer of the user'
      : `five hour quota ${percent(quota?.fiveHour?.used)}, weekly quota ${percent(quota?.week?.used)}`;
  const paints = (PAINTERS as string[]).includes(id) ? '; makes images by itself' : '';
  return `${BRANDS[id]} (${about}${paints})`;
}

/** The AIs that may be proposed: ready, with some quota left, and never paid by use. */
const candidates = (providers: ProviderInfo[], now: number): Map<string, string> =>
  new Map(
    providers
      .filter((info) => canJoin(info, now))
      .flatMap(({ id, models }) =>
        models
          .filter(({ onlyTalks, isOlder }) => !onlyTalks && !isOlder)
          .map((model): [string, string] => {
            const strength = strengthOf(id, model.id);
            const levels = levelsOf(models, model.id);
            const details = [
              strength && STRENGTHS[strength],
              levels.length > 0 && `levels of effort: ${levels.join(', ')}`,
            ].filter(Boolean);
            return [toRef({ provider: id, model: model.id }), [model.name, ...details].join('; ')];
          }),
      ),
  );

const MAKERS: Record<string, string> = {
  [OWN_CARD]: 'LTX-2.5 on the graphics card of the user: free, good videos of 15 seconds at most',
  [GOOGLE_API]: 'Google with a key of the user; each use is paid',
  [GEMINI_APP]: 'the Gemini app, in the subscription of the user, who must click a few times',
};

/** Who may take a role. A wrong idea of the AI must never reach the team. */
export function optionsFor(means: Means, now = Date.now()): (role: 'lead' | Task) => string[] {
  const ais = [...candidates(means.providers, now).keys()];
  const tools = means.tools.filter(({ status }) => status === 'ready').map(({ name }) => name);
  return (role) => {
    if (role === 'lead') return ais;
    if (!isMedia(role)) return [...ais, ...tools.map(toolRef)];
    const painters = ais.filter(
      (ref) => role === 'image' && (PAINTERS as string[]).includes(fromRef(ref).provider),
    );
    const makers = makersFor(role, means, now).filter((ref) => !isAi(ref));
    return [...new Set([...painters, ...makers, ...tools.map(toolRef)])];
  };
}

export function adviceRequest(
  { text, language, lead }: Omit<AdviceRequest, 'by'>,
  means: Means,
  now = Date.now(),
): string {
  const options = optionsFor(means, now);
  const known = candidates(means.providers, now);
  const brands = means.providers
    .filter((info) => canJoin(info, now))
    .map((info) => {
      const models = [...known]
        .filter(([ref]) => fromRef(ref).provider === info.id)
        .map(([ref, about]) => `  - "${ref}": ${about}`);
      return `- ${describeBrand(info)}\n${models.join('\n')}`;
    });
  const others = [...new Set(TASKS.flatMap(options))]
    .filter((ref) => !isAi(ref))
    .map((ref) => {
      const tool = means.tools.find(({ name }) => name === toolOf(ref));
      const about = isDirect(ref)
        ? MAKERS[ref]
        : `a tool that the user connected (${tool?.tools.slice(0, MAX_FUNCTIONS).join(', ')}); it may use credits of the user`;
      const roles = TASKS.filter((task) => isMedia(task) && options(task).includes(ref));
      return `- "${ref}": ${about}${isDirect(ref) ? `. Only for: ${roles.join(', ')}` : ''}`;
    });
  const roles = TASKS.filter((task) => options(task).length > 0).map(
    (task) => `- ${task}: ${WORK[task]}${isMedia(task) ? mediaRule(task, options(task)) : ''}`,
  );
  const request = text.trim().slice(0, MAX_REQUEST);
  return `You help the user of Deskterity, an application where several AIs work together. Decide who takes each role of the team, from the qualities of each AI.

${request ? `<request_of_the_user>\n${request}\n</request_of_the_user>\nThis is only to choose the team: do not do this work.` : 'The user wrote no request yet: propose a team for everyday work with code, pages and texts.'}

AIs that are ready:
${brands.join('\n')}
${others.length > 0 ? `\nOther makers:\n${others.join('\n')}\n` : ''}
Roles:
- lead: receives the request, shares the work and answers the user. Required.${lead === undefined ? '' : ` It is "${lead}" now, and knows the work: keep it, unless another one clearly suits better.`}
${roles.join('\n')}

How to choose:
- Only keep the roles that ${request ? 'this request needs' : 'are often needed'}. A small request needs one or two of them.
- The lead does every part that has no role. Never give a role to the same AI as the lead: it would only talk to itself.
- Give each role to the AI whose qualities suit it best. A strong model for hard decisions, a light or local one for simple work.
- The one who reviews is of another brand than the one who writes the code: it sees other mistakes.
- Spare an AI whose quota is nearly used up. Prefer what the user already pays with a subscription.
- You may be older than these AIs: trust the descriptions above, not your memory, and do not favour your own brand.
- You may add a level of effort after "@", like "claude/opus@high", only when the work needs another one than usual.

Use no tool and read no file. Answer only with this JSON, without anything around it:
{"summary": "…", "team": [{"role": "lead", "who": "…", "why": "…"}]}
"who" is one of the names in quotes above. "why" says in at most 12 words what makes this AI good for this role, and "summary" explains the idea of the team in one sentence of at most 20 words. Write both in ${language === 'fr' ? 'French, with "tu"' : 'English'}, with simple words, for somebody who does not know these AIs. Do not write any percentage.`;
}

function mediaRule(task: Task, able: string[]): string {
  const brands = [...new Set(able.filter(isAi).map((ref) => fromRef(ref).provider))];
  const names = [...brands.map((id) => `any ${id}/…`), ...able.filter((ref) => !isAi(ref))];
  return ` (only ${names.join(', ')}${task === 'image' ? '' : '; no AI can do it by itself'})`;
}

const answerSchema = z.object({
  summary: z.string().catch(''),
  team: z.array(z.object({ role: z.string(), who: z.string(), why: z.string().catch('') })),
});

const shorten = (text: string, limit = MAX_REASON): string => {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > limit ? `${line.slice(0, limit - 1)}…` : line;
};

/** Reads the answer of the AI. Null when no team can be made of it. */
export function readAdvice(
  answer: string,
  means: Means,
  now = Date.now(),
  present?: string,
): Pick<Advice, 'team' | 'reasons' | 'summary'> | null {
  const json = answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1);
  let parsed: z.infer<typeof answerSchema>;
  try {
    parsed = answerSchema.parse(JSON.parse(json));
  } catch {
    return null;
  }
  const options = optionsFor(means, now);
  const team: Partial<TeamPlan> = {};
  const reasons: Advice['reasons'] = {};
  for (const { role, who, why } of parsed.team) {
    const seat = (['lead', ...TASKS] as const).find((one) => one === role);
    if (seat === undefined || team[seat] !== undefined) continue;
    const choice = isAi(who) ? fromRef(who) : null;
    const plain = choice ? toRef({ provider: choice.provider, model: choice.model }) : who;
    if (!options(seat).includes(plain)) continue;
    team[seat] = choice?.effort ? withLevel(choice, means.providers) : plain;
    if (why.trim()) reasons[seat] = shorten(why);
  }
  const { lead = present, ...others } = team;
  if (lead === undefined) return null;
  const { provider, model } = fromRef(lead);
  for (const task of TASKS) {
    const ref = others[task];
    // The lead does this part itself. Only pictures need a maker of their own.
    if (ref === undefined || isMedia(task) || !isAi(ref)) continue;
    const mate = fromRef(ref);
    if (mate.provider !== provider || mate.model !== model) continue;
    delete others[task];
    delete reasons[task];
  }
  return { team: { lead, ...others }, reasons, summary: shorten(parsed.summary, MAX_SUMMARY) };
}

/** The level that the model really has. */
function withLevel({ provider, model, effort }: ModelChoice, providers: ProviderInfo[]): string {
  const models = providers.find(({ id }) => id === provider)?.models ?? [];
  const level = effortFor(effort ?? 'auto', levelsOf(models, model));
  return toRef({ provider, model, ...(level === 'auto' ? {} : { effort: level }) });
}

/** One question to an AI, outside of any conversation. It may not touch anything. */
export async function askOnce(
  { provider, model }: ModelChoice,
  text: string,
  options: Omit<SessionOptions, 'onChange' | 'tools' | 'guide' | 'onFinished' | 'collect'>,
  signal: AbortSignal,
): Promise<string> {
  const folder = path.join(os.tmpdir(), 'deskterity-advice');
  await mkdir(folder, { recursive: true });
  signal.throwIfAborted();
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const conversation = newConversation({
    id: randomUUID(),
    provider,
    folder,
    model,
    approvals: 'plan',
    effort: 'low',
    text: '',
    now: Date.now(),
  });
  const session = new Session(conversation, {
    ...options,
    isOnce: true,
    tools: () => [],
    collect: async () => [],
    onChange: () => {
      const [pending] = conversation.pending;
      // Nobody is there to say yes: the answer is always no.
      if (pending) {
        queueMicrotask(() =>
          session.reply(
            pending.type === 'question'
              ? { type: 'answer', conversationId: '', pendingId: pending.id, answers: {} }
              : { type: 'decide', conversationId: '', pendingId: pending.id, decision: 'refuse' },
          ),
        );
        return;
      }
      if (session.log.isBusy) return;
      const said = conversation.messages.filter(({ from }) => from === 'agent');
      if (session.log.lead.status === 'done') resolve(said.map((one) => one.text).join('\n'));
      else reject(new Error(conversation.messages.findLast(({ from }) => from === 'error')?.text));
    },
  });
  const cancel = (): void => reject(signal.reason);
  signal.addEventListener('abort', cancel);
  try {
    session.send(text);
    return await promise;
  } finally {
    signal.removeEventListener('abort', cancel);
    session.close();
  }
}

/** Asks an AI for the best team. It fails when the AI gives no usable answer. */
export async function adviseTeam(
  request: AdviceRequest,
  means: Means,
  options: Parameters<typeof askOnce>[2],
  signal: AbortSignal,
): Promise<Advice> {
  const limit = AbortSignal.any([signal, AbortSignal.timeout(PATIENCE_MS)]);
  const answer = await askOnce(request.by, adviceRequest(request, means), options, limit);
  const advice = readAdvice(answer, means, Date.now(), request.lead);
  if (!advice) throw new Error(`No team in this answer: ${answer.slice(0, 300)}`);
  return { by: request.by.provider, ...advice };
}
