/*
 * A schedule's runs as Velero 1.19 makes them (src/model/cron.ts has the
 * rules): the runs it should have made in a time window, matched to the
 * backups it did make, the ones it missed, and the next ones.
 *
 * What Cellar cannot know, and so does not call missed:
 * - runs older than what the schedule keeps (its backups expire after
 *   their TTL and Velero deletes them), nor older than the schedule;
 * - runs while it was paused (Velero does not record when): a paused
 *   schedule is judged up to its last backup;
 * - runs before its last skip (skipImmediately);
 * - an invalid schedule (FailedValidation) makes nothing: its error is the
 *   problem, not its runs.
 * A backup deleted by hand looks like a missed run: the readout says "no
 * backup from this run is kept".
 */

import { Cron, nextAfter, parseCron, runsAfter } from './cron';
import { ms, parseGoDuration } from './format';
import { Backup, LABELS, Schedule } from './types';

/** The controller looks every minute; give it two, plus the API server's clock skew. */
export const GRACE_MS = 2 * 60_000 + 15_000;

export interface Expected {
  /** When the run was due. */
  t: number;
  /** The backup made for it, if one is kept. */
  backup?: Backup;
}

export interface ScheduleRuns {
  cron: Cron | null;
  error?: string;
  /** Runs due in the judged span, each with its backup or none (missed). */
  expected: Expected[];
  missed: number[];
  /** When the next run is due (may be in the past: due now, or waiting for a running backup). */
  due: number | null;
  /** The next runs after now (the first is `due` when it is in the future). */
  next: number[];
  /** Where judging started (older runs are not judged), and why. */
  judgedFrom: number;
  judgedTo: number;
}

/** When a backup was made: its start, else its creation. */
export function backupTime(b: Backup): number {
  return ms(b.status?.startTimestamp) ?? ms(b.metadata.creationTimestamp) ?? 0;
}

/** When Velero created it (the schedule's clock): creation, else start. */
const createdAt = (b: Backup) => ms(b.metadata.creationTimestamp) ?? ms(b.status?.startTimestamp) ?? 0;

/** The backups a schedule made (label velero.io/schedule-name), oldest first. */
export function backupsOf(schedule: Schedule, backups: Backup[]): Backup[] {
  const name = schedule.metadata.name;
  return backups.filter(b => b.metadata.labels?.[LABELS.scheduleName] === name).sort((a, b) => createdAt(a) - createdAt(b));
}

/** How long a schedule's backups are kept (template TTL, else the server's default). */
export function scheduleTtl(s: Schedule, serverDefaultTtl: number): number {
  const t = parseGoDuration(s.spec?.template?.ttl);
  return t && t > 0 ? t : serverDefaultTtl;
}

/**
 * A schedule's runs in [from, now], and the next ones up to `until`.
 * `ttlMs`: how long its backups are kept.
 */
export function scheduleRuns(s: Schedule, backups: Backup[], opts: { from: number; now: number; until: number; ttlMs: number }): ScheduleRuns {
  const { from, now, until, ttlMs } = opts;
  const parsed = parseCron(s.spec?.schedule);
  const mine = backupsOf(s, backups);
  const created = ms(s.metadata.creationTimestamp) ?? from;
  const lastBackup = ms(s.status?.lastBackup);
  const lastSkipped = ms(s.status?.lastSkipped);
  const empty: ScheduleRuns = { cron: null, expected: [], missed: [], due: null, next: [], judgedFrom: now, judgedTo: now };
  if (!parsed.ok) return { ...empty, error: parsed.error };
  const cron = parsed.cron;

  // The next run, as Velero computes it.
  let anchor = lastBackup ?? created;
  if (lastSkipped !== null && lastSkipped > anchor) anchor = lastSkipped;
  const due = nextAfter(cron, anchor);
  const invalid = s.status?.phase === 'FailedValidation';
  const paused = !!s.spec?.paused;
  const next = invalid || paused ? [] : due !== null && due > now ? [due, ...runsAfter(cron, due, 60, until)] : runsAfter(cron, now, 60, until);

  // What can be judged: after the schedule existed, after its last skip, within the window, and
  // only runs whose backup cannot have expired yet (created after now - TTL).
  let judgedFrom = Math.max(from, created, now - ttlMs);
  if (lastSkipped !== null) judgedFrom = Math.max(judgedFrom, lastSkipped);
  let judgedTo = now - GRACE_MS;
  if (paused) judgedTo = Math.min(judgedTo, lastBackup ?? created);
  // A run due while one of its backups is New or InProgress waits for it: not missed yet.
  const busy = mine.find(b => ['', 'New', 'InProgress'].includes(b.status?.phase ?? ''));
  if (busy) judgedTo = Math.min(judgedTo, createdAt(busy));
  if (invalid || s.status?.phase === 'New' || !s.status?.phase || judgedTo <= judgedFrom)
    return { cron, expected: [], missed: [], due, next, judgedFrom, judgedTo: Math.max(judgedFrom, judgedTo) };

  const expected: Expected[] = [];
  if (cron.kind === 'spec') {
    // The grid: each run is due at its time, and its backup comes before the next run is due.
    let t = nextAfter(cron, judgedFrom);
    let i = 0;
    while (t !== null && t <= judgedTo && i++ < 5000) {
      const nextT = nextAfter(cron, t) ?? Infinity;
      const b = mine.find(x => createdAt(x) >= t! - 5000 && createdAt(x) < nextT);
      expected.push({ t, backup: b });
      t = nextT === Infinity ? null : nextT;
    }
  } else {
    // A chain: each run is due one delay after the backup before it.
    const d = cron.delayMs;
    const before = [...mine].reverse().find(b => createdAt(b) <= judgedFrom);
    let e = (before ? createdAt(before) : judgedFrom) + d;
    let i = 0;
    for (const b of mine.filter(x => createdAt(x) > judgedFrom)) {
      while (e + GRACE_MS < createdAt(b) && e <= judgedTo && i++ < 5000) {
        expected.push({ t: e });
        e += d;
      }
      expected.push({ t: Math.min(e, createdAt(b)), backup: b });
      e = createdAt(b) + d;
    }
    while (e <= judgedTo && i++ < 5000) {
      expected.push({ t: e });
      e += d;
    }
  }
  return { cron, expected, missed: expected.filter(x => !x.backup).map(x => x.t), due, next, judgedFrom, judgedTo };
}
