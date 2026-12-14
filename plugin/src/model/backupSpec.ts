/*
 * Building Backups: from the simple flow's choices (what to protect, how
 * volumes are saved, where, how long), from a schedule ("back up now", as
 * `velero backup create --from-schedule` does), and the checks Velero
 * makes when its server picks a Backup up (pkg/controller/backup_controller.go
 * at v1.19.0), so the form says them before the backup fails validation.
 *
 * A server-side dry run only checks the CRD schema; these are Velero's own.
 */

import { parseGoDuration, toGoDuration } from './format';
import { timestampedName } from './names';
import { Backup, BackupSpec, BackupStorageLocation, LABELS, LabelSelector, Schedule } from './types';
import { Method, methodSpec } from './volumes';

export type What =
  | { kind: 'cluster' }
  | { kind: 'namespaces'; namespaces: string[] }
  | { kind: 'labels'; labels: Record<string, string>; namespaces: string[] };

export interface Choices {
  what: What;
  method: Method;
  location: string;
  /** How long to keep it (ms). */
  ttlMs: number;
}

export const KEEP_CHOICES: { ms: number; words: string }[] = [
  { ms: 86_400_000, words: '1 day' },
  { ms: 7 * 86_400_000, words: '7 days' },
  { ms: 30 * 86_400_000, words: '30 days' },
  { ms: 90 * 86_400_000, words: '90 days' },
  { ms: 365 * 86_400_000, words: '1 year' },
];

/** A Backup from the simple flow. Volume fields are written explicitly: left out, the server's defaults would decide. */
export function backupFromChoices(c: Choices, opts: { name: string; namespace: string }): Backup {
  const spec: BackupSpec = { ...methodSpec(c.method), storageLocation: c.location || undefined, ttl: toGoDuration(c.ttlMs) };
  if (c.what.kind === 'namespaces') spec.includedNamespaces = [...c.what.namespaces];
  if (c.what.kind === 'labels') {
    spec.includedNamespaces = c.what.namespaces.length ? [...c.what.namespaces] : ['*'];
    spec.labelSelector = { matchLabels: { ...c.what.labels } };
  }
  if (c.what.kind === 'cluster') spec.includedNamespaces = ['*'];
  return prune({ apiVersion: 'velero.io/v1', kind: 'Backup', metadata: { name: opts.name, namespace: opts.namespace }, spec }) as Backup;
}

/**
 * A Backup now from a schedule, as Velero's BackupBuilder.FromSchedule
 * (pkg/builder/backup_builder.go at v1.19.0, what the schedule controller
 * and `velero backup create --from-schedule` use): the template as spec;
 * labels from the template's metadata, else the schedule's own, plus
 * velero.io/schedule-name; annotations likewise (a schedule's
 * velero.io/csi-volumesnapshot-class_<driver> annotation reaches its
 * backups this way); the schedule as owner when asked; the resource policy
 * reference as kind configmap.
 */
export function backupFromSchedule(s: Schedule, now: number): Backup {
  const tpl = s.spec?.template ?? {};
  const labels = { ...((tpl.metadata?.labels ?? s.metadata.labels) ?? {}), [LABELS.scheduleName]: s.metadata.name };
  const annotations = tpl.metadata?.annotations ?? s.metadata.annotations;
  const meta: Backup['metadata'] = { name: timestampedName(s.metadata.name, now), namespace: s.metadata.namespace, labels, ...(annotations ? { annotations: { ...annotations } } : {}) };
  if (s.spec?.useOwnerReferencesInBackup && s.metadata.uid)
    meta.ownerReferences = [{ apiVersion: 'velero.io/v1', kind: 'Schedule', name: s.metadata.name, uid: s.metadata.uid, controller: true }];
  const spec: BackupSpec = JSON.parse(JSON.stringify(tpl));
  if (spec.resourcePolicy) spec.resourcePolicy = { kind: 'configmap', name: spec.resourcePolicy.name };
  return { apiVersion: 'velero.io/v1', kind: 'Backup', metadata: meta, spec };
}

/* ------------------------------------------------------------- editing */

/** A copy with `value` at the dotted `path` (undefined removes it); arrays and maps are replaced whole. */
export function setAt<T extends object>(obj: T, path: string, value: unknown): T {
  const keys = path.split('.');
  const root: any = JSON.parse(JSON.stringify(obj ?? {}));
  let node = root;
  for (const k of keys.slice(0, -1)) {
    if (node[k] === null || typeof node[k] !== 'object' || Array.isArray(node[k])) node[k] = {};
    node = node[k];
  }
  const last = keys[keys.length - 1];
  if (value === undefined) delete node[last];
  else node[last] = value;
  return root as T;
}

export function getAt(obj: unknown, path: string): any {
  let node: any = obj;
  for (const k of path.split('.')) {
    if (node === null || node === undefined) return undefined;
    node = node[k];
  }
  return node;
}

/** Without empty strings, empty arrays, empty maps, null and undefined (false and 0 stay). */
export function prune<T>(o: T): T {
  if (Array.isArray(o)) return o.map(prune).filter(v => v !== undefined) as unknown as T;
  if (o && typeof o === 'object') {
    const out: any = {};
    for (const [k, v] of Object.entries(o)) {
      const p = prune(v);
      if (p === undefined || p === null || p === '') continue;
      if (Array.isArray(p) && !p.length) continue;
      if (p && typeof p === 'object' && !Array.isArray(p) && !Object.keys(p).length) continue;
      out[k] = p;
    }
    return out;
  }
  return o;
}

