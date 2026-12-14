/*
 * What a restore would find in place, before it runs: objects of the
 * backup that already exist where they would be restored (Velero skips
 * them, or patches them with existingResourcePolicy update), and storage
 * classes or CSI drivers the backup's volumes need that this cluster lacks.
 *
 * Objects are checked with one list per kind and target namespace (the
 * kinds from API discovery), at most 40 lists; what could not be listed
 * is said, never assumed absent. Cluster-wide objects (CRDs, cluster roles,
 * storage classes) are checked too, one list per kind: namespace mapping
 * does not rename them, so they are the originals' own. Not Namespaces
 * (mapped) nor PersistentVolumes (Velero handles each volume by itself).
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
  /** Kinds or namespaces that could not be listed, in words. */
  unknown: string[];
  /** More lists were needed than Cellar makes. */
  truncated: boolean;
}

const MAX_LISTS = 40;

/** "apps/v1/Deployment" → its API path and the kind. */
function split(gvk: string): { gv: string; kind: string } {
  const i = gvk.lastIndexOf('/');
  return { gv: gvk.slice(0, i), kind: gvk.slice(i + 1) };
}

const discovery = new Map<string, Promise<Map<string, { plural: string; namespaced: boolean }>>>();

function kindsOf(gv: string): Promise<Map<string, { plural: string; namespaced: boolean }>> {
  let p = discovery.get(gv);
  if (!p) {
    p = kget<{ resources?: { name: string; kind: string; namespaced: boolean }[] }>(gv.includes('/') ? `/apis/${gv}` : `/api/${gv}`).then(
      r => new Map((r.resources ?? []).filter(x => !x.name.includes('/')).map(x => [x.kind, { plural: x.name, namespaced: x.namespaced }])),
      () => new Map()
    );
    discovery.set(gv, p);
  }
  return p;
}

/** Cluster-wide kinds the check leaves out: Namespaces are mapped, and Velero handles each PersistentVolume by itself (renamed, provisioned anew or skipped). */
const CLUSTER_SKIPPED = new Set(['v1/Namespace', 'v1/PersistentVolume']);

/**
 * Lists, per kind and target namespace, the backup's objects that exist.
 * `targetOf` maps a source namespace to where it is restored (null: not
 * restored). `clusterScoped`: also the backup's cluster-wide objects (off
 * when the restore leaves them out: includeClusterResources false).
 */
export async function findObjectConflicts(rows: ResourceRow[], targetOf: (ns: string) => string | null, existingNamespaces: Set<string>, opts: { clusterScoped?: boolean } = {}): Promise<ConflictReport> {
  const groups = new Map<string, { gvk: string; namespace: string; names: Set<string> }>();
  for (const r of rows) {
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
  const work = all.slice(0, MAX_LISTS);
  const report: ConflictReport = { conflicts: [], checked: 0, unknown: [], truncated: all.length > MAX_LISTS };
  await Promise.all(
    work.map(async g => {
      const { gv, kind } = split(g.gvk);
      const info = (await kindsOf(gv)).get(kind);
      if (!info) {
        report.unknown.push(`${kind} (${gv}): not served by this cluster`);
        return;
      }
      if (!g.namespace && info.namespaced) return;
      const base = gv.includes('/') ? `/apis/${gv}` : `/api/${gv}`;
      const path = g.namespace ? `${base}/namespaces/${encodeURIComponent(g.namespace)}/${info.plural}` : `${base}/${info.plural}`;
      try {
        const list = await kget<{ items?: Obj[] }>(path);
        report.checked++;
        const found = (list.items ?? []).map(o => o.metadata.name).filter(n => g.names.has(n));
        if (found.length) report.conflicts.push({ gvk: g.gvk, kind, namespace: g.namespace, names: found.sort() });
      } catch (e) {
        const status = (e as { status?: number }).status;
        report.unknown.push(`${kind} ${g.namespace ? `in ${g.namespace}` : '(cluster-wide)'}: ${status === 403 ? 'your role cannot list them' : 'could not be listed'}`);
      }
    })
  );
  report.conflicts.sort((a, b) => a.namespace.localeCompare(b.namespace) || a.kind.localeCompare(b.kind));
  return report;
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
