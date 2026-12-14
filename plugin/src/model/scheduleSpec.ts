/*
 * Building and changing Schedules as Velero 1.19 runs them
 * (pkg/controller/schedule_controller.go at v1.19.0):
 *
 * - A schedule's next run is Next(last backup, else its creation, or its
 *   last skip when later). A schedule does not run when it is created.
 * - Paused, the controller skips it entirely (not even its phase is set).
 *   Resumed, its next run is Next(last backup): when that time has passed,
 *   the next look (within a minute) makes a backup at once.
 * - skipImmediately: true is consumed at the next look: set back to false,
 *   with status.lastSkipped = now, so the next run is Next(now). Unset
 *   (null), the server's --schedule-skip-immediately decides (false by
 *   default), and Velero writes false back at that look; a schedule made
 *   paused keeps null until it is resumed. So Resume always writes the
 *   choice (true or false): what the dialog said is what Velero does.
 * - Changing the schedule's time works the same way: Next(last backup) by
 *   the new time may be past, and the backup starts at once.
 * - Its name is at most 63 characters: Velero puts it, as it is, in the
 *   label velero.io/schedule-name of every backup it makes (and selects
 *   them with it), so a longer name never makes a backup.
 * - useOwnerReferencesInBackup: its backups carry the schedule as owner, so
 *   deleting the schedule makes Kubernetes delete their Backup objects.
 *
 * Every write goes through the change preview; these functions say what
 * it will do before it does.
 */

import { cronWords, nextAfter, parseCron } from './cron';
import { ms } from './format';
import { nameProblem } from './names';
import { Schedule } from './types';

export const PLAN_LABEL = 'cellar.magesgate.com/plan';

/** An empty Schedule in Velero's namespace, its template prefilled. */
export function newSchedule(o: { name: string; namespace: string; schedule: string; ttl?: string; storageLocation?: string }): Schedule {
  return {
    apiVersion: 'velero.io/v1',
    kind: 'Schedule',
    metadata: { name: o.name, namespace: o.namespace },
    spec: {
      schedule: o.schedule,
      useOwnerReferencesInBackup: false,
      template: { includedNamespaces: [], ttl: o.ttl, storageLocation: o.storageLocation },
    },
  };
}

/** Problems of the schedule's own fields (its template: specProblems in backupSpec.ts). */
export function scheduleProblems(s: Schedule, taken: string[] = []): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  const name = s.metadata.name;
  // Velero labels each of its backups velero.io/schedule-name=<name>, the name as it is (no hash, unlike
  // the backup-name label): Kubernetes refuses a label value over 63, so a longer name never makes a backup
  // (seen on 1.19.0: "error creating Backup … metadata.labels: Invalid value … must be no more than 63 bytes").
  const bad = name.length > 63 ? "At most 63 characters: Velero labels each of its backups with the schedule's name, and Kubernetes refuses a longer label value." : nameProblem(name, 63);
  if (bad) out.push({ field: 'metadata.name', text: bad });
  else if (taken.includes(name)) out.push({ field: 'metadata.name', text: `A schedule ${name} exists.` });
  const p = parseCron(s.spec?.schedule);
  if (!p.ok) out.push({ field: 'spec.schedule', text: `Velero would refuse it: ${p.error}.` });
  return out;
}

export interface DueEffect {
  /** Velero makes a backup at its next look (within a minute). */
  runsNow: boolean;
  /** The run that was due (in the past) when runsNow. */
  dueSince: number | null;
  /** The next run when skipping it (skipImmediately: Next(now)). */
  nextIfSkipped: number | null;
  /** The next run otherwise (in the future), or null. */
  next: number | null;
}

/**
 * What happens when a schedule with this text starts running again at
 * `now` (resumed, or its time changed): its next run is Next(anchor),
 * anchor = last backup (else creation), or last skip when later.
 */
export function dueEffect(s: Schedule, text: string | undefined, now: number): DueEffect {
  const p = parseCron(text);
  if (!p.ok) return { runsNow: false, dueSince: null, nextIfSkipped: null, next: null };
  let anchor = ms(s.status?.lastBackup) ?? ms(s.metadata.creationTimestamp) ?? now;
  const skipped = ms(s.status?.lastSkipped);
  if (skipped !== null && skipped > anchor) anchor = skipped;
  const due = nextAfter(p.cron, anchor);
  const nextIfSkipped = nextAfter(p.cron, now);
  if (due !== null && due <= now) return { runsNow: true, dueSince: due, nextIfSkipped, next: nextIfSkipped };
  return { runsNow: false, dueSince: null, nextIfSkipped, next: due };
}

/** Whether Velero skips a run due at once: the schedule's field, else the server's --schedule-skip-immediately. */
export const skipsImmediately = (s: Schedule | null | undefined, serverDefault: boolean): boolean => s?.spec?.skipImmediately ?? serverDefault;

/**
 * The Schedule resumed, skipping the run due at once or not (one patch:
 * both fields). The choice is written either way: left unset, the
 * server's flag would decide instead.
 */
export function resumed(s: Schedule, skip: boolean): Schedule {
  const c: Schedule = JSON.parse(JSON.stringify(s));
  c.spec = { ...(c.spec ?? {}), paused: false, skipImmediately: skip };
  return c;
}

export function paused(s: Schedule): Schedule {
  const c: Schedule = JSON.parse(JSON.stringify(s));
  c.spec = { ...(c.spec ?? {}), paused: true };
  return c;
}

/** The schedule's time in words, or Velero's error. */
export function whenWords(s: Schedule): string {
  const p = parseCron(s.spec?.schedule);
  return p.ok ? cronWords(p.cron) : p.error;
}

/** Schedules grouped by protection plan (the label), plan name → its schedules, by name. */
export function plansOf(schedules: Schedule[]): Map<string, Schedule[]> {
  const out = new Map<string, Schedule[]>();
  for (const s of schedules) {
    const plan = s.metadata.labels?.[PLAN_LABEL];
    if (!plan) continue;
    out.set(plan, [...(out.get(plan) ?? []), s].sort((a, b) => a.metadata.name.localeCompare(b.metadata.name)));
  }
  return out;
}
