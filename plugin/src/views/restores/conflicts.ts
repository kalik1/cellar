/*
 * What a restore would find in place, before it runs: objects of the
 * backup that already exist where they would be restored (Velero skips
 * them, or patches them with existingResourcePolicy update), and storage
 * classes or CSI drivers the backup's volumes need that this cluster lacks.
 *
 * Objects are checked with one list per kind and target namespace (the
 * kinds from API discovery), at most 150 lists: a whole-cluster backup of
 * a small cluster needs about 110. Cluster-wide objects (CRDs, cluster
 * roles, storage classes) are checked too, one list per kind, on their own
 * budget of 30 lists, so they never push the namespaced checks out:
 * namespace mapping does not rename them, so they are the originals' own.
 * Not Namespaces (mapped) nor PersistentVolumes (Velero handles each
 * volume by itself). At most 6 requests are in flight, for every check
 * together, so the API server is not flooded. A check that is no longer
 * wanted (the wizard aborts it when the mapping changes) drops its queued
 * work before it takes a slot, and its lists in flight are aborted. Each
 * request in a slot has its own AbortSignal and 30 seconds: one that does
 * not answer frees its slot then and counts as "Not checked", so a hung
 * request never holds up a later check. What was not checked (refused, no
 * answer, or past a budget) is said, with how many kinds, and never claimed
 * absent.
 */

import { kget } from '../../api/client';
import { ResourceRow } from '../../model/artifacts';
import { Obj } from '../../model/types';

export interface ObjectConflict {
  gvk: string;
  kind: string;
  /** The target namespace; '' for a cluster-wide object. */
  namespace: string;
  names: string[];
}

export interface ConflictReport {
  conflicts: ObjectConflict[];
  checked: number;
  /** What was not checked, in words: kinds not served, lists refused, kinds past a budget. */
  unknown: string[];
  /** Target namespaces ('' for the cluster-wide objects) with a kind that was not checked: nothing is claimed absent there. */
  unchecked: string[];
  /** Kinds left out by the budgets: in target namespaces, and cluster-wide. */
  cut: { namespaced: number; clusterWide: number };
  /**
   * The existing target namespaces this check was for (the mapping it was started with): a report
   * says nothing about any other namespace, such as a new target while the next check runs.
   */
  targets: string[];
}

/** Lists Cellar makes at most: one per kind and target namespace; one per cluster-wide kind, on its own budget. */
export const MAX_LISTS = 150;
export const MAX_CLUSTER_LISTS = 30;
/** Requests (discovery and lists) in flight at most, for every check together. */
export const MAX_IN_FLIGHT = 6;
/** How long a request in a slot may take: then it is aborted, its slot freed, and what it was for is "Not checked". */
export const REQUEST_TIMEOUT_MS = 30_000;

let inFlight = 0;
const waiting: { take: (got: boolean) => void; signal?: AbortSignal }[] = [];

/** A slot was freed: hand it to the next waiter, or give it back. */
function release(): void {
  const next = waiting.shift();
  if (next) next.take(true);
  else inFlight--;
}

/**
 * Takes one of the MAX_IN_FLIGHT slots (one queue for the module, so every
 * check shares it); false when `signal` aborted first: the work is dropped
 * without a slot, at once (a waiter leaves the queue when its check is
 * aborted, so it never takes a slot a later check is waiting for).
 */
function takeSlot(signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  if (inFlight < MAX_IN_FLIGHT) {
    inFlight++;
    return Promise.resolve(true);
  }
  return new Promise<boolean>(resolve => {
    const w = {
      take: (got: boolean) => {
        signal?.removeEventListener('abort', drop);
        resolve(got);
      },
      signal,
    };
    const drop = () => {
      const i = waiting.indexOf(w);
      if (i >= 0) waiting.splice(i, 1);
      resolve(false);
    };
    signal?.addEventListener('abort', drop, { once: true });
    waiting.push(w);
  });
}

