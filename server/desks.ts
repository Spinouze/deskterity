import { driverOf, fromRef, isAi, makersFor, toRef } from '../shared/config.ts';
import type { ProviderId, Task } from '../shared/protocol.ts';
import { GOOGLE_API, type MediaTask } from '../shared/services.ts';
import type { Description } from './describe.ts';
import type { Decision } from './driver.ts';
import type { Launcher } from './launcher.ts';
import type { Makers, Studio } from './makers.ts';
import type { Session } from './session.ts';
import type { AppDesk, MakerDesk } from './setup.ts';
import { idOf, type Team } from './team.ts';
import type { ToolHub } from './tools.ts';
import type { Vault } from './vault.ts';
import type { Workforce } from './workforce.ts';

interface Making {
  makers: Makers;
  tools: ToolHub;
  vault: Vault;
  workforce: Workforce;
  /** Who usually makes each media, when the conversation does not say it. */
  usual: (task: MediaTask) => string | undefined;
}

/** Lets an agent have pictures, videos and sounds made, whatever its brand. */
export function makerDesk(
  { makers, tools, vault, workforce, usual }: Making,
  session: Session,
  team: Team,
  { provider }: { provider: ProviderId },
): MakerDesk {
  const { conversation } = session.log;
  const infos = workforce.meansFor(conversation.accounts).providers;
  const studio: Studio = {
    session,
    team,
    chosen: (task) => conversation.makers?.[task] ?? usual(task),
    makers: (task) =>
      makersFor(task, { providers: infos, tools: tools.infos, direct: workforce.direct }),
    driver: () => {
      const { provider: lead, model } = conversation;
      return driverOf(toRef({ provider: lead, model }), infos);
    },
    isReady: (tool) => tools.infos.some((one) => one.name === tool && one.status === 'ready'),
    googleKey: () => vault.key(GOOGLE_API),
  };
  const ranked = (task: MediaTask): string[] => {
    const able = studio.makers(task);
    const wanted = team.seatOf(task) ?? studio.chosen(task);
    return wanted === undefined ? able : [...new Set([wanted, ...able])];
  };
  return {
    isSelf: (task) => {
      const [first] = ranked(task);
      return first !== undefined && isAi(first) && fromRef(first).provider === provider;
    },
    makers: ranked,
    make: (order, signal) => makers.make(studio, order, signal),
    wait: (job, signal) => makers.wait(conversation.id, job, signal),
  };
}

/** Lets an agent start the app of the project, to show it to the person. */
export function appDesk(launcher: Launcher, session: Session, task: Task | undefined): AppDesk {
  const { log, team } = session;
  const { conversation } = log;
  const agentId = task === undefined ? log.lead.id : idOf(task, log.lead.id);
  return {
    start: (launch, signal) => {
      // The question of a teammate is shown at its own desk.
      const host = task === undefined ? session : team?.sessionOf(task);
      const askPermission = async (
        description: Description,
        canRemember: boolean,
        until: AbortSignal,
      ): Promise<Decision> =>
        host?.askPermission(log.lead.id, description, canRemember, until) ?? 'cancelled';
      return launcher.launch({ conversation, agentId, askPermission }, launch, signal);
    },
    read: (signal) => launcher.read(conversation, signal),
    stop: async (signal) => {
      await launcher.stop(conversation);
      return launcher.read(conversation, signal);
    },
  };
}
