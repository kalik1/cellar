/*
 * Phases of every Velero kind (the enums of the v1.19.0 CRDs) as a state
 * tone and a word for people. A tone is never shown alone: the word goes
 * with it (src/ui/Chip.tsx). Unknown phases from a newer Velero read as
 * "unknown", not as an error.
 */

import { Backup, BackupStorageLocation, Obj, Restore, Schedule } from './types';

/** kept: done and good; warn: needs a look; err: failed; move: running; idle: waiting, off, gone, unknown. */
export type Tone = 'ok' | 'warn' | 'err' | 'move' | 'idle';

export interface PhaseWord {
  tone: Tone;
  word: string;
}

const P = (tone: Tone, word: string): PhaseWord => ({ tone, word });

/* ---------------------------------------------------------------- backups */

const BACKUP: Record<string, PhaseWord> = {
  New: P('idle', 'Waiting to start'),
  Queued: P('idle', 'Queued'),
  ReadyToStart: P('move', 'Starting'),
  FailedValidation: P('err', 'Refused by Velero'),
  InProgress: P('move', 'Backing up'),
  WaitingForPluginOperations: P('move', 'Copying volume data'),
  WaitingForPluginOperationsPartiallyFailed: P('move', 'Copying volume data, with errors'),
  Finalizing: P('move', 'Finishing'),
  FinalizingPartiallyFailed: P('move', 'Finishing, with errors'),
  Completed: P('ok', 'Completed'),
  PartiallyFailed: P('warn', 'Partially failed'),
  Failed: P('err', 'Failed'),
  Deleting: P('idle', 'Deleting'),
};

/** Phases after which a backup no longer changes (until it is deleted). */
export const BACKUP_FINAL = ['Completed', 'PartiallyFailed', 'Failed', 'FailedValidation'];
/** Phases of a backup that is running (the server works on it). */
export const BACKUP_RUNNING = [
  'ReadyToStart',
  'InProgress',
  'WaitingForPluginOperations',
  'WaitingForPluginOperationsPartiallyFailed',
  'Finalizing',
  'FinalizingPartiallyFailed',
];
/** Phases of a backup that waits for its turn. */
export const BACKUP_WAITING = ['', 'New', 'Queued'];

export function backupPhase(b: Backup | null | undefined): PhaseWord {
  const ph = b?.status?.phase ?? '';
  if (b?.metadata?.deletionTimestamp) return P('idle', 'Deleting');
  if (!ph) return BACKUP.New;
  if (ph === 'Queued' && b?.status?.queuePosition) return P('idle', `Queued (${b.status.queuePosition} ahead)`);
  return BACKUP[ph] ?? P('idle', ph);
}

export const isBackupFinal = (b: Backup | null | undefined) => BACKUP_FINAL.includes(b?.status?.phase ?? '');
export const isBackupRunning = (b: Backup | null | undefined) => BACKUP_RUNNING.includes(b?.status?.phase ?? '');
export const isBackupWaiting = (b: Backup | null | undefined) => BACKUP_WAITING.includes(b?.status?.phase ?? '');

/** A backup you can restore from: it completed, fully or partially. */
export const isRestorable = (b: Backup | null | undefined) => ['Completed', 'PartiallyFailed'].includes(b?.status?.phase ?? '') && !b?.metadata?.deletionTimestamp;

/* --------------------------------------------------------------- restores */

const RESTORE: Record<string, PhaseWord> = {
  New: P('idle', 'Waiting to start'),
  FailedValidation: P('err', 'Refused by Velero'),
  InProgress: P('move', 'Restoring'),
  WaitingForPluginOperations: P('move', 'Copying volume data'),
  WaitingForPluginOperationsPartiallyFailed: P('move', 'Copying volume data, with errors'),
  Finalizing: P('move', 'Finishing'),
  FinalizingPartiallyFailed: P('move', 'Finishing, with errors'),
  Completed: P('ok', 'Completed'),
  PartiallyFailed: P('warn', 'Partially failed'),
  Failed: P('err', 'Failed'),
};

export const RESTORE_FINAL = ['Completed', 'PartiallyFailed', 'Failed', 'FailedValidation'];

