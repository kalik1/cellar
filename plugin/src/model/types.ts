/*
 * The shapes Cellar works with: Kubernetes objects as plain JSON, and the
 * Velero v1.19.0 kinds (velero.io/v1 and velero.io/v2alpha1), typed from
 * the vendored CRDs (test/crds/v1.19.0). Loose where Velero is loose: every
 * field optional, unknown ones kept, so a newer Velero does not break the
 * views.
 */

export interface Meta {
  name: string;
  generateName?: string;
  namespace?: string;
  uid?: string;
  resourceVersion?: string;
  creationTimestamp?: string;
  deletionTimestamp?: string;
  labels?: Record<string, string>;
  annotations?: Record<string, string>;
  ownerReferences?: { kind: string; name: string; uid?: string; apiVersion?: string; controller?: boolean }[];
  generation?: number;
  finalizers?: string[];
  /** Who wrote which field (src/model/ownership.ts). */
  managedFields?: ManagedFieldsEntry[];
}

/** One writer's fields, as the API server records them (FieldsV1 tree). */
export interface ManagedFieldsEntry {
  manager?: string;
  operation?: string;
  apiVersion?: string;
  fieldsType?: string;
  fieldsV1?: Record<string, unknown>;
  subresource?: string;
  time?: string;
}

/** A Kubernetes object as plain JSON. */
export interface Obj {
  apiVersion?: string;
  kind?: string;
  metadata: Meta;
  spec?: any;
  status?: any;
  [k: string]: any;
}

/* ------------------------------------------------------------ selectors */

export interface LabelSelectorRequirement {
  key: string;
  operator: 'In' | 'NotIn' | 'Exists' | 'DoesNotExist' | string;
  values?: string[];
}

export interface LabelSelector {
  matchLabels?: Record<string, string>;
  matchExpressions?: LabelSelectorRequirement[];
}

/** A reference to a ConfigMap (resource policies, resource modifiers). */
export interface TypedLocalRef {
  apiGroup?: string;
  kind: string;
  name: string;
}

/* ----------------------------------------------------------------- hooks */

export interface ExecHook {
  container?: string;
  command: string[];
  onError?: 'Continue' | 'Fail' | string;
  timeout?: string;
}

export interface BackupResourceHookSpec {
  name: string;
  includedNamespaces?: string[];
  excludedNamespaces?: string[];
  includedResources?: string[];
  excludedResources?: string[];
  labelSelector?: LabelSelector;
  pre?: { exec: ExecHook }[];
  post?: { exec: ExecHook }[];
}

/* ---------------------------------------------------------------- Backup */

export type BackupPhase =
  | 'New'
  | 'Queued'
  | 'ReadyToStart'
  | 'FailedValidation'
  | 'InProgress'
  | 'WaitingForPluginOperations'
  | 'WaitingForPluginOperationsPartiallyFailed'
  | 'Finalizing'
  | 'FinalizingPartiallyFailed'
  | 'Completed'
  | 'PartiallyFailed'
  | 'Failed'
  | 'Deleting';

export interface BackupSpec {
  metadata?: { labels?: Record<string, string>; annotations?: Record<string, string> };
  includedNamespaces?: string[];
  excludedNamespaces?: string[];
  /** Old-style resource filters (cannot be mixed with the scoped ones). */
  includedResources?: string[];
  excludedResources?: string[];
  includeClusterResources?: boolean | null;
  /** New-style (scoped) resource filters. */
  includedClusterScopedResources?: string[];
  excludedClusterScopedResources?: string[];
  includedNamespaceScopedResources?: string[];
  excludedNamespaceScopedResources?: string[];
  labelSelector?: LabelSelector | null;
  orLabelSelectors?: LabelSelector[] | null;
  snapshotVolumes?: boolean | null;
  ttl?: string;
  storageLocation?: string;
  volumeSnapshotLocations?: string[];
  hooks?: { resources?: BackupResourceHookSpec[] };
  /** Deprecated (Restic); remapped to defaultVolumesToFsBackup by the server. */
  defaultVolumesToRestic?: boolean | null;
  defaultVolumesToFsBackup?: boolean | null;
  orderedResources?: Record<string, string>;
  csiSnapshotTimeout?: string;
  itemOperationTimeout?: string;
  resourcePolicy?: TypedLocalRef | null;
  snapshotMoveData?: boolean | null;
  datamover?: string;
  uploaderConfig?: { parallelFilesUpload?: number; parallelBlocksUpload?: number };
  volumeGroupSnapshotLabelKey?: string;
  backupType?: 'Full' | 'Incremental' | string;
}

