/*
 * "Needs attention" on the overview: every problem Cellar can see, worst
 * first, each with what it means and the one action that fixes it (a
 * link to the screen where it is done). Pure: the caller gives the lists.
 */

import { Where } from './durability';
import { lowerFirst } from './format';
import { backupPhase, isRestorable, locationPhase, Tone } from './phase';
import { RackRow } from './rack';
import { waitingFor, WaitingVolume } from './restoreWait';
import { backupTime } from './runs';
import { coverage } from './scope';
import { NodeAgents, ServerInfo } from './server';
import { Backup, BackupStorageLocation, LABELS, Obj, Schedule } from './types';
import { csiDriverOf, snapshotClassFor } from './volumes';

/** Where a fix is done: a view of Cellar with its path, or the create flow. */
export interface Fix {
  label: string;
  view: 'backups' | 'schedules' | 'restores' | 'locations' | 'volumes' | 'movement' | 'server';
  a?: string;
  b?: string;
  query?: Record<string, string>;
}

export interface Attention {
  key: string;
  tone: Tone;
  title: string;
  detail?: string;
  fix?: Fix;
}

export interface AttentionInput {
  now: number;
  server: ServerInfo;
  nodeAgents: NodeAgents;
  backups: Backup[];
  schedules: Schedule[];
  locations: BackupStorageLocation[];
  /** The rack's schedule rows (missed runs). */
  rows: RackRow[];
  namespaces: Obj[];
  pvcs: Obj[];
  pvs: Obj[];
  storageClasses: Obj[];
  snapshotClasses: Obj[];
  csiDrivers: Obj[];
  snapshotApi: boolean;
  veleroNamespace: string;
  whereOf: (location: string) => Where;
  /** Downloads that wait for something to use their volume. */
  waiting?: WaitingVolume[];
}

const DAY = 86_400_000;
const RANK: Record<Tone, number> = { err: 0, warn: 1, move: 2, idle: 3, ok: 4 };

