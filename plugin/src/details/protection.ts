/*
 * What protects an object on Headlamp's pages (the details sections): the
 * schedules that cover it and the newest recovery point that holds it
 * whole (its namespace, or a backup made for the VM).
 */

import { VolumeSources } from '../model/durability';
import { isRestorable } from '../model/phase';
import { backupTime } from '../model/runs';
import { coverage, excludedBy, madeBefore } from '../model/scope';
import { Backup, Obj, Schedule } from '../model/types';
import { NO_LISTS, vmCoverage, vmDisksHeld } from '../model/vms';

/**
 * What protects an object: schedules and backups that cover it (namespace,
 * or the VM itself). `nsObj`: its namespace (for a PVC or a VM), whose
 * labels count too. A PVC or a namespace Velero leaves out (excludedBy)
 * has none. A VM Velero leaves out gets no credit for schedules, and keeps
 * its older backups and its last recovery point (the same rule as the VM
 * list, model/vms.ts). `sourcesOf`: the transfer lists for a backup's
 * volumes, as the VM list has them (NO_LISTS when not read).
 */
export function protectionOf(
  obj: Obj,
  backups: Backup[],
  schedules: Schedule[],
  nsObj?: Obj | null,
  sourcesOf: (b: Backup) => VolumeSources = () => NO_LISTS
): { schedules: { s: Schedule; part: boolean; paused: boolean }[]; last?: Backup; ns: string; excluded: 'object' | 'namespace' | null } {
  const ns = obj.kind === 'Namespace' ? obj.metadata.name : obj.metadata.namespace ?? '';
  const space = obj.kind === 'Namespace' ? obj : nsObj ?? null;
  const excluded = excludedBy(obj, space);
  if (excluded && obj.kind !== 'VirtualMachine') return { schedules: [], ns, excluded };
  const covers = (spec: Backup['spec'], labels?: Record<string, string>, b?: Backup): 'all' | 'part' | null => {
    if (obj.kind === 'VirtualMachine') {
      // A backup by its own spec (Velero writes a labelled namespace into its excludedNamespaces); a schedule by the label as it is now.
      const c = vmCoverage(spec, labels, obj, b ? null : space);
      if (c === null) return null;
      // A backup is the VM's recovery point only when it holds its disks (the same rule as the VM list).
      return c === 'part' || (b && !vmDisksHeld(c, obj, b, sourcesOf(b))) ? 'part' : 'all';
    }
    const c = coverage(spec, ns, space);
    return c === 'none' ? null : c;
  };
  const scheds = (excluded ? [] : schedules)
    .map(s => ({ s, c: covers(s.spec?.template, s.spec?.template?.metadata?.labels ?? s.metadata.labels) }))
    .filter(x => x.c)
    .map(x => ({ s: x.s, part: x.c === 'part', paused: !!x.s.spec?.paused }));
  const last = backups
    .filter(b => isRestorable(b) && !madeBefore(b, obj) && covers(b.spec, b.metadata.labels, b) === 'all')
    .sort((a, b) => backupTime(b) - backupTime(a))[0];
  return { schedules: scheds, last, ns, excluded };
}