export interface BackupStatus {
  version?: number;
  formatVersion?: string;
  expiration?: string;
  phase?: BackupPhase | string;
  queuePosition?: number;
  validationErrors?: string[];
  startTimestamp?: string;
  completionTimestamp?: string;
  volumeSnapshotsAttempted?: number;
  volumeSnapshotsCompleted?: number;
  failureReason?: string;
  warnings?: number;
  errors?: number;
  progress?: { totalItems?: number; itemsBackedUp?: number };
  csiVolumeSnapshotsAttempted?: number;
  csiVolumeSnapshotsCompleted?: number;
  backupItemOperationsAttempted?: number;
  backupItemOperationsCompleted?: number;
  backupItemOperationsFailed?: number;
  hookStatus?: { hooksAttempted?: number; hooksFailed?: number };
}

export interface Backup extends Obj {
  spec?: BackupSpec;
  status?: BackupStatus;
}

/* --------------------------------------------------------------- Restore */

export type RestorePhase =
  | 'New'
  | 'FailedValidation'
  | 'InProgress'
  | 'WaitingForPluginOperations'
  | 'WaitingForPluginOperationsPartiallyFailed'
  | 'Finalizing'
  | 'FinalizingPartiallyFailed'
  | 'Completed'
  | 'PartiallyFailed'
  | 'Failed';

export interface Restore extends Obj {
  spec?: {
    backupName?: string;
    scheduleName?: string;
    includedNamespaces?: string[];
    excludedNamespaces?: string[];
    includedResources?: string[];
    excludedResources?: string[];
    namespaceMapping?: Record<string, string>;
    labelSelector?: LabelSelector | null;
    orLabelSelectors?: LabelSelector[] | null;
    restorePVs?: boolean | null;
    restoreStatus?: { includedResources?: string[]; excludedResources?: string[] };
    preserveNodePorts?: boolean | null;
    includeClusterResources?: boolean | null;
    hooks?: { resources?: any[] };
    existingResourcePolicy?: 'none' | 'update' | string;
    existingVolumeDataPolicy?: string;
    allowExistingVolumeMismatch?: boolean;
    itemOperationTimeout?: string;
    csiSnapshotTimeout?: string;
    resourceModifier?: TypedLocalRef | null;
    resourcePolicy?: TypedLocalRef | null;
    skipDefaultResourceModifier?: boolean;
    uploaderConfig?: { writeSparseFiles?: boolean; parallelFilesDownload?: number; deleteExtraFiles?: boolean };
    [k: string]: any;
  };
  status?: {
    phase?: RestorePhase | string;
    validationErrors?: string[];
    warnings?: number;
    errors?: number;
    failureReason?: string;
    startTimestamp?: string;
    completionTimestamp?: string;
    progress?: { totalItems?: number; itemsRestored?: number };
    restoreItemOperationsAttempted?: number;
    restoreItemOperationsCompleted?: number;
    restoreItemOperationsFailed?: number;
    hookStatus?: { hooksAttempted?: number; hooksFailed?: number };
  };
}

/* -------------------------------------------------------------- Schedule */

export interface Schedule extends Obj {
  spec?: {
    template?: BackupSpec;
    schedule?: string;
    useOwnerReferencesInBackup?: boolean;
    paused?: boolean;
    skipImmediately?: boolean | null;
  };
  status?: {
    phase?: 'New' | 'Enabled' | 'FailedValidation' | string;
    lastBackup?: string;
    lastSkipped?: string;
    validationErrors?: string[];
  };
}

