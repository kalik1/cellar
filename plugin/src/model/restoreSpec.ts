/*
 * Building Restores as Velero 1.19 runs them, and saying beforehand what
 * it will refuse or skip (pkg/controller/restore_controller.go
 * validateAndComplete at v1.19.0):
 *
 * - exactly one source: a backup, or a schedule (its newest Completed
 *   backup); the backup must be Completed or PartiallyFailed and its
 *   location Available;
 * - non-restorable kinds cannot be included (nodes, events, Velero's own
 *   backups, restores and repositories, CSI nodes, volume attachments);
 * - included and excluded lists may not overlap; labelSelector and
 *   orLabelSelectors may not both be set;
 * - existingResourcePolicy is none or update; existingVolumeDataPolicy
 *   none, full or incremental.
 *
 * What exists already: by default Velero skips an object that exists (a
 * warning "could not restore, ... already exists"), merges ServiceAccounts,
 * and with update patches it to match the backup. A namespace mapped to
 * a new name gets its PersistentVolumes renamed when the old ones exist.
 * A volume restored from a snapshot is populated when a pod first mounts
 * its claim (WaitForFirstConsumer): the Restore completes before.
 */

import { resourceRows } from './artifacts';
import { prune } from './backupSpec';
import { timestampedName } from './names';
import { Backup, BackupStorageLocation, LABELS, Restore, Schedule } from './types';

export const NON_RESTORABLE = [
  'nodes',
  'events',
  'events.events.k8s.io',
  'backups.velero.io',
  'restores.velero.io',
  'resticrepositories.velero.io',
  'csinodes.storage.k8s.io',
  'volumeattachments.storage.k8s.io',
  'backuprepositories.velero.io',
];

export type RestoreWhat =
  | { kind: 'all' }
  | { kind: 'namespaces'; namespaces: string[] }
  | { kind: 'labels'; labels: Record<string, string>; namespaces: string[] };

export interface RestoreChoices {
  /** The backup; or, with `schedule`, the newest completed backup of that schedule. */
  backup: string;
  schedule?: string;
  what: RestoreWhat;
  /** Source namespace → new name (only renamed ones). */
  mapping: Record<string, string>;
  existing: 'none' | 'update';
  /** Restore the volumes' data (restorePVs), else only their definitions. */
  volumes: boolean;
}

/** A Restore's name, as `velero restore create --from-backup` makes it: <backup>-<UTC timestamp>. */
export function restoreName(source: string, now: number): string {
  return timestampedName(source.slice(0, 238), now);
}

/** The simple path's Restore. Fields left to Velero's defaults stay out, but restorePVs and the policy are written. */
export function restoreFromChoices(c: RestoreChoices, opts: { name: string; namespace: string }): Restore {
  const spec: Restore['spec'] = c.schedule ? { scheduleName: c.schedule } : { backupName: c.backup };
  if (c.what.kind === 'namespaces') spec.includedNamespaces = [...c.what.namespaces];
  if (c.what.kind === 'labels') {
    if (c.what.namespaces.length) spec.includedNamespaces = [...c.what.namespaces];
    spec.labelSelector = { matchLabels: { ...c.what.labels } };
  }
  const mapping = Object.fromEntries(Object.entries(c.mapping).filter(([k, v]) => v && v !== k));
  if (Object.keys(mapping).length) spec.namespaceMapping = mapping;
  spec.existingResourcePolicy = c.existing;
  spec.restorePVs = c.volumes;
  return prune({ apiVersion: 'velero.io/v1', kind: 'Restore', metadata: { name: opts.name, namespace: opts.namespace }, spec }) as Restore;
}

/** "ns/name" items of a resource list, by namespace (cluster objects under ""). */
export function namespacesInList(list: Record<string, string[]>): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of resourceRows(list)) out.set(r.namespace, (out.get(r.namespace) ?? 0) + 1);
  return out;
}

/** Whether a glob-free list includes a namespace (Velero: empty or "*" = all). */
function includes(list: string[] | undefined, ns: string): boolean {
  if (!list?.length || list.includes('*')) return true;
  return list.some(p => (p.includes('*') ? new RegExp(`^${p.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`).test(ns) : p === ns));
}

export interface MapRow {
  source: string;
  target: string;
  /** Items of the backup in that namespace, when known. */
  items: number | null;
  /** Restored (not left out by the namespace filters). */
  restored: boolean;
  renamed: boolean;
  /** The target namespace exists in this cluster now. */
  exists: boolean;
}

/** The mapping: each source namespace of the backup, where it goes, and whether that place exists. */
export function mappingRows(sources: string[], counts: Map<string, number> | null, spec: Restore['spec'] | undefined, clusterNamespaces: string[]): MapRow[] {
  const map = spec?.namespaceMapping ?? {};
  return sources
    .filter(s => s !== '')
    .sort()
    .map(source => {
      const target = map[source] || source;
      const restored = includes(spec?.includedNamespaces, source) && !(spec?.excludedNamespaces ?? []).some(p => includes([p], source));
      return { source, target, items: counts?.get(source) ?? null, restored, renamed: target !== source, exists: clusterNamespaces.includes(target) };
    });
}

/** The source namespaces of a backup: from its resource list when read, else the names its spec lists (no wildcards). */
export function sourceNamespaces(backup: Backup | null | undefined, counts: Map<string, number> | null): { names: string[]; known: boolean } {
  if (counts) return { names: [...counts.keys()].filter(n => n !== ''), known: true };
  const inc = (backup?.spec?.includedNamespaces ?? []).filter(n => !n.includes('*'));
  return { names: inc, known: false };
}

export interface RestoreProblem {
  field: string;
  text: string;
}

const overlap = (a: string[] | undefined, b: string[] | undefined) => (a ?? []).filter(x => x !== '*' && (b ?? []).includes(x));

