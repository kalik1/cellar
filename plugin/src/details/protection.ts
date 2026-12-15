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
import { EXCLUDE_LABEL, excludedReason } from '../ui/reasons';

/**
 * What protects an object: schedules and backups that cover it (namespace,
 * or the VM itself). `nsObj`: its namespace (for a PVC or a VM), whose
 * labels count too. An object Velero leaves out (excludedBy: the label on
 * it or on its namespace) gets no credit for schedules, and keeps its
 * older backups and its last recovery point (the same rule as the VM list,
 * model/vms.ts). A backup is judged by its own spec: Velero writes each
 * labelled namespace into its excludedNamespaces, so a backup made while
 * the namespace was labelled is not counted (before 1.10.0 it did not, but
 * then the label left out only the Namespace object, not what is inside:
 * the spec is right for what is inside, and such a backup, counted for the
 * namespace, lacks the Namespace object: a README limit); a label on the
 * object itself
 * leaves no trace in a backup. `sourcesOf`: the transfer lists for a
 * backup's volumes, as the VM list has them (NO_LISTS when not read).
 */
export function protectionOf(
  obj: Obj,
  backups: Backup[],
  schedules: Schedule[],
  nsObj?: Obj | null,
  sourcesOf: (b: Backup) => VolumeSources = () => NO_LISTS
): {
  schedules: { s: Schedule; part: boolean; paused: boolean }[];
  last?: Backup;
  ns: string;
  excluded: 'object' | 'namespace' | null;
  /** A VM or a PVC labelled itself: no backup records whether it holds it, so `last` is shown with that caveat, never as protecting it. */
  unsure: boolean;
} {
  const ns = obj.kind === 'Namespace' ? obj.metadata.name : obj.metadata.namespace ?? '';
  const space = obj.kind === 'Namespace' ? obj : nsObj ?? null;
  const excluded = excludedBy(obj, space);
  const covers = (spec: Backup['spec'], labels?: Record<string, string>, b?: Backup): 'all' | 'part' | null => {
    if (obj.kind === 'VirtualMachine') {
      // A backup by its own spec (Velero writes a labelled namespace into its excludedNamespaces); a schedule by the label as it is now.
      const c = vmCoverage(spec, labels, obj, b ? null : space);
      if (c === null) return null;
      // A backup is the VM's recovery point only when it holds its disks (the same rule as the VM list).
      return c === 'part' || (b && !vmDisksHeld(c, obj, b, sourcesOf(b))) ? 'part' : 'all';
    }
    // A backup by its own spec, as for a VM; a schedule by the label as it is now.
    const c = coverage(spec, ns, b ? null : space);
    return c === 'none' ? null : c;
  };
  const scheds = (excluded ? [] : schedules)
    .map(s => ({ s, c: covers(s.spec?.template, s.spec?.template?.metadata?.labels ?? s.metadata.labels) }))
    .filter(x => x.c)
    .map(x => ({ s: x.s, part: x.c === 'part', paused: !!x.s.spec?.paused }));
  const last = backups
    .filter(b => isRestorable(b) && !madeBefore(b, obj) && covers(b.spec, b.metadata.labels, b) === 'all')
    .sort((a, b) => backupTime(b) - backupTime(a))[0];
  return { schedules: scheds, last, ns, excluded, unsure: excluded === 'object' && obj.kind !== 'Namespace' };
}

/** How the section names the object: in its sentences ("this volume"), and in the reasons and excludeWhere ("on the PVC"). */
export function sectionNames(kind: string): { what: string; thing: string } {
  if (kind === 'Namespace') return { what: 'this namespace', thing: 'namespace' };
  if (kind === 'PersistentVolumeClaim') return { what: 'this volume', thing: 'PVC' };
  return { what: 'this virtual machine', thing: 'VM' };
}

/**
 * Why the section's Back up now (a backup of the namespace) is off, or
 * null: only when the namespace is left out. Velero refuses a backup that
 * names a namespace labelled velero.io/exclude-from-backup=true
 * (FailedValidation: it is both included and excluded), so Back up now is
 * off on that namespace's page and on its PVCs', also on a PVC labelled
 * itself in it. `nsLabelled`: a PVC's namespace carries the label
 * (excludedBy says 'object' for a PVC labelled itself, whatever its
 * namespace has). A PVC labelled itself in a namespace that is not does
 * not stop the backup of its namespace: Velero backs the namespace up and
 * leaves that PVC out (sectionBackUpNote says so).
 */
export function sectionBackUpReason(kind: string, excluded: 'object' | 'namespace' | null, ns: string, nsLabelled: boolean): string | null {
  if (kind === 'Namespace') return excluded ? excludedReason('object', 'namespace', ns) : null;
  return nsLabelled ? excludedReason('namespace', sectionNames(kind).thing, ns) : null;
}

/** The warning beside Back up now for a PVC labelled itself whose namespace is not: its namespace is backed up, without it. */
export function sectionBackUpNote(kind: string, excluded: 'object' | 'namespace' | null, nsLabelled: boolean): string | null {
  return kind === 'PersistentVolumeClaim' && excluded === 'object' && !nsLabelled ? `The backup of its namespace leaves this PVC out: ${EXCLUDE_LABEL} is set on the PVC.` : null;
}