/** Runs `fn` in a slot; undefined when the check was aborted before it got one. */
async function inSlot<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T | undefined> {
  if (!(await takeSlot(signal))) return undefined;
  try {
    return await fn();
  } finally {
    release();
  }
}

/** A request that did not answer in REQUEST_TIMEOUT_MS. */
class NoAnswer extends Error {}
/** A request of a check that was aborted. */
class Dropped extends Error {}

/**
 * One GET with its own AbortSignal: aborted after REQUEST_TIMEOUT_MS
 * (rejects NoAnswer), or when `cancel` aborts (rejects Dropped). It settles
 * then even if the request itself never does, so its slot is freed.
 */
function bounded<T>(path: string, cancel?: AbortSignal): Promise<T> {
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onCancel: (() => void) | undefined;
  const stop = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctl.abort();
      reject(new NoAnswer());
    }, REQUEST_TIMEOUT_MS);
    onCancel = () => {
      ctl.abort();
      reject(new Dropped());
    };
    if (cancel?.aborted) onCancel();
    else cancel?.addEventListener('abort', onCancel, { once: true });
  });
  return Promise.race([kget<T>(path, undefined, { signal: ctl.signal }), stop]).finally(() => {
    clearTimeout(timer);
    if (onCancel) cancel?.removeEventListener('abort', onCancel);
  });
}

/** "apps/v1/Deployment" → its API path and the kind. */
function split(gvk: string): { gv: string; kind: string } {
  const i = gvk.lastIndexOf('/');
  return { gv: gvk.slice(0, i), kind: gvk.slice(i + 1) };
}

type Kinds = Map<string, { plural: string; namespaced: boolean }>;

const discovery = new Map<string, Promise<Kinds | null>>();

/**
 * The kinds a group version serves; null when discovery did not answer (not
 * cached: asked again next time). Shared by every check, so only its own
 * timeout aborts it, never a check that is replaced (its successor may be
 * waiting for the same answer).
 */
function kindsOf(gv: string): Promise<Kinds | null> {
  let p = discovery.get(gv);
  if (!p) {
    p = bounded<{ resources?: { name: string; kind: string; namespaced: boolean }[] }>(gv.includes('/') ? `/apis/${gv}` : `/api/${gv}`).then(
      r => new Map((r.resources ?? []).filter(x => !x.name.includes('/')).map(x => [x.kind, { plural: x.name, namespaced: x.namespaced }])),
      (e: { status?: number }) => {
        discovery.delete(gv);
        // 404: the group version is not served, so none of its objects can exist.
        return e?.status === 404 ? new Map() : null;
      }
    );
    discovery.set(gv, p);
  }
  return p;
}

const kinds = (n: number) => `${n} ${n === 1 ? 'kind' : 'kinds'}`;

/** Cluster-wide kinds the check leaves out: Namespaces are mapped, and Velero handles each PersistentVolume by itself (renamed, provisioned anew or skipped). */
const CLUSTER_SKIPPED = new Set(['v1/Namespace', 'v1/PersistentVolume']);

/**
 * Lists, per kind and target namespace, the backup's objects that exist.
 * `targetOf` maps a source namespace to where it is restored (null: not
 * restored). `clusterScoped`: also the backup's cluster-wide objects (off
 * when the restore leaves them out: includeClusterResources false).
 * `signal`: aborted when the check is no longer wanted; its queued work is
 * dropped and its lists in flight aborted (the report then is partial, and
 * not meant to be shown).
 */
