/*
 * What protects an object on Headlamp's pages (the details sections): the
 * schedules that cover it and the newest recovery point that holds it
 * whole (its namespace, or a backup made for the VM).
 */

import { isRestorable } from '../model/phase';
import { backupTime } from '../model/runs';
import { coverage, madeBefore } from '../model/scope';
import { Backup, LABELS, Obj, Schedule } from '../model/types';
import { statusCounts, vmCoverage, vmDisksHeld } from '../model/vms';

/** Why Velero leaves an object out of every backup: the label velero.io/exclude-from-backup=true on it, or on its namespace. */
export function excludedBy(obj: Obj, nsObj?: Obj | null): 'object' | 'namespace' | null {
  if (obj.metadata.labels?.[LABELS.excludeFromBackup] === 'true') return 'object';
  if (obj.kind !== 'Namespace' && nsObj?.metadata?.labels?.[LABELS.excludeFromBackup] === 'true') return 'namespace';
  return null;
}

/**
 * What protects an object: schedules and backups that cover it (namespace,
 * or the VM itself). `nsObj`: its namespace (for a PVC or a VM), whose
 * labels count too. An object Velero leaves out (excludedBy) has none.
 */
export function protectionOf(
  obj: Obj,
  backups: Backup[],
  schedules: Schedule[],
  nsObj?: Obj | null
): { schedules: { s: Schedule; part: boolean; paused: boolean }[]; last?: Backup; ns: string; excluded: 'object' | 'namespace' | null } {
  const ns = obj.kind === 'Namespace' ? obj.metadata.name : obj.metadata.namespace ?? '';
  const space = obj.kind === 'Namespace' ? obj : nsObj ?? null;
  const excluded = excludedBy(obj, space);
  if (excluded) return { schedules: [], ns, excluded };
  const covers = (spec: Backup['spec'], labels?: Record<string, string>, b?: Backup): 'all' | 'part' | null => {
    if (obj.kind === 'VirtualMachine') {
      const c = vmCoverage(spec, labels, obj, space);
      if (c === null) return null;
      // A backup is the VM's recovery point only when it holds its disks (the same rule as the VM list).
      return c === 'part' || (b && !vmDisksHeld(c, obj, statusCounts(b))) ? 'part' : 'all';
    }
    const c = coverage(spec, ns, space);
    return c === 'none' ? null : c;
  };
  const scheds = schedules
    .map(s => ({ s, c: covers(s.spec?.template, s.spec?.template?.metadata?.labels ?? s.metadata.labels) }))
    .filter(x => x.c)
    .map(x => ({ s: x.s, part: x.c === 'part', paused: !!x.s.spec?.paused }));
  const last = backups
    .filter(b => isRestorable(b) && !madeBefore(b, obj) && covers(b.spec, b.metadata.labels, b) === 'all')
    .sort((a, b) => backupTime(b) - backupTime(a))[0];
  return { schedules: scheds, last, ns, excluded: null };
}
