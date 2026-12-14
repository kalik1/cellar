/*
 * The Backups list: one row per backup with what people sort and filter
 * on (result, when, how long it took, until when it is kept, schedule,
 * location, namespaces, how volumes were saved), and the filters, kept in
 * the URL's query so a link can carry them (?phase=failed&schedule=nightly).
 */

import { VolumeCounts } from './durability';
import { ms } from './format';
import { BACKUP_RUNNING, BACKUP_WAITING, backupPhase, isBackupFinal, PhaseWord } from './phase';
import { backupTime } from './runs';
import { coverage, scopeWords, userSpec } from './scope';
import { Backup, LABELS } from './types';
import { Method, methodOf } from './volumes';

export interface BackupRow {
  name: string;
  backup: Backup;
  phase: PhaseWord;
  /** Started (or created), ms. */
  at: number;
  /** How long it took (ms), or null while running. */
  took: number | null;
  expires: number | null;
  schedule: string | null;
  location: string;
  scope: string;
  /** What the backup asks for (server defaults filled in). */
  method: Method;
  /** How its volumes were saved, once it is done: one or more methods, [] for none. While it runs: what it asks for. */
  saved: Method[];
  errors: number;
  warnings: number;
}

/** How a finished backup's volumes were saved, from its transfers and status (src/model/durability.ts volumeCounts). */
export function savedMethods(b: Backup, method: Method, counts: VolumeCounts | null): Method[] {
  if (!isBackupFinal(b) || !counts) return [method];
  const out: Method[] = [];
  if (counts.copied) out.push('snapshot-and-copy');
  if (counts.snapshots || counts.native) out.push('snapshot');
  if (counts.files) out.push('file-copy');
  return out;
}

export function backupRow(b: Backup, defaults: { snapshotMoveData: boolean; volumesToFsBackup: boolean }, counts: VolumeCounts | null = null): BackupRow {
  const start = ms(b.status?.startTimestamp);
  const end = ms(b.status?.completionTimestamp);
  const method = methodOf(b.spec, defaults);
  return {
    name: b.metadata.name,
    backup: b,
    phase: backupPhase(b),
    at: backupTime(b),
    took: start !== null && end !== null ? end - start : null,
    expires: ms(b.status?.expiration),
    schedule: b.metadata.labels?.[LABELS.scheduleName] ?? null,
    location: b.spec?.storageLocation ?? '',
    scope: scopeWords(userSpec(b.spec)),
    method,
    saved: savedMethods(b, method, counts),
    errors: b.status?.errors ?? 0,
    warnings: b.status?.warnings ?? 0,
  };
}

export type PhaseFilter = '' | 'completed' | 'partial' | 'failed' | 'running' | 'deleting';

export interface Filters {
  phase: PhaseFilter;
  /** A schedule's name, "-" for backups made by hand, '' for all. */
  schedule: string;
  location: string;
  namespace: string;
  method: Method | '';
  q: string;
}

export const NO_FILTERS: Filters = { phase: '', schedule: '', location: '', namespace: '', method: '', q: '' };

export const PHASE_FILTERS: { value: PhaseFilter; label: string }[] = [
  { value: '', label: 'Any result' },
  { value: 'completed', label: 'Completed' },
  { value: 'partial', label: 'Partially failed' },
  { value: 'failed', label: 'Failed or refused' },
  { value: 'running', label: 'Running or waiting' },
  { value: 'deleting', label: 'Deleting' },
];

function phaseMatches(f: PhaseFilter, b: Backup): boolean {
  const ph = b.status?.phase ?? '';
  switch (f) {
    case 'completed':
      return ph === 'Completed';
    case 'partial':
      return ph === 'PartiallyFailed';
    case 'failed':
      return ph === 'Failed' || ph === 'FailedValidation';
    case 'running':
      return BACKUP_RUNNING.includes(ph) || BACKUP_WAITING.includes(ph);
    case 'deleting':
      return ph === 'Deleting' || !!b.metadata.deletionTimestamp;
    default:
      return true;
  }
}

export function filterRows(rows: BackupRow[], f: Filters): BackupRow[] {
  const q = f.q.trim().toLowerCase();
  return rows.filter(
    r =>
      phaseMatches(f.phase, r.backup) &&
      (!f.schedule || (f.schedule === '-' ? !r.schedule : r.schedule === f.schedule)) &&
      (!f.location || r.location === f.location) &&
      (!f.namespace || coverage(r.backup.spec, f.namespace) !== 'none') &&
      (!f.method || r.saved.includes(f.method)) &&
      (!q || r.name.toLowerCase().includes(q) || r.scope.toLowerCase().includes(q))
  );
}

export function filtersFrom(query: URLSearchParams): Filters {
  const g = (k: keyof Filters) => query.get(k) ?? '';
  return { phase: g('phase') as PhaseFilter, schedule: g('schedule'), location: g('location'), namespace: g('namespace'), method: g('method') as Method | '', q: g('q') };
}

export function filtersQuery(f: Filters): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(f).map(([k, v]) => [k, v || undefined]));
}

export const isFiltered = (f: Filters) => Object.values(f).some(Boolean);