export async function findObjectConflicts(
  rows: ResourceRow[],
  targetOf: (ns: string) => string | null,
  existingNamespaces: Set<string>,
  opts: { clusterScoped?: boolean; signal?: AbortSignal } = {}
): Promise<ConflictReport> {
  const signal = opts.signal;
  const groups = new Map<string, { gvk: string; namespace: string; names: Set<string> }>();
  // Every existing namespace the mapping restores into, also one the backup holds no namespaced object of
  // (only its Namespace object): the report answers for these, and only these.
  const targets = new Set<string>();
  const aim = (source: string) => {
    const t = targetOf(source);
    if (t && existingNamespaces.has(t)) targets.add(t);
  };
  for (const r of rows) {
    if (r.namespace) aim(r.namespace);
    else if (r.gvk === 'v1/Namespace') aim(r.name);
    if (!r.namespace) {
      if (!opts.clusterScoped || CLUSTER_SKIPPED.has(r.gvk)) continue;
      const k = `${r.gvk}|`;
      const g = groups.get(k) ?? { gvk: r.gvk, namespace: '', names: new Set<string>() };
      g.names.add(r.name);
      groups.set(k, g);
      continue;
    }
    const target = targetOf(r.namespace);
    if (!target || !existingNamespaces.has(target)) continue;
    const k = `${r.gvk}|${target}`;
    const g = groups.get(k) ?? { gvk: r.gvk, namespace: target, names: new Set<string>() };
    g.names.add(r.name);
    groups.set(k, g);
  }
  const all = [...groups.values()];
  const namespaced = all.filter(g => g.namespace);
  const clusterWide = all.filter(g => !g.namespace);
  const work = [...namespaced.slice(0, MAX_LISTS), ...clusterWide.slice(0, MAX_CLUSTER_LISTS)];
  const cutNs = namespaced.slice(MAX_LISTS);
  const cutCluster = clusterWide.slice(MAX_CLUSTER_LISTS);
  const report: ConflictReport = { conflicts: [], checked: 0, unknown: [], unchecked: [], cut: { namespaced: cutNs.length, clusterWide: cutCluster.length }, targets: [...targets].sort() };
  const unchecked = new Set<string>();
  if (cutNs.length) {
    const where = [...new Set(cutNs.map(g => g.namespace))].sort();
    where.forEach(n => unchecked.add(n));
    // One list per kind and namespace: say the kinds, and the lists when a kind is cut in several namespaces.
    const distinct = new Set(cutNs.map(g => g.gvk)).size;
    const lists = distinct === cutNs.length ? '' : ` (${cutNs.length} lists)`;
    report.unknown.push(`${kinds(distinct)} in ${where.join(', ')}${lists}: past the ${MAX_LISTS} lists Cellar makes in the target namespaces`);
  }
  if (cutCluster.length) {
    unchecked.add('');
    report.unknown.push(`${kinds(cutCluster.length)} cluster-wide: past the ${MAX_CLUSTER_LISTS} lists Cellar makes for them`);
  }
  await Promise.all(
    work.map(g =>
      inSlot(signal, async () => {
        const { gv, kind } = split(g.gvk);
        const served = await kindsOf(gv);
        if (signal?.aborted) return;
        if (!served) {
          unchecked.add(g.namespace);
          report.unknown.push(`${kind} ${g.namespace ? `in ${g.namespace}` : '(cluster-wide)'}: the cluster did not say whether it serves ${gv}`);
          return;
        }
        const info = served.get(kind);
        if (!info) {
          report.unknown.push(`${kind} (${gv}): not served by this cluster`);
          return;
        }
        if (!g.namespace && info.namespaced) return;
        const base = gv.includes('/') ? `/apis/${gv}` : `/api/${gv}`;
        const path = g.namespace ? `${base}/namespaces/${encodeURIComponent(g.namespace)}/${info.plural}` : `${base}/${info.plural}`;
        try {
          const list = await bounded<{ items?: Obj[] }>(path, signal);
          report.checked++;
          const found = (list.items ?? []).map(o => o.metadata.name).filter(n => g.names.has(n));
          if (found.length) report.conflicts.push({ gvk: g.gvk, kind, namespace: g.namespace, names: found.sort() });
        } catch (e) {
          if (e instanceof Dropped) return;
          const status = (e as { status?: number }).status;
          unchecked.add(g.namespace);
          const why = e instanceof NoAnswer ? `no answer in ${REQUEST_TIMEOUT_MS / 1000} s` : status === 403 ? 'your role cannot list them' : 'could not be listed';
          report.unknown.push(`${kind} ${g.namespace ? `in ${g.namespace}` : '(cluster-wide)'}: ${why}`);
        }
      })
    )
  );
  report.conflicts.sort((a, b) => a.namespace.localeCompare(b.namespace) || a.kind.localeCompare(b.kind));
  report.unchecked = [...unchecked].sort();
  return report;
}

