/*
 * What a backup (or a schedule's template) covers, by namespace: whole
 * namespaces, part of them (a label selector or resource filters pick
 * objects), or not at all. Velero 1.18+ takes wildcards in namespace
 * lists ("app-*"); a namespace labelled velero.io/exclude-from-backup=true
 * is never backed up.
 */

import { backupTime } from './runs';
import { Backup, BackupSpec, LABELS, Obj } from './types';

export type Coverage = 'all' | 'part' | 'none';

/** A Velero namespace pattern ("*", "app-*", "db-?", "[ab]*") as a RegExp. */
export function globRegExp(pattern: string): RegExp {
  let re = '';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') re += '.*';
    else if (ch === '?') re += '.';
    else if (ch === '[') {
      const end = pattern.indexOf(']', i + 1);
      if (end > i) {
        re += `[${pattern.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = end;
      } else re += '\\[';
    } else re += ch.replace(/[.+^${}()|\\/]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

export const matchesAny = (name: string, patterns: string[] | undefined) => (patterns ?? []).some(p => globRegExp(p).test(name));

/**
 * Resources Velero excludes from every backup by itself and writes into
 * the spec (backup_controller.go autoExclude…): they say nothing about what
 * the user picked.
 */
export const AUTO_EXCLUDED = ['volumesnapshots.snapshot.storage.k8s.io', 'volumesnapshotcontents.snapshot.storage.k8s.io'];

const userExcluded = (l?: string[]) => (l ?? []).filter(r => !AUTO_EXCLUDED.includes(r));

/** The spec picks objects inside namespaces (labels, resource filters), so a namespace is only partly saved. */
export function picksObjects(spec: BackupSpec | undefined): boolean {
  if (!spec) return false;
  const sel = spec.labelSelector;
  const hasSel = !!sel && (Object.keys(sel.matchLabels ?? {}).length > 0 || (sel.matchExpressions ?? []).length > 0);
  const hasOr = (spec.orLabelSelectors ?? []).length > 0;
  const nonStar = (l?: string[]) => (l ?? []).length > 0 && !(l ?? []).includes('*');
  const nsRes = nonStar(spec.includedResources) || nonStar(spec.includedNamespaceScopedResources);
  const excl = userExcluded(spec.excludedResources).length > 0 || userExcluded(spec.excludedNamespaceScopedResources).length > 0;
  return hasSel || hasOr || nsRes || excl;
}

/** How much of namespace `ns` the spec saves. `namespace` (the object) for its exclude label. */
export function coverage(spec: BackupSpec | undefined, ns: string, namespace?: Obj | null): Coverage {
  if (!spec) return 'none';
  if (namespace?.metadata?.labels?.[LABELS.excludeFromBackup] === 'true') return 'none';
  const inc = spec.includedNamespaces ?? [];
  const included = inc.length === 0 || matchesAny(ns, inc);
  if (!included || matchesAny(ns, spec.excludedNamespaces)) return 'none';
  return picksObjects(spec) ? 'part' : 'all';
}

/** Why Velero leaves an object out of every backup: the label velero.io/exclude-from-backup=true on it, or on its namespace. */
export function excludedBy(obj: Obj, nsObj?: Obj | null): 'object' | 'namespace' | null {
  if (obj.metadata.labels?.[LABELS.excludeFromBackup] === 'true') return 'object';
  if (obj.kind !== 'Namespace' && nsObj?.metadata?.labels?.[LABELS.excludeFromBackup] === 'true') return 'namespace';
  return null;
}

/**
 * Velero writes every namespace labelled velero.io/exclude-from-backup=true
 * into a new backup's spec.excludedNamespaces since 1.10.0 (PR #5178,
 * pkg/controller/backup_controller.go; not in 1.9.x). From that version a
 * backup's own spec says whether it left a labelled namespace out.
 */
export const LABELLED_NAMESPACES_RECORDED_SINCE: [number, number, number] = [1, 10, 0];

/**
 * Whether the Velero server records labelled namespaces in its backups'
 * specs: true from 1.10.0, false before, null when its version is unknown
 * (no tag read, or a tag that is no version: "latest", a digest). Only the
 * X.Y.Z core counts (1.10.0-rc.1 records them too).
 */
export function recordsLabelledNamespaces(version: string | undefined | null): boolean | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(version ?? '');
  if (!m) return null;
  const got = m.slice(1, 4).map(Number);
  for (let i = 0; i < 3; i++) if (got[i] !== LABELLED_NAMESPACES_RECORDED_SINCE[i]) return got[i] > LABELLED_NAMESPACES_RECORDED_SINCE[i];
  return true;
}

/**
 * When velero.io/exclude-from-backup was set on an object, from its
 * managedFields: the newest time of an entry that owns the label. Only
 * approximate: an entry's time moves whenever its manager changes any of
 * its fields, so the label may have been set earlier. Null without such an
 * entry, or without managedFields (Headlamp's lists drop them: read the
 * object itself).
 */
export function excludeLabelSince(obj?: Obj | null): number | null {
  let since: number | null = null;
  for (const e of obj?.metadata?.managedFields ?? []) {
    const owns = (e as any)?.fieldsV1?.['f:metadata']?.['f:labels']?.[`f:${LABELS.excludeFromBackup}`] !== undefined;
    const t = Date.parse((e as any)?.time ?? '');
    if (owns && !Number.isNaN(t) && (since === null || t > since)) since = t;
  }
  return since;
}

/**
 * How the backups of a namespace labelled now are judged. `recorded`
 * (recordsLabelledNamespaces): by each backup's own spec. Else (an older
 * or unknown Velero) conservatively: only a backup made before `since`
 * (excludeLabelSince, approximate) counts as holding it, and none when
 * that time is unknown.
 */
export interface LabelDating {
  recorded: boolean | null;
  since: number | null;
}

/** Whether backup `b` may count for a namespace labelled now (see LabelDating); without a dating, by its spec alone. */
export function countsDespiteLabel(b: Backup, dating?: LabelDating | null): boolean {
  if (!dating || dating.recorded === true) return true;
  return dating.since !== null && backupTime(b) < dating.since;
}

/** A backup made before the object (a namespace, a VM, a claim) existed cannot hold it, whatever its filters say. */
export function madeBefore(b: Backup, obj?: Obj | null): boolean {
  const born = Date.parse(obj?.metadata?.creationTimestamp ?? '');
  return !Number.isNaN(born) && backupTime(b) < born;
}

/**
 * How much of namespace `ns` a backup holds: what its spec covers, and
 * nothing when it was made before that namespace existed (a namespace made
 * again under an old name is not in the old backups).
 */
export function backupCoverage(b: Backup, ns: string, namespace?: Obj | null): Coverage {
  return madeBefore(b, namespace) ? 'none' : coverage(b.spec, ns, namespace);
}

/** The whole cluster: every namespace, nothing picked out. */
export function isWholeCluster(spec: BackupSpec | undefined): boolean {
  const inc = spec?.includedNamespaces ?? [];
  return (inc.length === 0 || inc.includes('*')) && (spec?.excludedNamespaces ?? []).length === 0 && !picksObjects(spec);
}

/** The spec without what Velero wrote into it by itself (the auto-excluded snapshot kinds), for showing what the user asked. */
export function userSpec<T extends BackupSpec | undefined>(spec: T): T {
  if (!spec) return spec;
  const out: any = { ...spec };
  for (const k of ['excludedResources', 'excludedNamespaceScopedResources', 'excludedClusterScopedResources'] as const) {
    if (!out[k]) continue;
    const left = userExcluded(out[k]);
    if (left.length) out[k] = left;
    else delete out[k];
  }
  return out;
}

/** The namespaces of `names` the spec covers (all or part). */
export function coveredNamespaces(spec: BackupSpec | undefined, names: string[], objs?: Map<string, Obj>): string[] {
  return names.filter(n => coverage(spec, n, objs?.get(n)) !== 'none');
}

/** What the spec covers, in words: "the whole cluster", "namespaces shop, wiki", "objects labelled app=db in shop". */
export function scopeWords(spec: BackupSpec | undefined): string {
  if (!spec) return 'nothing';
  const inc = spec.includedNamespaces ?? [];
  const all = inc.length === 0 || inc.includes('*');
  const exc = spec.excludedNamespaces ?? [];
  const where = all ? (exc.length ? `every namespace but ${exc.join(', ')}` : 'every namespace') : `${inc.length === 1 ? 'namespace' : 'namespaces'} ${inc.join(', ')}`;
  const sel = spec.labelSelector?.matchLabels;
  const labels = sel && Object.keys(sel).length ? Object.entries(sel).map(([k, v]) => `${k}=${v}`).join(', ') : '';
  const or = (spec.orLabelSelectors ?? []).map(s => Object.entries(s.matchLabels ?? {}).map(([k, v]) => `${k}=${v}`).join(', ')).filter(Boolean);
  if (labels) return `objects labelled ${labels} in ${where}`;
  if (or.length) return `objects labelled ${or.join(' or ')} in ${where}`;
  if (all && !exc.length && !picksObjects(spec)) return 'the whole cluster';
  return picksObjects(spec) ? `some objects of ${where}` : where;
}
