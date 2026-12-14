/*
 * What protects an object on Headlamp's pages (the details sections): the
 * schedules that cover it and the newest recovery point that holds it
 * whole (its namespace, or a backup made for the VM).
 */

import { isRestorable } from '../model/phase';
import { backupTime } from '../model/runs';
import { coverage } from '../model/scope';
import { Backup, Obj, Schedule } from '../model/types';
import { vmCoverage } from '../model/vms';

/** What protects an object: schedules and backups that cover it (namespace, or the VM itself). */
export function protectionOf(obj: Obj, backups: Backup[], schedules: Schedule[]): { schedules: { s: Schedule; part: boolean; paused: boolean }[]; last?: Backup; ns: string } {
  const ns = obj.kind === 'Namespace' ? obj.metadata.name : obj.metadata.namespace ?? '';
  const nsObj = obj.kind === 'Namespace' ? obj : null;
  const covers = (spec: Backup['spec'], labels?: Record<string, string>): 'all' | 'part' | null => {
    if (obj.kind === 'VirtualMachine') {
      const c = vmCoverage(spec, labels, obj, nsObj);
      return c === null ? null : c === 'part' ? 'part' : 'all';
    }
    const c = coverage(spec, ns, nsObj);
    return c === 'none' ? null : c;
  };
  const scheds = schedules
    .map(s => ({ s, c: covers(s.spec?.template, s.spec?.template?.metadata?.labels ?? s.metadata.labels) }))
    .filter(x => x.c)
    .map(x => ({ s: x.s, part: x.c === 'part', paused: !!x.s.spec?.paused }));
  // A backup made before the object existed cannot hold it.
  const born = Date.parse(obj.metadata.creationTimestamp ?? '') || 0;
  const last = backups
    .filter(b => isRestorable(b) && backupTime(b) >= born && covers(b.spec, b.metadata.labels) === 'all')
    .sort((a, b) => backupTime(b) - backupTime(a))[0];
  return { schedules: scheds, last, ns };
}