/** Problems Velero would refuse the restore for (FailedValidation), in words, with the field. */
export function restoreProblems(spec: Restore['spec'] | undefined, ctx: { backups: Backup[]; locations: BackupStorageLocation[]; schedules?: Schedule[] }): RestoreProblem[] {
  const s = spec ?? {};
  const out: RestoreProblem[] = [];
  if (!!s.backupName === !!s.scheduleName) out.push({ field: 'backupName', text: 'Choose a backup or a schedule (its newest completed backup), not both.' });
  const bad = (s.includedResources ?? []).filter(r => NON_RESTORABLE.includes(r));
  if (bad.length) out.push({ field: 'includedResources', text: `Velero never restores ${bad.join(', ')}.` });
  const res = overlap(s.includedResources, s.excludedResources);
  if (res.length) out.push({ field: 'excludedResources', text: `Resources both included and left out: ${res.join(', ')}.` });
  const nss = overlap(s.includedNamespaces, s.excludedNamespaces);
  if (nss.length) out.push({ field: 'excludedNamespaces', text: `Namespaces both included and left out: ${nss.join(', ')}.` });
  if (s.labelSelector && s.orLabelSelectors?.length) out.push({ field: 'orLabelSelectors', text: 'Use either one label selector or several "or" selectors, not both: Velero refuses both.' });
  if (s.existingResourcePolicy && !['none', 'update'].includes(s.existingResourcePolicy)) out.push({ field: 'existingResourcePolicy', text: 'Objects that exist: none (skip them) or update.' });
  if (s.existingVolumeDataPolicy && !['none', 'full', 'incremental'].includes(s.existingVolumeDataPolicy))
    out.push({ field: 'existingVolumeDataPolicy', text: 'Volumes that exist: none, full or incremental.' });
  const targets = Object.values(s.namespaceMapping ?? {});
  const dup = targets.filter((x, i) => targets.indexOf(x) !== i);
  if (dup.length) out.push({ field: 'namespaceMapping', text: `Two namespaces mapped to ${dup[0]}: their objects would collide.` });
  for (const [k, v] of Object.entries(s.namespaceMapping ?? {})) if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(v) || v.length > 63) out.push({ field: 'namespaceMapping', text: `The new name of ${k}, "${v}", is not a namespace name.` });
  let backup: Backup | undefined;
  if (s.scheduleName) {
    const mine = ctx.backups.filter(b => b.metadata.labels?.[LABELS.scheduleName] === s.scheduleName && b.status?.phase === 'Completed');
    if (!mine.length) out.push({ field: 'scheduleName', text: `${s.scheduleName} has no completed backup: Velero refuses the restore.` });
    backup = mine.sort((a, b) => (b.status?.startTimestamp ?? '').localeCompare(a.status?.startTimestamp ?? ''))[0];
  } else if (s.backupName) {
    backup = ctx.backups.find(b => b.metadata.name === s.backupName);
    if (!backup) out.push({ field: 'backupName', text: `There is no backup ${s.backupName}.` });
    else if (!['Completed', 'PartiallyFailed'].includes(backup.status?.phase ?? '')) out.push({ field: 'backupName', text: `${s.backupName} is ${backup.status?.phase ?? 'not finished'}: only a completed backup can be restored.` });
  }
  if (backup) {
    const loc = ctx.locations.find(l => l.metadata.name === backup!.spec?.storageLocation);
    if (loc?.status?.phase === 'Unavailable') out.push({ field: 'backupName', text: `Its location ${loc.metadata.name} is unavailable: Velero cannot read the backup.` });
  }
  return out;
}

/** The backup a restore reads (its spec's backup, else the newest completed of its schedule). */
export function restoreSource(spec: Restore['spec'] | undefined, backups: Backup[]): Backup | null {
  if (spec?.backupName) return backups.find(b => b.metadata.name === spec.backupName) ?? null;
  if (spec?.scheduleName)
    return (
      backups
        .filter(b => b.metadata.labels?.[LABELS.scheduleName] === spec.scheduleName && b.status?.phase === 'Completed')
        .sort((a, b) => (b.status?.startTimestamp ?? '').localeCompare(a.status?.startTimestamp ?? ''))[0] ?? null
    );
  return null;
}

/** The mapping in words: "wiki into wiki-restored", "every namespace in place". `sources`: the backup's namespaces, when known. */
/**
 * Whether a restore brings back the backup's cluster-scoped objects (CRDs,
 * cluster roles, storage classes), Velero 1.19 (docs resource-filtering.md):
 * includeClusterResources true, all; false, none; unset, all when it
 * restores every namespace, else only those an action pulls in (a claim's
 * volume).
 */
export function restoresClusterObjects(spec: Restore['spec'] | undefined): boolean {
  const ic = spec?.includeClusterResources;
  if (ic === true) return true;
  if (ic === false) return false;
  const inc = spec?.includedNamespaces ?? [];
  return (inc.length === 0 || inc.includes('*')) && !(spec?.excludedNamespaces ?? []).length;
}

export function mappingWords(spec: Restore['spec'] | undefined, sources?: string[]): string {
  const map = Object.entries(spec?.namespaceMapping ?? {});
  const inc = (spec?.includedNamespaces ?? []).filter(n => n !== '*');
  const scope = inc.length ? inc.join(', ') : sources?.length ? sources.join(', ') : 'every namespace';
  if (!map.length) return `${scope}, in place`;
  const restored = inc.length ? inc : sources;
  const rest = restored ? restored.filter(n => !map.some(([a]) => a === n)).length > 0 : true;
  return map.map(([a, b]) => `${a} into ${b}`).join(', ') + (rest ? `; ${inc.length ? 'the others' : 'the rest'} in place` : '');
}