/* ------------------------------------------------------------ validation */

/** Which resource filters a spec uses: the old ones and the scoped ones cannot be mixed (Velero refuses the backup). */
export function filterStyle(spec: BackupSpec | undefined): 'old' | 'scoped' | 'mixed' | 'none' {
  const old = spec?.includeClusterResources !== undefined && spec?.includeClusterResources !== null ? true : !!(spec?.includedResources?.length || spec?.excludedResources?.length);
  const scoped = !!(
    spec?.includedClusterScopedResources?.length ||
    spec?.excludedClusterScopedResources?.length ||
    spec?.includedNamespaceScopedResources?.length ||
    spec?.excludedNamespaceScopedResources?.length
  );
  return old && scoped ? 'mixed' : old ? 'old' : scoped ? 'scoped' : 'none';
}

const DURATIONS: [keyof BackupSpec, string][] = [
  ['ttl', 'How long to keep it'],
  ['csiSnapshotTimeout', 'Snapshot timeout'],
  ['itemOperationTimeout', 'Volume data timeout'],
];

function selectorProblem(s: LabelSelector | null | undefined, where: string): string | null {
  for (const e of s?.matchExpressions ?? []) {
    if (!e.key) return `${where}: a rule without a key.`;
    if (['In', 'NotIn'].includes(e.operator) && !(e.values ?? []).length) return `${where}: "${e.key} ${e.operator}" needs at least one value.`;
    if (['Exists', 'DoesNotExist'].includes(e.operator) && (e.values ?? []).length) return `${where}: "${e.key} ${e.operator}" takes no values.`;
  }
  return null;
}

/** Problems Velero would refuse the backup for (FailedValidation), in words, with the field. */
export function specProblems(spec: BackupSpec | undefined, ctx: { locations: BackupStorageLocation[]; snapshotLocations?: string[] }): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  const s = spec ?? {};
  if (s.labelSelector && s.orLabelSelectors?.length) out.push({ field: 'orLabelSelectors', text: 'Use either one label selector or several "or" selectors, not both: Velero refuses both.' });
  if (filterStyle(s) === 'mixed')
    out.push({ field: 'includedResources', text: 'The old resource filters (resources, cluster resources) cannot be mixed with the scoped ones: Velero refuses the backup.' });
  const inc = s.includedNamespaces ?? [];
  const both = inc.filter(n => n !== '*' && (s.excludedNamespaces ?? []).includes(n));
  if (both.length) out.push({ field: 'excludedNamespaces', text: `Namespaces both included and excluded: ${both.join(', ')}.` });
  const incRes = s.includedResources ?? [];
  const bothRes = incRes.filter(r => r !== '*' && (s.excludedResources ?? []).includes(r));
  if (bothRes.length) out.push({ field: 'excludedResources', text: `Resources both included and excluded: ${bothRes.join(', ')}.` });
  if (incRes.includes('*') && incRes.length > 1) out.push({ field: 'includedResources', text: '"*" already includes every resource: remove the others.' });
  for (const [k, label] of DURATIONS) {
    const v = s[k] as string | undefined;
    if (v && parseGoDuration(v) === null) out.push({ field: k, text: `${label}: "${v}" is not a duration (for example 720h, 30m, 1h30m).` });
  }
  const sel = selectorProblem(s.labelSelector, 'Label selector');
  if (sel) out.push({ field: 'labelSelector', text: sel });
  (s.orLabelSelectors ?? []).forEach((x, i) => {
    const p = selectorProblem(x, `"Or" selector ${i + 1}`);
    if (p) out.push({ field: 'orLabelSelectors', text: p });
  });
  if (s.storageLocation) {
    const l = ctx.locations.find(x => x.metadata.name === s.storageLocation);
    if (!l) out.push({ field: 'storageLocation', text: `There is no storage location ${s.storageLocation}.` });
    else {
      if ((l.spec?.accessMode ?? 'ReadWrite') === 'ReadOnly') out.push({ field: 'storageLocation', text: `${s.storageLocation} is read-only: Velero cannot write backups there.` });
      if (l.status?.phase === 'Unavailable') out.push({ field: 'storageLocation', text: `${s.storageLocation} is unavailable: Velero refuses backups to it until it is reachable.` });
    }
  } else if (!ctx.locations.some(l => l.spec?.default)) out.push({ field: 'storageLocation', text: 'No default storage location: choose one.' });
  for (const v of s.volumeSnapshotLocations ?? [])
    if (ctx.snapshotLocations && !ctx.snapshotLocations.includes(v)) out.push({ field: 'volumeSnapshotLocations', text: `There is no volume snapshot location ${v}.` });
  for (const p of [s.uploaderConfig?.parallelFilesUpload, s.uploaderConfig?.parallelBlocksUpload])
    if (p !== undefined && (!Number.isInteger(p) || p < 1)) out.push({ field: 'uploaderConfig', text: 'Parallel uploads must be a whole number, 1 or more.' });
  return out;
}