export function restorePhase(r: Restore | null | undefined): PhaseWord {
  const ph = r?.status?.phase ?? '';
  if (!ph) return RESTORE.New;
  return RESTORE[ph] ?? P('idle', ph);
}

export const isRestoreFinal = (r: Restore | null | undefined) => RESTORE_FINAL.includes(r?.status?.phase ?? '');

/* -------------------------------------------------------------- schedules */

export function schedulePhase(s: Schedule | null | undefined): PhaseWord {
  const ph = s?.status?.phase ?? '';
  if (ph === 'FailedValidation') return P('err', 'Invalid');
  if (s?.spec?.paused) return P('idle', 'Paused');
  if (ph === 'Enabled') return P('ok', 'Enabled');
  return P('idle', 'Not checked yet');
}

/* ------------------------------------------------------------- locations */

export function locationPhase(l: BackupStorageLocation | null | undefined): PhaseWord {
  const ph = l?.status?.phase ?? '';
  if (ph === 'Available') return P('ok', 'Available');
  if (ph === 'Unavailable') return P('err', 'Unavailable');
  return P('idle', 'Not checked yet');
}

/** A volume snapshot location: Velero 1.19 sets no phase on most of them. */
export function snapshotLocationPhase(l: Obj | null | undefined): PhaseWord {
  const ph = l?.status?.phase ?? '';
  if (ph === 'Available') return P('ok', 'Available');
  if (ph === 'Unavailable') return P('err', 'Unavailable');
  return P('idle', 'No status');
}

/* ------------------------------------------------- transfers (data, files) */

const TRANSFER: Record<string, PhaseWord> = {
  New: P('idle', 'Waiting'),
  Accepted: P('move', 'Accepted by a node'),
  Prepared: P('move', 'Volume ready'),
  InProgress: P('move', 'Copying'),
  Canceling: P('idle', 'Canceling'),
  Canceled: P('idle', 'Canceled'),
  Completed: P('ok', 'Completed'),
  Failed: P('err', 'Failed'),
};

export const TRANSFER_FINAL = ['Completed', 'Failed', 'Canceled'];

/** DataUpload, DataDownload, PodVolumeBackup, PodVolumeRestore. */
export function transferPhase(o: Obj | null | undefined): PhaseWord {
  const ph = o?.status?.phase ?? '';
  if (!ph) return TRANSFER.New;
  return TRANSFER[ph] ?? P('idle', ph);
}

export const isTransferFinal = (o: Obj | null | undefined) => TRANSFER_FINAL.includes(o?.status?.phase ?? '');

/* ------------------------------------------------------- other requests */

export function deleteRequestPhase(o: Obj | null | undefined): PhaseWord {
  const ph = o?.status?.phase ?? '';
  const errors: string[] = o?.status?.errors ?? [];
  if (ph === 'Processed') return errors.length ? P('err', 'Failed') : P('ok', 'Deleted');
  if (ph === 'InProgress') return P('move', 'Deleting');
  return P('idle', 'Waiting');
}

export function repositoryPhase(o: Obj | null | undefined): PhaseWord {
  const ph = o?.status?.phase ?? '';
  if (ph === 'Ready') return P('ok', 'Ready');
  if (ph === 'NotReady') return P('err', 'Not ready');
  return P('idle', 'New');
}

export function downloadPhase(o: Obj | null | undefined): PhaseWord {
  const ph = o?.status?.phase ?? '';
  if (ph === 'Processed') return P('ok', 'Ready');
  if (ph === 'Failed') return P('err', 'Failed');
  return P('idle', 'Waiting');
}

/* ------------------------------------------------------------- ordering */

const RANK: Record<Tone, number> = { err: 4, warn: 3, move: 2, idle: 1, ok: 0 };

/** The worse of two tones (err > warn > move > idle > ok). */
export function worse(a: Tone, b: Tone): Tone {
  return RANK[a] >= RANK[b] ? a : b;
}

export function worst(tones: Tone[], none: Tone = 'idle'): Tone {
  return tones.length ? tones.reduce(worse) : none;
}
