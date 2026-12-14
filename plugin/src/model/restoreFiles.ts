/*
 * What a restore's files say, from either way of reading them (ADR-0001):
 * the files Velero keeps in the storage location (RestoreResourceList,
 * RestoreVolumeInfo, RestoreItemOperations) or `velero restore describe
 * --details -o json` in the server pod, whose keys differ (checked on the
 * dev cluster, Velero 1.19.0: resourceList, csiSnapshotRestores,
 * podVolumeRestores, restoreItemOperations).
 *
 * A volume restored from a CSI snapshot is created from the snapshot when
 * a pod first mounts its claim (WaitForFirstConsumer): the files say how
 * each volume was restored, not that its data is there.
 */

export type Outcome = 'created' | 'updated' | 'skipped' | 'failed' | 'unknown';

export interface RestoredItem {
  gvk: string;
  kind: string;
  namespace: string;
  name: string;
  outcome: Outcome;
}

/** The restore's resource list, each item with what Velero did to it ("wiki/wiki(skipped)"). */
export function restoredItems(json: any): RestoredItem[] {
  const src = json?.resourceList ?? json?.status?.resourceList ?? json;
  if (!src || typeof src !== 'object' || Array.isArray(src)) return [];
  const out: RestoredItem[] = [];
  for (const [gvk, list] of Object.entries(src)) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const m = /^(.*?)(?:\((\w+)\))?$/.exec(String(raw)) ?? [];
      const id = m[1] ?? String(raw);
      const o = (m[2] ?? '').toLowerCase();
      const slash = id.indexOf('/');
      out.push({
        gvk,
        kind: gvk.split('/').pop() ?? gvk,
        namespace: slash >= 0 ? id.slice(0, slash) : '',
        name: slash >= 0 ? id.slice(slash + 1) : id,
        outcome: (['created', 'updated', 'skipped', 'failed'].includes(o) ? o : 'unknown') as Outcome,
      });
    }
  }
  return out;
}

/** Per target namespace: how many items Velero created, updated, skipped, failed. */
export function outcomesByNamespace(items: RestoredItem[]): Map<string, Record<Outcome, number>> {
  const out = new Map<string, Record<Outcome, number>>();
  for (const i of items) {
    const c = out.get(i.namespace) ?? { created: 0, updated: 0, skipped: 0, failed: 0, unknown: 0 };
    c[i.outcome]++;
    out.set(i.namespace, c);
  }
  return out;
}

export type RestoreHow = 'snapshot' | 'data-mover' | 'file-copy' | 'native' | 'unknown';

export interface RestoredVolume {
  namespace: string;
  pvc: string;
  how: RestoreHow;
  bytes?: number;
  /** The data mover's or the file copy's phase, when there is one. */
  phase?: string;
  detail?: string;
}

/** The volumes a restore brought back and how, from the RestoreVolumeInfo file or describe's JSON. */
export function restoredVolumes(json: any): RestoredVolume[] {
  if (Array.isArray(json))
    return json.map((v: any): RestoredVolume => {
      const how: RestoreHow =
        v.restoreMethod === 'PodVolumeRestore' ? 'file-copy' : v.restoreMethod === 'NativeSnapshot' ? 'native' : v.restoreMethod === 'CSISnapshot' ? (v.snapshotDataMoved ? 'data-mover' : 'snapshot') : 'unknown';
      return {
        namespace: v.pvcNamespace ?? '',
        pvc: v.pvcName ?? v.pvrInfo?.volumeName ?? '',
        how,
        bytes: v.snapshotDataMovementInfo?.size ?? v.pvrInfo?.size ?? v.csiSnapshotInfo?.size,
        phase: v.snapshotDataMovementInfo?.phase ?? v.pvrInfo?.phase,
        detail: how === 'snapshot' ? v.csiSnapshotInfo?.driver : how === 'data-mover' ? v.snapshotDataMovementInfo?.dataMover : how === 'file-copy' ? v.pvrInfo?.podName : undefined,
      };
    });
  const out: RestoredVolume[] = [];
  const csi = json?.csiSnapshotRestores;
  if (csi && typeof csi === 'object')
    for (const [key, v] of Object.entries<any>(csi)) {
      const [namespace, pvc] = key.includes('/') ? key.split('/') : ['', key];
      if (v?.dataMovement) out.push({ namespace, pvc, how: 'data-mover', bytes: v.dataMovement.size, detail: v.dataMovement.dataMover });
      else out.push({ namespace, pvc, how: 'snapshot', detail: v?.snapshot?.csiDriver });
    }
  const pvr = json?.podVolumeRestores;
  if (pvr && typeof pvr === 'object')
    for (const [phase, list] of Object.entries<any>(pvr)) {
      if (!Array.isArray(list)) continue;
      for (const entry of list)
        for (const [pod, text] of Object.entries<any>(entry ?? {})) {
          const [namespace, podName] = pod.split('/');
          const m = /^(\S+)(?: \(size: (\d+)\))?/.exec(String(text)) ?? [];
          out.push({ namespace, pvc: m[1] ?? String(text), how: 'file-copy', phase, bytes: m[2] ? Number(m[2]) : undefined, detail: podName });
        }
    }
  return out;
}

export interface RestoreOperation {
  id: string;
  resource: string;
  action: string;
  phase: string;
  done?: number;
  total?: number;
  units?: string;
  description?: string;
  error?: string;
}

/** The restore's item operations, from the file or describe's JSON. */
export function restoreOperations(json: any): RestoreOperation[] {
  if (Array.isArray(json))
    return json.map((o: any) => {
      const r = o.spec?.resourceIdentifier ?? {};
      return {
        id: o.spec?.operationID ?? '',
        resource: `${r.Resource ?? r.resource ?? ''} ${r.Namespace ?? r.namespace ? `${r.Namespace ?? r.namespace}/` : ''}${r.Name ?? r.name ?? ''}`.trim(),
        action: o.spec?.restoreItemAction ?? '',
        phase: o.status?.phase ?? '',
        done: o.status?.nCompleted,
        total: o.status?.nTotal,
        units: o.status?.operationUnits,
        description: o.status?.description,
        error: o.status?.error,
      };
    });
  const ops = json?.restoreItemOperations?.operations;
  if (!Array.isArray(ops)) return [];
  return ops.map((o: any) => ({
    id: o.operationID ?? '',
    resource: o.resource ?? '',
    action: o.restoreItemActionPlugin ?? '',
    phase: o.phase ?? '',
    done: o.progress?.completed,
    total: o.progress?.total,
    units: o.progress?.units,
    description: o.progressDescription,
    error: o.error,
  }));
}
