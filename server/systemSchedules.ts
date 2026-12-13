import type { ScheduledTaskConfig } from '../src/types/media.ts';

export const RESTART_ANNOUNCEMENT_LEAD_SECONDS = 20;
export const RESTART_ANNOUNCEMENT_LEAD_MS = RESTART_ANNOUNCEMENT_LEAD_SECONDS * 1000;

export const DEFAULT_RESTART_SCHEDULE: ScheduledTaskConfig = {
  enabled: false,
  hour: 3,
  minute: 0,
  intervalMinutes: 1440,
  lastRunAt: null,
  lastRunStatus: null,
  nextRunAt: null,
};

export const DEFAULT_CATALOG_SYNC_SCHEDULE: ScheduledTaskConfig = {
  enabled: false,
  hour: 4,
  minute: 0,
  intervalMinutes: 360,
  lastRunAt: null,
  lastRunStatus: null,
  nextRunAt: null,
};

export function shouldTriggerScheduledRestartLead(
  schedule: Pick<ScheduledTaskConfig, 'enabled' | 'nextRunAt'>,
  nowMs: number,
  announceBeforeRestart: boolean,
  hasPendingRestart: boolean
): boolean {
  if (!schedule.enabled || !schedule.nextRunAt || hasPendingRestart) return false;
  const nextRunMs = Date.parse(schedule.nextRunAt);
  if (!Number.isFinite(nextRunMs)) return false;
  const leadMs = announceBeforeRestart ? RESTART_ANNOUNCEMENT_LEAD_MS : 0;
  return nowMs >= nextRunMs - leadMs;
}

export function clampScheduleHour(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(23, Math.trunc(num)));
}

export function clampScheduleMinute(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(59, Math.trunc(num)));
}

export function clampIntervalMinutes(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  // Minimum 1 minute, maximum 30 days (43200 minutes)
  return Math.max(1, Math.min(43200, Math.trunc(num)));
}

export function computeNextScheduledRunIso(
  schedule: Pick<ScheduledTaskConfig, 'enabled' | 'hour' | 'minute' | 'intervalMinutes'>,
  fromMs = Date.now()
): string | null {
  if (!schedule.enabled) return null;
  const hour = clampScheduleHour(schedule.hour, 0);
  const minute = clampScheduleMinute(schedule.minute, 0);
  const intervalMinutes = clampIntervalMinutes(schedule.intervalMinutes, 1440);

  if (intervalMinutes >= 1440 && intervalMinutes % 1440 === 0) {
    const intervalDays = Math.max(1, Math.trunc(intervalMinutes / 1440));
    const candidate = new Date(fromMs);
    candidate.setHours(hour, minute, 0, 0);
    if (candidate.getTime() <= fromMs) {
      candidate.setDate(candidate.getDate() + intervalDays);
    }
    return candidate.toISOString();
  }

  const periodMs = intervalMinutes * 60_000;
  const anchor = new Date(fromMs);
  anchor.setHours(hour, minute, 0, 0);
  const anchorMs = anchor.getTime();

  let candidateMs: number;
  if (anchorMs <= fromMs) {
    const steps = Math.floor((fromMs - anchorMs) / periodMs) + 1;
    candidateMs = anchorMs + steps * periodMs;
  } else {
    const stepsBack = Math.floor((anchorMs - fromMs - 1) / periodMs);
    candidateMs = anchorMs - stepsBack * periodMs;
  }

  return new Date(candidateMs).toISOString();
}

export function sanitizeScheduledTaskConfig(
  input: unknown,
  current: ScheduledTaskConfig,
  nowMs = Date.now(),
  recomputeNextRun = true
): ScheduledTaskConfig {
  const raw = input && typeof input === 'object' ? (input as Partial<ScheduledTaskConfig>) : {};
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : current.enabled;
  const hour = clampScheduleHour(raw.hour, current.hour);
  const minute = clampScheduleMinute(raw.minute, current.minute);
  const intervalMinutes = clampIntervalMinutes(raw.intervalMinutes, current.intervalMinutes);

  const lastRunAt =
    typeof current.lastRunAt === 'string' && current.lastRunAt.trim()
      ? current.lastRunAt
      : null;
  const lastRunStatus =
    typeof current.lastRunStatus === 'string' && current.lastRunStatus.trim()
      ? current.lastRunStatus
      : null;

  let nextRunAt: string | null = null;
  if (enabled) {
    if (!recomputeNextRun && typeof current.nextRunAt === 'string' && current.nextRunAt.trim()) {
      const parsedNext = Date.parse(current.nextRunAt);
      nextRunAt = Number.isFinite(parsedNext) && parsedNext > nowMs
        ? current.nextRunAt
        : computeNextScheduledRunIso({ enabled, hour, minute, intervalMinutes }, nowMs);
    } else {
      nextRunAt = computeNextScheduledRunIso({ enabled, hour, minute, intervalMinutes }, nowMs);
    }
  }

  return {
    enabled,
    hour,
    minute,
    intervalMinutes,
    lastRunAt,
    lastRunStatus,
    nextRunAt,
  };
}