/**
 * How many of the backup's objects exist in target namespace `ns`, as far
 * as Cellar checked: undefined (no claim) before the check, for a namespace
 * the check was not for (a report of an earlier mapping, while the next
 * check runs), and when none was found but some kind there was not checked.
 */
export function foundIn(report: ConflictReport | null, ns: string): number | undefined {
  if (!report || !report.targets.includes(ns)) return undefined;
  const n = report.conflicts.filter(c => c.namespace === ns).reduce((sum, c) => sum + c.names.length, 0);
  return n === 0 && report.unchecked.includes(ns) ? undefined : n;
}

/** The backup's cluster-wide objects that exist (what "Update them" with a mapping would patch), in words: never "none" for kinds not checked. */
export function clusterWideWords(report: ConflictReport | null): string {
  if (!report) return "Cellar could not check them: it has not read the backup's resource list.";
  const found = report.conflicts.filter(c => !c.namespace);
  const all = !report.unchecked.includes('');
  const here = found.length ? `Here: ${found.map(c => `${c.kind} ${c.names.slice(0, 4).join(', ')}${c.names.length > 4 ? ` and ${c.names.length - 4} more` : ''}`).join('; ')}.` : '';
  if (all) return here || 'None of them exists now.';
  return `${here ? `${here} ` : ''}Cellar could not check all of them (Not checked, below).`;
}

export interface StorageNeed {
  /** What the volume needs: a StorageClass by name, or any class of a CSI driver. */
  what: 'class' | 'driver';
  name: string;
  volumes: string[];
  present: boolean;
}

/** The CSI snapshots kept in the cluster's storage, with their driver, from the volume details file or describe's JSON. */
export function snapshotDrivers(json: any): { pvcNamespace: string; pvcName: string; driver: string }[] | null {
  if (Array.isArray(json))
    return json.filter(v => v?.csiSnapshotInfo?.driver && !v.snapshotDataMoved).map(v => ({ pvcNamespace: v.pvcNamespace, pvcName: v.pvcName, driver: v.csiSnapshotInfo.driver }));
  const csi = json?.status?.backupVolumes?.csiSnapshots;
  if (!csi || typeof csi !== 'object') return json ? [] : null;
  return Object.entries<any>(csi)
    .filter(([, v]) => v?.snapshot?.csiDriver && !v?.dataMovement)
    .map(([k, v]) => ({ pvcNamespace: k.split('/')[0], pvcName: k.split('/').slice(1).join('/'), driver: v.snapshot.csiDriver }));
}

/** Storage the backup's volumes need: classes named by its data mover uploads, drivers of its CSI snapshots. */
export function storageNeeds(dataUploads: Obj[], snapshots: { pvcNamespace: string; pvcName: string; driver: string }[] | null, storageClasses: Obj[]): StorageNeed[] {
  const classes = new Set(storageClasses.map(c => c.metadata.name));
  const provisioners = new Set(storageClasses.map(c => String((c as any).provisioner ?? '')));
  const byClass = new Map<string, string[]>();
  for (const du of dataUploads) {
    const sc = du.spec?.csiSnapshot?.storageClass;
    if (!sc) continue;
    byClass.set(sc, [...(byClass.get(sc) ?? []), `${du.spec?.sourceNamespace}/${du.spec?.sourcePVC}`]);
  }
  const byDriver = new Map<string, string[]>();
  for (const v of snapshots ?? []) byDriver.set(v.driver, [...(byDriver.get(v.driver) ?? []), `${v.pvcNamespace}/${v.pvcName}`]);
  return [
    ...[...byClass.entries()].map(([name, volumes]) => ({ what: 'class' as const, name, volumes, present: classes.has(name) })),
    ...[...byDriver.entries()].map(([name, volumes]) => ({ what: 'driver' as const, name, volumes, present: provisioners.has(name) })),
  ];
}
