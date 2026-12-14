/*
 * How a volume (a PVC) is saved by a backup, as Velero 1.19 decides, in
 * the methods people choose (DESIGN.md "Words"):
 *
 * - Snapshot and copy: a CSI snapshot, then the node agent copies it out
 *   to the storage location (snapshotMoveData). Needs the snapshot API,
 *   EnableCSI, a snapshot class for the volume's CSI driver, and node
 *   agents.
 * - Snapshot only: a CSI snapshot that stays in the storage system.
 * - File copy: the node agent copies the files from the pod that mounts
 *   the volume (file system backup). Needs node agents, a running pod
 *   mounting it, and a Filesystem volume (not Block).
 * - Skip: only the PVC's definition is saved.
 *
 * Per volume, file copy wins over snapshots (they are exclusive): the pod
 * annotation backup.velero.io/backup-volumes opts a volume in; with
 * defaultVolumesToFsBackup every volume is opted in unless listed in
 * backup.velero.io/backup-volumes-excludes.
 *
 * The snapshot class, in Velero's order (pkg/util/csi/volume_snapshot.go):
 * the PVC's annotation velero.io/csi-volumesnapshot-class; the backup's
 * annotation velero.io/csi-volumesnapshot-class_<driver>; the first class
 * of the driver labelled velero.io/csi-volumesnapshot-class; the first
 * class of the driver with the annotation
 * snapshot.storage.kubernetes.io/is-default-class (present, whatever its
 * value); the only class of the driver. Otherwise the snapshot fails.
 * (Volume policies can name a class too: the Volumes screen reads them.)
 */

import { ANNOTATIONS, LABELS, Obj } from './types';

export type Method = 'snapshot-and-copy' | 'snapshot' | 'file-copy' | 'skip';

export const METHOD_WORDS: Record<Method, string> = {
  'snapshot-and-copy': 'Snapshot and copy',
  snapshot: 'Snapshot only',
  'file-copy': 'File copy',
  skip: 'Skip',
};

export const METHOD_MEANING: Record<Method, string> = {
  'snapshot-and-copy': 'A snapshot of the volume, then a copy of it in the storage location. A real backup: it survives losing the cluster when the location is outside it.',
  snapshot: "A snapshot that stays in the cluster's storage. Fast and small, good against mistakes, but it is lost with the storage or the cluster.",
  'file-copy': 'The node agent copies the files from the pod that uses the volume. Works on volumes that cannot be snapshotted; the copy is not taken at one instant.',
  skip: "Volumes are not saved, only their definitions: a restore brings back empty volumes.",
};

/** The Backup fields a method sets. Explicit false values: an omitted field means the server's default. */
export function methodSpec(m: Method): { snapshotVolumes?: boolean; snapshotMoveData: boolean; defaultVolumesToFsBackup: boolean } {
  switch (m) {
    case 'snapshot-and-copy':
      return { snapshotVolumes: true, snapshotMoveData: true, defaultVolumesToFsBackup: false };
    case 'snapshot':
      return { snapshotVolumes: true, snapshotMoveData: false, defaultVolumesToFsBackup: false };
    case 'file-copy':
      return { snapshotMoveData: false, defaultVolumesToFsBackup: true };
    default:
      return { snapshotVolumes: false, snapshotMoveData: false, defaultVolumesToFsBackup: false };
  }
}

/** The method a Backup spec asks for (server defaults fill what it leaves out). */
export function methodOf(spec: { snapshotVolumes?: boolean | null; snapshotMoveData?: boolean | null; defaultVolumesToFsBackup?: boolean | null } | undefined, defaults: { snapshotMoveData: boolean; volumesToFsBackup: boolean }): Method {
  const fs = spec?.defaultVolumesToFsBackup ?? defaults.volumesToFsBackup;
  const move = spec?.snapshotMoveData ?? defaults.snapshotMoveData;
  if (fs) return 'file-copy';
  if (spec?.snapshotVolumes === false) return 'skip';
  return move ? 'snapshot-and-copy' : 'snapshot';
}

export interface VolumeWorld {
  pvs: Obj[];
  storageClasses: Obj[];
  snapshotClasses: Obj[];
  csiDrivers: Obj[];
  /** Pods that may mount the volume (its namespace); null when unknown. */
  pods: Obj[] | null;
  /** The snapshot API is served, EnableCSI is on, node agents run. */
  snapshotApi: boolean;
  csiFeature: boolean;
  nodeAgents: boolean;
  /** The backup's annotations (velero.io/csi-volumesnapshot-class_<driver>). */
  backupAnnotations?: Record<string, string>;
}

export interface VolumePlan {
  /** What Velero will do. */
  method: Method;
  /** It will work; when false, `problem` says why and `fix` what to do. */
  ready: boolean;
  driver?: string;
  snapshotClass?: string;
  /** How the class was chosen, in words. */
  classWhy?: string;
  problem?: string;
  fix?: string;
}

/** The CSI driver of a PVC: its PV's, else its StorageClass's provisioner when a CSIDriver of that name exists. */
export function csiDriverOf(pvc: Obj, w: Pick<VolumeWorld, 'pvs' | 'storageClasses' | 'csiDrivers'>): string | undefined {
  const pv = w.pvs.find(p => p.metadata.name === pvc.spec?.volumeName);
  if (pv?.spec?.csi?.driver) return pv.spec.csi.driver;
  if (pv && !pv.spec?.csi) return undefined;
  const sc = w.storageClasses.find(s => s.metadata.name === pvc.spec?.storageClassName);
  const prov: string | undefined = sc?.provisioner;
  return prov && w.csiDrivers.some(d => d.metadata.name === prov) ? prov : undefined;
}

