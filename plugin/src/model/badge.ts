/*
 * The protection summary in one tone and a few words: the worst state of
 * the last runs (each schedule's newest backup, and backups made by hand
 * in the last day) and of the storage locations. Cheap on purpose: the
 * app-bar badge computes it on every Headlamp page from two lists.
 */

import { lowerFirst, ms } from './format';
import { backupPhase, isBackupRunning, isBackupWaiting, locationPhase, Tone, worst } from './phase';
import { Backup, BackupStorageLocation, LABELS } from './types';

export interface Summary {
  tone: Tone;
  /** One line: "Backups are healthy", "nightly failed", "Storage location offsite is unavailable". */
  text: string;
  /** The problems, one line each. */
  lines: string[];
  /** Nothing to summarise: no backups and no locations. */
  empty: boolean;
}

const DAY = 24 * 3_600_000;

/** The backups that count as "last runs": the newest of each schedule, and every backup made by hand in the last day. */
export function lastRuns(backups: Backup[], now: number): Backup[] {
  const newest = new Map<string, Backup>();
  const byHand: Backup[] = [];
  const at = (b: Backup) => ms(b.status?.startTimestamp) ?? ms(b.metadata.creationTimestamp) ?? 0;
  for (const b of backups) {
    if (b.metadata.deletionTimestamp || b.status?.phase === 'Deleting') continue;
    const s = b.metadata.labels?.[LABELS.scheduleName];
    if (s) {
      const prev = newest.get(s);
      if (!prev || at(b) > at(prev)) newest.set(s, b);
    } else if (now - at(b) <= DAY) byHand.push(b);
  }
  return [...newest.values(), ...byHand];
}

export function summarize(backups: Backup[], locations: BackupStorageLocation[], now: number): Summary {
  const runs = lastRuns(backups, now);
  const lines: string[] = [];
  const tones: Tone[] = [];
  for (const l of locations) {
    const p = locationPhase(l);
    if (p.tone === 'err') {
      lines.push(`Storage location ${l.metadata.name} is unavailable`);
      tones.push('err');
    }
  }
  let running = 0;
  for (const b of runs) {
    const p = backupPhase(b);
    if (isBackupRunning(b) || isBackupWaiting(b)) {
      running++;
      continue;
    }
    if (p.tone === 'err' || p.tone === 'warn') {
      const who = b.metadata.labels?.[LABELS.scheduleName] ?? b.metadata.name;
      lines.push(`${who}: ${lowerFirst(p.word)}`);
      tones.push(p.tone);
    } else tones.push(p.tone);
  }
  const empty = backups.length === 0 && locations.length === 0;
  const tone = lines.length ? worst(tones) : running ? 'move' : runs.length ? 'ok' : 'idle';
  const text = lines.length
    ? lines.length === 1
      ? lines[0]
      : `${lines.length} problems with backups`
    : running
    ? running === 1
      ? 'A backup is running'
      : `${running} backups are running`
    : runs.length
    ? 'Last backups completed'
    : locations.length
    ? 'No recent backups'
    : 'No storage location';
  return { tone, text, lines, empty };
}
