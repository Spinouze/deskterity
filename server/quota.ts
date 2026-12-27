import type { Query } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { Quota, QuotaWindow } from '../shared/protocol.ts';

const FIVE_HOURS_IN_MINUTES = 300;
const WEEK_IN_MINUTES = 10_080;

/** The words of the AIs that do not say it otherwise. */
const NO_QUOTA =
  /(?<!disk )\bquota\b|usage limit|hit your (?:[\w-]+ )?limit|RESOURCE_EXHAUSTED|insufficient (?:credit|balance|funds)|credit balance is too low|out of credits/i;
export const isOutOfQuota = (problem: string): boolean => NO_QUOTA.test(problem);

const toWindow = (used: number, resetsAt: number | null): QuotaWindow => ({
  used: Math.min(100, Math.max(0, used)),
  resetsAt: resetsAt === null || Number.isNaN(resetsAt) ? null : resetsAt,
});

const claudeWindow = z
  .object({
    utilization: z.number().nullable(),
    utilization_precise: z.number().nullish(),
    resets_at: z.string().nullable(),
  })
  .nullish()
  .transform((value) => {
    const used = value?.utilization_precise ?? value?.utilization;
    const resetsAt = value?.resets_at ?? null;
    return used == null ? null : toWindow(used, resetsAt === null ? null : Date.parse(resetsAt));
  });
const claudeUsage = z.object({
  rate_limits: z.object({ five_hour: claudeWindow, seven_day: claudeWindow }),
});

export function parseClaudeQuota(value: unknown): Quota | null {
  const { data } = claudeUsage.safeParse(value);
  return data ? { fiveHour: data.rate_limits.five_hour, week: data.rate_limits.seven_day } : null;
}

/**
 * Claude Code marks this call as experimental: when it changes or is missing,
 * the quota is simply not shown.
 */
export async function readClaudeQuota(query: Query): Promise<Quota | null> {
  try {
    return parseClaudeQuota(
      await query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({
        skipBehaviors: true,
      }),
    );
  } catch {
    return null;
  }
}

const codexWindow = z
  .object({
    usedPercent: z.number(),
    windowDurationMins: z.number().nullable(),
    resetsAt: z.number().nullable(),
  })
  .nullable();
const codexLimits = z.object({
  rateLimits: z.object({
    limitId: z.string().nullable(),
    primary: codexWindow,
    secondary: codexWindow,
  }),
});

/** Codex names its limits by their length, and may report others than its own. */
export function parseCodexQuota(value: unknown): Quota | null {
  const { data } = codexLimits.safeParse(value);
  if (!data || (data.rateLimits.limitId ?? 'codex') !== 'codex') return null;
  const windows = [data.rateLimits.primary, data.rateLimits.secondary];
  const find = (minutes: number): QuotaWindow | null => {
    const found = windows.find((window) => window?.windowDurationMins === minutes);
    if (!found) return null;
    return toWindow(found.usedPercent, found.resetsAt === null ? null : found.resetsAt * 1000);
  };
  const quota = { fiveHour: find(FIVE_HOURS_IN_MINUTES), week: find(WEEK_IN_MINUTES) };
  return quota.fiveHour || quota.week ? quota : null;
}

const codexPlan = z.object({ rateLimits: z.object({ planType: z.string() }) });
export const parseCodexPlan = (value: unknown): string | undefined =>
  codexPlan.safeParse(value).data?.rateLimits.planType;

const antigravityUsage = z.object({
  command: z.object({
    data: z.object({
      groups: z.array(
        z.object({
          buckets: z.array(
            z.object({
              id: z.string(),
              remaining_fraction: z.number(),
              reset_time: z.string().optional(),
            }),
          ),
        }),
      ),
    }),
  }),
});

/** Antigravity counts the models of other brands apart: they are left out. */
export function parseAntigravityQuota(value: unknown): Quota | null {
  const { data } = antigravityUsage.safeParse(value);
  const buckets = data?.command.data.groups.flatMap((group) => group.buckets) ?? [];
  const find = (id: string): QuotaWindow | null => {
    const found = buckets.find((bucket) => bucket.id === id);
    if (!found) return null;
    const resetsAt = found.reset_time === undefined ? null : Date.parse(found.reset_time);
    return toWindow(100 - found.remaining_fraction * 100, resetsAt);
  };
  const quota = { fiveHour: find('gemini-5h'), week: find('gemini-weekly') };
  return quota.fiveHour || quota.week ? quota : null;
}