/** The VolumeSnapshotClass Velero picks for a driver, and why; or the reason none is picked. */
export function snapshotClassFor(driver: string, pvc: Obj | null, classes: Obj[], backupAnnotations?: Record<string, string>): { name?: string; why: string } {
  const ofDriver = classes.filter(c => c.driver === driver);
  const named = (n: string | undefined) => (n ? ofDriver.find(c => c.metadata.name === n) : undefined);
  const fromPvc = named(pvc?.metadata?.annotations?.[ANNOTATIONS.pvcSnapshotClass]);
  if (fromPvc) return { name: fromPvc.metadata.name, why: 'named by the volume (annotation)' };
  const fromBackup = named(backupAnnotations?.[`${ANNOTATIONS.backupSnapshotClassPrefix}_${driver.toLowerCase()}`]);
  if (fromBackup) return { name: fromBackup.metadata.name, why: 'named by the backup (annotation)' };
  const labelled = ofDriver.find(c => c.metadata.labels && LABELS.snapshotClass in c.metadata.labels);
  if (labelled) return { name: labelled.metadata.name, why: 'marked for Velero' };
  const def = ofDriver.find(c => c.metadata.annotations && ANNOTATIONS.defaultSnapshotClass in c.metadata.annotations);
  if (def) return { name: def.metadata.name, why: "the driver's default class" };
  if (ofDriver.length === 1) return { name: ofDriver[0].metadata.name, why: 'the only class of the driver' };
  if (!ofDriver.length) return { why: `no snapshot class for the driver ${driver}` };
  return { why: `${ofDriver.length} snapshot classes for ${driver} and none marked for Velero` };
}

/** The volumes of `pvc`'s pods that use it ("data"), from running pods of its namespace. */
function podVolumesFor(pvc: Obj, pods: Obj[]): { pod: Obj; volume: string }[] {
  const out: { pod: Obj; volume: string }[] = [];
  for (const p of pods) {
    if (p.metadata.namespace !== pvc.metadata.namespace || p.status?.phase !== 'Running') continue;
    for (const v of p.spec?.volumes ?? []) if (v.persistentVolumeClaim?.claimName === pvc.metadata.name) out.push({ pod: p, volume: v.name });
  }
  return out;
}

const list = (s: string | undefined) => (s ?? '').split(',').map(x => x.trim()).filter(Boolean);

/** What a backup asking for `asked` does to this PVC, and whether it works. */
export function planVolume(pvc: Obj, asked: Method, w: VolumeWorld): VolumePlan {
  const users = w.pods ? podVolumesFor(pvc, w.pods) : null;
  // File copy, opted in per pod (annotation) or by default, unless excluded.
  const optedIn = users?.some(u => list(u.pod.metadata.annotations?.[ANNOTATIONS.fsBackupVolumes]).includes(u.volume)) ?? false;
  const excluded = users?.some(u => list(u.pod.metadata.annotations?.[ANNOTATIONS.fsBackupExcludes]).includes(u.volume)) ?? false;
  const fileCopy = optedIn || (asked === 'file-copy' && !excluded);
  if (fileCopy) {
    if (!w.nodeAgents) return { method: 'file-copy', ready: false, problem: 'No node agent runs: nothing can copy the files.', fix: 'Turn on the node agent of Velero.' };
    const pv = w.pvs.find(p => p.metadata.name === pvc.spec?.volumeName);
    if (pv?.spec?.hostPath)
      return { method: 'file-copy', ready: false, problem: 'A hostPath volume: Velero skips it in a file copy (the backup still completes, with a warning).', fix: 'Use a CSI StorageClass for it.' };
    if (pvc.spec?.volumeMode === 'Block') return { method: 'file-copy', ready: false, problem: 'A Block volume has no files to copy.', fix: 'Use Snapshot and copy for this volume.' };
    if (users && !users.length) return { method: 'file-copy', ready: false, problem: 'No running pod mounts it: file copy only sees mounted volumes.', fix: 'Start a pod that mounts it, or use a snapshot.' };
    return { method: 'file-copy', ready: true };
  }
  if (asked === 'skip' || asked === 'file-copy') return { method: asked === 'file-copy' ? 'snapshot' : 'skip', ready: asked === 'skip', problem: asked === 'file-copy' ? 'Excluded from file copy by its pod: Velero snapshots it instead.' : undefined };
  const driver = csiDriverOf(pvc, w);
  if (!driver) return { method: asked, ready: false, problem: 'Not a CSI volume: Velero cannot snapshot it.', fix: 'Use File copy for this volume.' };
  if (!w.snapshotApi) return { method: asked, ready: false, driver, problem: 'The cluster has no snapshot API (VolumeSnapshot).', fix: 'Install the snapshot controller and its CRDs, or use File copy.' };
  if (!w.csiFeature) return { method: asked, ready: false, driver, problem: 'Velero runs without the EnableCSI feature: it takes no CSI snapshots.', fix: 'Add EnableCSI to the server features.' };
  const cls = snapshotClassFor(driver, pvc, w.snapshotClasses, w.backupAnnotations);
  if (!cls.name) return { method: asked, ready: false, driver, problem: `No snapshot class Velero can use: ${cls.why}.`, fix: 'Mark a snapshot class of this driver for Velero (Volumes).' };
  if (asked === 'snapshot-and-copy' && !w.nodeAgents)
    return { method: asked, ready: false, driver, snapshotClass: cls.name, classWhy: cls.why, problem: 'No node agent runs: the snapshot would not be copied out.', fix: 'Turn on the node agent, or choose Snapshot only.' };
  return { method: asked, ready: true, driver, snapshotClass: cls.name, classWhy: cls.why };
}