export function attention(i: AttentionInput): Attention[] {
  const out: Attention[] = [];
  const add = (a: Attention) => out.push(a);

  if (i.server.found && !i.server.available)
    add({ key: 'server', tone: 'err', title: "Velero's server is not running", detail: 'No backup, schedule or restore moves until it does.', fix: { label: 'Open the server', view: 'server' } });

  if (!i.locations.length)
    add({ key: 'no-location', tone: 'err', title: 'There is nowhere to keep backups', detail: 'Velero needs a storage location (an S3 bucket) before it can back anything up.', fix: { label: 'Add storage location', view: 'locations', a: 'new' } });
  for (const l of i.locations) {
    if (locationPhase(l).tone === 'err')
      add({
        key: `loc:${l.metadata.name}`,
        tone: 'err',
        title: `Storage location ${l.metadata.name} is unavailable`,
        detail: l.status?.message || 'Velero cannot reach its bucket: backups to it fail.',
        fix: { label: 'Open the location', view: 'locations', a: l.metadata.name },
      });
  }
  if (i.locations.length && !i.locations.some(l => l.spec?.default))
    add({ key: 'no-default', tone: 'warn', title: 'No default storage location', detail: 'A backup that names no location fails validation.', fix: { label: 'Choose a default', view: 'locations' } });

  for (const s of i.schedules)
    if (s.status?.phase === 'FailedValidation')
      add({
        key: `sched-invalid:${s.metadata.name}`,
        tone: 'err',
        title: `Schedule ${s.metadata.name} is invalid and makes no backups`,
        detail: (s.status.validationErrors ?? []).join('; ') || undefined,
        fix: { label: 'Fix the schedule', view: 'schedules', a: s.metadata.name },
      });
  for (const r of i.rows) {
    if (r.kind !== 'schedule' || !r.schedule) continue;
    if (r.missed)
      add({
        key: `missed:${r.label}`,
        tone: 'err',
        title: `${r.label} missed ${r.missed} ${r.missed === 1 ? 'run' : 'runs'}`,
        detail: 'Velero made no backup at those times (its server was down or busy with the previous run), or they were deleted since.',
        fix: { label: 'Open the schedule', view: 'schedules', a: r.label },
      });
    const last = [...r.marks].reverse().find(m => m.kind === 'backup' && m.backup && ['err', 'warn'].includes(backupPhase(m.backup).tone) && !m.faded);
    const newest = [...r.marks].reverse().find(m => m.kind === 'backup' && m.backup);
    if (last && newest === last && last.backup)
      add({
        key: `last:${r.label}`,
        tone: backupPhase(last.backup).tone,
        title: `The last run of ${r.label} ${backupPhase(last.backup).tone === 'err' ? 'failed' : 'partially failed'}`,
        detail: last.backup.status?.failureReason || (last.backup.status?.validationErrors ?? []).join('; ') || `${last.backup.status?.errors ?? 0} errors, ${last.backup.status?.warnings ?? 0} warnings.`,
        fix: { label: 'See what went wrong', view: 'backups', a: last.backup.metadata.name, b: 'problems' },
      });
  }

  for (const w of i.waiting ?? [])
    add({
      key: `wait:${w.name}`,
      tone: 'warn',
      title: `The restore ${w.restore ?? ''} waits for something to use ${waitingFor(w)}`,
      detail: 'Velero gives up on it after a time, and the restore then ends partially failed.',
      fix: { label: 'See the way out', view: 'restores', a: w.restore, b: 'problems' },
    });

  for (const b of i.backups) {
    if (b.metadata.labels?.[LABELS.scheduleName] || i.now - backupTime(b) > DAY) continue;
    const p = backupPhase(b);
    if (p.tone === 'err' || p.tone === 'warn')
      add({
        key: `hand:${b.metadata.name}`,
        tone: p.tone,
        title: `Backup ${b.metadata.name}: ${lowerFirst(p.word)}`,
        detail: (b.status?.validationErrors ?? []).join('; ') || b.status?.failureReason || undefined,
        fix: { label: 'See what went wrong', view: 'backups', a: b.metadata.name, b: 'problems' },
      });
  }
  for (const b of i.backups) {
    const gc = b.metadata.labels?.[LABELS.gcFailure];
    if (gc)
      add({
        key: `gc:${b.metadata.name}`,
        tone: 'warn',
        title: `Velero could not delete the expired backup ${b.metadata.name}`,
        detail: `Reason: ${gc}. It stays, and keeps its space, until the cause is fixed.`,
        fix: { label: 'Open the backup', view: 'backups', a: b.metadata.name },
      });
  }

  if (i.nodeAgents.present && i.nodeAgents.ready < i.nodeAgents.desired)
    add({
      key: 'node-agents',
      tone: 'warn',
      title: `Node agents ready on ${i.nodeAgents.ready} of ${i.nodeAgents.desired} nodes`,
      detail: 'Volumes on the other nodes cannot be copied out or copied as files.',
      fix: { label: 'Open data movement', view: 'movement' },
    });

  const recent = i.backups.filter(b => isRestorable(b) && i.now - backupTime(b) <= 7 * DAY);
  if (recent.length && recent.every(b => i.whereOf(b.spec?.storageLocation ?? '') === 'inside'))
    add({
      key: 'inside',
      tone: 'warn',
      title: 'Every recent backup is inside this cluster',
      detail: 'It protects from mistakes, not from losing the cluster. Keep at least one copy in a location outside it.',
      fix: { label: 'Add storage location', view: 'locations', a: 'new' },
    });

  // Namespaces with volumes that no schedule covers.
  const active = i.schedules.filter(s => !s.spec?.paused && s.status?.phase !== 'FailedValidation');
  const nsWithVolumes = new Set(i.pvcs.map(p => p.metadata.namespace).filter((n): n is string => !!n && n !== i.veleroNamespace));
  const loose = [...nsWithVolumes].filter(n => !active.some(s => coverage(s.spec?.template, n, i.namespaces.find(x => x.metadata.name === n)) !== 'none')).sort();
  if (loose.length)
    add({
      key: 'unscheduled',
      tone: 'warn',
      title: loose.length === 1 ? `Namespace ${loose[0]} has volumes and no schedule` : `${loose.length} namespaces have volumes and no schedule`,
      detail: loose.length > 1 ? loose.join(', ') : 'Nothing backs it up on its own.',
      fix: { label: 'Create a protection plan', view: 'schedules', a: 'new', query: loose.length === 1 ? { namespace: loose[0] } : undefined },
    });

  // CSI drivers in use that Velero cannot snapshot.
  if (i.snapshotApi && i.server.found) {
    const drivers = new Set<string>();
    for (const p of i.pvcs) {
      const d = csiDriverOf(p, { pvs: i.pvs, storageClasses: i.storageClasses, csiDrivers: i.csiDrivers });
      if (d) drivers.add(d);
    }
    for (const d of [...drivers].sort()) {
      const c = snapshotClassFor(d, null, i.snapshotClasses);
      if (!c.name)
        add({
          key: `vsc:${d}`,
          tone: 'warn',
          title: `Volumes of ${d} cannot be snapshotted by Velero`,
          detail: `${c.why[0].toUpperCase()}${c.why.slice(1)}: their backups fall back to file copy, or save no data.`,
          fix: { label: 'Mark a snapshot class for Velero', view: 'volumes' },
        });
    }
    if (drivers.size && !i.server.csiEnabled)
      add({
        key: 'csi-off',
        tone: 'warn',
        title: 'Velero runs without CSI snapshots',
        detail: 'The server lacks the EnableCSI feature: volumes are not snapshotted.',
        fix: { label: 'Open the server', view: 'server' },
      });
  }

  return out.sort((a, b) => RANK[a.tone] - RANK[b.tone]);
}
