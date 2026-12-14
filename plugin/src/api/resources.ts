/*
 * Headlamp resource classes for the objects Cellar lists, and KINDS: the
 * API version, plural and scope of every kind Cellar reads or writes, for
 * paths and permissions (src/api/apply.ts). Views read plain JSON; writes
 * go through src/api/apply.ts (preview, server-side dry run, apply).
 */

import { KubeObject, KubeObjectInterface } from '@kinvolk/headlamp-plugin/lib/k8s/cluster';

type J = KubeObjectInterface & { spec?: any; status?: any };

/** API version, plural and scope of each kind Cellar reads or writes. */
export const KINDS = {
  Backup: { apiVersion: 'velero.io/v1', plural: 'backups', namespaced: true },
  Restore: { apiVersion: 'velero.io/v1', plural: 'restores', namespaced: true },
  Schedule: { apiVersion: 'velero.io/v1', plural: 'schedules', namespaced: true },
  BackupStorageLocation: { apiVersion: 'velero.io/v1', plural: 'backupstoragelocations', namespaced: true },
  VolumeSnapshotLocation: { apiVersion: 'velero.io/v1', plural: 'volumesnapshotlocations', namespaced: true },
  DeleteBackupRequest: { apiVersion: 'velero.io/v1', plural: 'deletebackuprequests', namespaced: true },
  DownloadRequest: { apiVersion: 'velero.io/v1', plural: 'downloadrequests', namespaced: true },
  ServerStatusRequest: { apiVersion: 'velero.io/v1', plural: 'serverstatusrequests', namespaced: true },
  PodVolumeBackup: { apiVersion: 'velero.io/v1', plural: 'podvolumebackups', namespaced: true },
  PodVolumeRestore: { apiVersion: 'velero.io/v1', plural: 'podvolumerestores', namespaced: true },
  BackupRepository: { apiVersion: 'velero.io/v1', plural: 'backuprepositories', namespaced: true },
  DataUpload: { apiVersion: 'velero.io/v2alpha1', plural: 'datauploads', namespaced: true },
  DataDownload: { apiVersion: 'velero.io/v2alpha1', plural: 'datadownloads', namespaced: true },
  Secret: { apiVersion: 'v1', plural: 'secrets', namespaced: true },
  ConfigMap: { apiVersion: 'v1', plural: 'configmaps', namespaced: true },
  Namespace: { apiVersion: 'v1', plural: 'namespaces', namespaced: false },
  PersistentVolumeClaim: { apiVersion: 'v1', plural: 'persistentvolumeclaims', namespaced: true },
  DaemonSet: { apiVersion: 'apps/v1', plural: 'daemonsets', namespaced: true },
  Deployment: { apiVersion: 'apps/v1', plural: 'deployments', namespaced: true },
  StorageClass: { apiVersion: 'storage.k8s.io/v1', plural: 'storageclasses', namespaced: false },
  VolumeSnapshotClass: { apiVersion: 'snapshot.storage.k8s.io/v1', plural: 'volumesnapshotclasses', namespaced: false },
  VolumeSnapshot: { apiVersion: 'snapshot.storage.k8s.io/v1', plural: 'volumesnapshots', namespaced: true },
  VolumeSnapshotContent: { apiVersion: 'snapshot.storage.k8s.io/v1', plural: 'volumesnapshotcontents', namespaced: false },
} as const;

export type KindName = keyof typeof KINDS;

/** The API group of a kind ('' for core). */
export function groupOf(kind: KindName): string {
  const v = KINDS[kind].apiVersion;
  return v.includes('/') ? v.split('/')[0] : '';
}

function cls(kind: KindName, apiName: string, apiVersion: string, isNamespaced: boolean) {
  return class extends KubeObject<J> {
    static kind = kind;
    static apiName = apiName;
    static apiVersion = apiVersion;
    static isNamespaced = isNamespaced;
  };
}

function of(kind: KindName) {
  const k = KINDS[kind];
  return cls(kind, k.plural, k.apiVersion, k.namespaced);
}

export const Backup = of('Backup');
export const Restore = of('Restore');
export const Schedule = of('Schedule');
export const BackupStorageLocation = of('BackupStorageLocation');
export const VolumeSnapshotLocation = of('VolumeSnapshotLocation');
export const DeleteBackupRequest = of('DeleteBackupRequest');
export const PodVolumeBackup = of('PodVolumeBackup');
export const PodVolumeRestore = of('PodVolumeRestore');
export const BackupRepository = of('BackupRepository');
export const DataUpload = of('DataUpload');
export const DataDownload = of('DataDownload');
export const VolumeSnapshotClass = of('VolumeSnapshotClass');
export const VolumeSnapshotContent = of('VolumeSnapshotContent');

export class CSIDriver extends KubeObject<J> {
  static kind = 'CSIDriver';
  static apiName = 'csidrivers';
  static apiVersion = 'storage.k8s.io/v1';
  static isNamespaced = false;
}

/** Ingresses: a storage location whose endpoint this cluster serves is inside it. */
export class Ingress extends KubeObject<J> {
  static kind = 'Ingress';
  static apiName = 'ingresses';
  static apiVersion = 'networking.k8s.io/v1';
  static isNamespaced = true;
}

export class VirtualMachine extends KubeObject<J> {
  static kind = 'VirtualMachine';
  static apiName = 'virtualmachines';
  static apiVersion = 'kubevirt.io/v1';
  static isNamespaced = true;
}

/** Core v1 ConfigMap (Headlamp has one, but its class reads `data` through getters). */
export class ConfigMap extends KubeObject<J> {
  static kind = 'ConfigMap';
  static apiName = 'configmaps';
  static apiVersion = 'v1';
  static isNamespaced = true;
}
