import assert from 'node:assert/strict';
import test from 'node:test';
import {
  DEFAULT_CATALOG_SYNC_SCHEDULE,
  DEFAULT_RESTART_SCHEDULE,
  RESTART_ANNOUNCEMENT_LEAD_MS,
  computeNextScheduledRunIso,
  sanitizeScheduledTaskConfig,
  shouldTriggerScheduledRestartLead,
} from './systemSchedules.ts';

test('disabled schedule returns null nextRunAt', () => {
  const next = computeNextScheduledRunIso({
    enabled: false,
    hour: 3,
    minute: 0,
    intervalMinutes: 1440,
  });
  assert.equal(next, null);
});

test('daily schedule picks today if target time has not passed, otherwise next day', () => {
  const before = new Date(2026, 5, 10, 2, 15, 0, 0).getTime();
  const nextToday = computeNextScheduledRunIso(
    { enabled: true, hour: 3, minute: 30, intervalMinutes: 1440 },
    before
  );
  assert.ok(nextToday);
  const d1 = new Date(nextToday);
  assert.equal(d1.getDate(), 10);
  assert.equal(d1.getHours(), 3);
  assert.equal(d1.getMinutes(), 30);

  const after = new Date(2026, 5, 10, 4, 0, 0, 0).getTime();
  const nextTomorrow = computeNextScheduledRunIso(
    { enabled: true, hour: 3, minute: 30, intervalMinutes: 1440 },
    after
  );
  assert.ok(nextTomorrow);
  const d2 = new Date(nextTomorrow);
  assert.equal(d2.getDate(), 11);
  assert.equal(d2.getHours(), 3);
  assert.equal(d2.getMinutes(), 30);
});

test('sub-day interval aligns strictly after reference timestamp', () => {
  const now = new Date(2026, 5, 10, 8, 15, 0, 0).getTime();
  // Anchor at 02:00 every 6h -> 02:00, 08:00, 14:00, 20:00
  const nextIso = computeNextScheduledRunIso(
    { enabled: true, hour: 2, minute: 0, intervalMinutes: 360 },
    now
  );
  assert.ok(nextIso);
  const next = new Date(nextIso);
  assert.equal(next.getHours(), 14);
  assert.equal(next.getMinutes(), 0);
});

test('sanitizeScheduledTaskConfig clamps hours, minutes, and interval', () => {
  const now = new Date(2026, 5, 10, 10, 0, 0, 0).getTime();
  const sanitized = sanitizeScheduledTaskConfig(
    {
      enabled: true,
      hour: 99,
      minute: -5,
      intervalMinutes: 0,
    },
    DEFAULT_RESTART_SCHEDULE,
    now,
    true
  );

  assert.equal(sanitized.enabled, true);
  assert.equal(sanitized.hour, 23);
  assert.equal(sanitized.minute, 0);
  assert.equal(sanitized.intervalMinutes, 1);
  assert.ok(sanitized.nextRunAt);
});

test('sanitizeScheduledTaskConfig preserves existing defaults when input is empty', () => {
  const sanitized = sanitizeScheduledTaskConfig({}, DEFAULT_CATALOG_SYNC_SCHEDULE);
  assert.equal(sanitized.enabled, false);
  assert.equal(sanitized.hour, 4);
  assert.equal(sanitized.minute, 0);
  assert.equal(sanitized.intervalMinutes, 360);
  assert.equal(sanitized.nextRunAt, null);
});

test('shouldTriggerScheduledRestartLead triggers 20 seconds ahead when announcement is active', () => {
  const targetMs = new Date(2026, 5, 10, 3, 0, 0, 0).getTime();
  const sched = { enabled: true, nextRunAt: new Date(targetMs).toISOString() };

  assert.equal(
    shouldTriggerScheduledRestartLead(sched, targetMs - RESTART_ANNOUNCEMENT_LEAD_MS - 1000, true, false),
    false
  );
  assert.equal(
    shouldTriggerScheduledRestartLead(sched, targetMs - RESTART_ANNOUNCEMENT_LEAD_MS, true, false),
    true
  );
  assert.equal(
    shouldTriggerScheduledRestartLead(sched, targetMs - 10_000, false, false),
    false
  );
  assert.equal(
    shouldTriggerScheduledRestartLead(sched, targetMs, false, false),
    true
  );
  assert.equal(
    shouldTriggerScheduledRestartLead(sched, targetMs, true, true),
    false
  );
});