/* ----------------------------------------------------- storage locations */

export interface BackupStorageLocation extends Obj {
  spec?: {
    provider?: string;
    objectStorage?: { bucket?: string; prefix?: string; caCert?: string; caCertRef?: { name: string; key: string; optional?: boolean } };
    config?: Record<string, string>;
    credential?: { name: string; key: string; optional?: boolean };
    default?: boolean;
    accessMode?: 'ReadOnly' | 'ReadWrite' | string;
    backupSyncPeriod?: string;
    validationFrequency?: string;
  };
  status?: {
    phase?: 'Available' | 'Unavailable' | string;
    message?: string;
    lastSyncedTime?: string;
    lastSyncedRevision?: string;
    lastValidationTime?: string;
    accessMode?: string;
  };
}

export interface VolumeSnapshotLocation extends Obj {
  spec?: { provider?: string; config?: Record<string, string>; credential?: { name: string; key: string; optional?: boolean } };
  status?: { phase?: 'Available' | 'Unavailable' | string };
}

/* -------------------------------------------------------------- requests */

export type DownloadTargetKind =
  | 'BackupLog'
  | 'BackupContents'
  | 'BackupVolumeSnapshots'
  | 'BackupItemOperations'
  | 'BackupResourceList'
  | 'BackupResults'
  | 'RestoreLog'
  | 'RestoreResults'
  | 'RestoreResourceList'
  | 'RestoreItemOperations'
  | 'CSIBackupVolumeSnapshots'
  | 'CSIBackupVolumeSnapshotContents'
  | 'BackupVolumeInfos'
  | 'RestoreVolumeInfo';

export interface DownloadRequest extends Obj {
  spec?: { target?: { kind: DownloadTargetKind; name: string } };
  status?: { phase?: 'New' | 'Processed' | 'Failed' | string; downloadURL?: string; expiration?: string; message?: string };
}

export interface DeleteBackupRequest extends Obj {
  spec?: { backupName?: string };
  status?: { phase?: 'New' | 'InProgress' | 'Processed' | string; errors?: string[] };
}

export interface ServerStatusRequest extends Obj {
  status?: {
    phase?: 'New' | 'Processed' | string;
    processedTimestamp?: string;
    serverVersion?: string;
    plugins?: { name: string; kind: string }[];
  };
}

/* ------------------------------------------------------- volume transfers */

export type TransferPhase = 'New' | 'Accepted' | 'Prepared' | 'InProgress' | 'Canceling' | 'Canceled' | 'Completed' | 'Failed';

export interface TransferStatus {
  phase?: TransferPhase | string;
  message?: string;
  startTimestamp?: string;
  completionTimestamp?: string;
  acceptedTimestamp?: string;
  progress?: { bytesDone?: number; totalBytes?: number };
  incrementalBytes?: number;
  node?: string;
  acceptedByNode?: string;
  snapshotID?: string;
  path?: string;
  sourceSize?: number;
  fallbackFull?: boolean;
  activities?: string[];
}

/** File copy of a pod volume (FSB). */
export interface PodVolumeBackup extends Obj {
  spec?: {
    node?: string;
    pod?: { kind?: string; namespace?: string; name?: string; uid?: string };
    volume?: string;
    backupStorageLocation?: string;
    repoIdentifier?: string;
    uploaderType?: string;
    tags?: Record<string, string>;
    parentSnapshot?: string;
    uploaderSettings?: Record<string, string>;
    cancel?: boolean;
  };
  status?: TransferStatus;
}

export interface PodVolumeRestore extends Obj {
  spec?: {
    pod?: { kind?: string; namespace?: string; name?: string; uid?: string };
    volume?: string;
    backupStorageLocation?: string;
    repoIdentifier?: string;
    uploaderType?: string;
    snapshotID?: string;
    sourceNamespace?: string;
    uploaderSettings?: Record<string, string>;
    cancel?: boolean;
    snapshotSize?: number;
    restoreType?: string;
  };
  status?: TransferStatus;
}

