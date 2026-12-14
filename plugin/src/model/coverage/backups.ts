/*
 * Coverage of the Backups screens (built): every Backup spec field is in
 * the full form of "Create backup" (src/views/backups/BackupForm.tsx) and
 * on the backup's page; DeleteBackupRequest and DownloadRequest are what
 * "Delete backup" and the logs, results and contents create.
 * Schedule.spec.template reuses these entries (src/model/coverage.ts).
 */

import { cover, FieldCover } from './types';

const F = 'Create backup, full form';

export const BACKUP: FieldCover[] = [
  cover('spec.includedNamespaces', 'backups', `${F}: What to protect, namespaces`, 'edit', 'done', true),
  cover('spec.excludedNamespaces', 'backups', `${F}: What to protect, namespaces left out`, 'edit', 'done', true),
  cover('spec.labelSelector', 'backups', `${F}: What to protect, labels`, 'edit', 'done', true),
  cover('spec.orLabelSelectors', 'backups', `${F}: What to protect, labels (any of)`, 'edit', 'done', true),
  cover('spec.includedResources', 'backups', `${F}: Resources, old filters`, 'edit', 'done', true),
  cover('spec.excludedResources', 'backups', `${F}: Resources, old filters`, 'edit', 'done', true),
  cover('spec.includeClusterResources', 'backups', `${F}: Resources, old filters, cluster resources`, 'edit', 'done'),
  cover('spec.includedClusterScopedResources', 'backups', `${F}: Resources, scoped filters`, 'edit', 'done', true),
  cover('spec.excludedClusterScopedResources', 'backups', `${F}: Resources, scoped filters`, 'edit', 'done', true),
  cover('spec.includedNamespaceScopedResources', 'backups', `${F}: Resources, scoped filters`, 'edit', 'done', true),
  cover('spec.excludedNamespaceScopedResources', 'backups', `${F}: Resources, scoped filters`, 'edit', 'done', true),
  cover('spec.orderedResources', 'backups', `${F}: Advanced, order of resources`, 'edit', 'done', true),
  cover('spec.snapshotVolumes', 'backups', `${F}: Volumes, method`, 'edit', 'done'),
  cover('spec.snapshotMoveData', 'backups', `${F}: Volumes, method`, 'edit', 'done'),
  cover('spec.defaultVolumesToFsBackup', 'backups', `${F}: Volumes, method`, 'edit', 'done'),
  cover('spec.defaultVolumesToRestic', 'backups', `${F}: Volumes (deprecated: shown when set)`, 'deprecated', 'done'),
  cover('spec.datamover', 'backups', `${F}: Volumes, data mover`, 'edit', 'done'),
  cover('spec.backupType', 'backups', `${F}: Volumes, full or incremental copy`, 'edit', 'done'),
  cover('spec.uploaderConfig', 'backups', `${F}: Volumes, parallel uploads`, 'edit', 'done', true),
  cover('spec.csiSnapshotTimeout', 'backups', `${F}: Volumes, snapshot timeout`, 'edit', 'done'),
  cover('spec.volumeGroupSnapshotLabelKey', 'backups', `${F}: Volumes, volume group label`, 'edit', 'done'),
  cover('spec.volumeSnapshotLocations', 'backups', `${F}: Volumes, snapshot locations`, 'edit', 'done', true),
  cover('spec.resourcePolicy', 'backups', `${F}: Volumes, volume policy`, 'edit', 'done', true),
  cover('spec.storageLocation', 'backups', `${F}: Where and how long`, 'edit', 'done'),
  cover('spec.ttl', 'backups', `${F}: Where and how long`, 'edit', 'done'),
  cover('spec.itemOperationTimeout', 'backups', `${F}: Advanced, volume data timeout`, 'edit', 'done'),
  cover('spec.hooks', 'backups', `${F}: Hooks; backup page, Hooks tab`, 'edit', 'done', true),
  cover('spec.metadata', 'backups', `${F}: Advanced, labels and annotations for backups made from a schedule`, 'edit', 'done', true),
];

export const DELETE_BACKUP_REQUEST: FieldCover[] = [cover('spec.backupName', 'backups', 'Backup page: Delete backup', 'edit', 'done')];

export const DOWNLOAD_REQUEST: FieldCover[] = [
  cover('spec.target', 'backups', 'Backup page: logs, warnings and errors, contents, item operations, volumes, download', 'edit', 'done', true),
];