export interface CsiSnapshotSpec {
  volumeSnapshot?: string;
  volumeSnapshotNamespace?: string;
  storageClass?: string;
  snapshotClass?: string;
  driver?: string;
  cleanUp?: boolean;
}

/** Data movement of a CSI snapshot out of the cluster (velero.io/v2alpha1). */
export interface DataUpload extends Obj {
  spec?: {
    snapshotType?: string;
    csiSnapshot?: CsiSnapshotSpec;
    sourcePVC?: string;
    datamover?: string;
    dataMoverConfig?: Record<string, string>;
    backupStorageLocation?: string;
    sourceNamespace?: string;
    operationTimeout?: string;
    cancel?: boolean;
    parentSnapshot?: string;
    sourceFSType?: string;
  };
  status?: TransferStatus & { dataMoverResult?: Record<string, string>; nodeOS?: string };
}

export interface DataDownload extends Obj {
  spec?: {
    targetVolume?: { pvc?: string; pv?: string; namespace?: string; fsType?: string };
    backupStorageLocation?: string;
    datamover?: string;
    snapshotID?: string;
    sourceNamespace?: string;
    dataMoverConfig?: Record<string, string>;
    cancel?: boolean;
    operationTimeout?: string;
    nodeOS?: string;
    snapshotSize?: number;
    restoreType?: string;
    csiSnapshot?: CsiSnapshotSpec;
  };
  status?: TransferStatus;
}

export interface BackupRepository extends Obj {
  spec?: {
    volumeNamespace?: string;
    backupStorageLocation?: string;
    repositoryType?: string;
    resticIdentifier?: string;
    maintenanceFrequency?: string;
    repositoryConfig?: Record<string, string>;
  };
  status?: {
    phase?: 'New' | 'Ready' | 'NotReady' | string;
    message?: string;
    lastMaintenanceTime?: string;
    recentMaintenance?: { startTimestamp?: string; completeTimestamp?: string; result?: 'Succeeded' | 'Failed'; message?: string }[];
  };
}

/* ----------------------------------------------------- labels and names */

/** Labels and annotations Velero reads and writes (pkg/apis/velero/v1/labels_annotations.go at v1.19.0). */
export const LABELS = {
  backupName: 'velero.io/backup-name',
  backupUid: 'velero.io/backup-uid',
  scheduleName: 'velero.io/schedule-name',
  restoreName: 'velero.io/restore-name',
  storageLocation: 'velero.io/storage-location',
  pvcUid: 'velero.io/pvc-uid',
  /** On a VolumeSnapshotClass: Velero uses it for its driver. */
  snapshotClass: 'velero.io/csi-volumesnapshot-class',
  /** Set on backups the garbage collector could not delete. */
  gcFailure: 'velero.io/gc-failure',
  /** On a namespace or object: never backed up. */
  excludeFromBackup: 'velero.io/exclude-from-backup',
  /** PVCs of a volume group snapshot (default key). */
  volumeGroup: 'velero.io/volume-group',
} as const;

export const ANNOTATIONS = {
  /** On a pod: volumes to back up with file copy (opt-in). */
  fsBackupVolumes: 'backup.velero.io/backup-volumes',
  /** On a pod: volumes never backed up with file copy (opt-out mode). */
  fsBackupExcludes: 'backup.velero.io/backup-volumes-excludes',
  /** On a PVC: the VolumeSnapshotClass to use. */
  pvcSnapshotClass: 'velero.io/csi-volumesnapshot-class',
  /** On a Backup or Schedule: `<prefix>_<driver>` names the class for a driver. */
  backupSnapshotClassPrefix: 'velero.io/csi-volumesnapshot-class',
  /** On a VolumeSnapshotClass: the cluster's default for its driver. */
  defaultSnapshotClass: 'snapshot.storage.kubernetes.io/is-default-class',
} as const;
