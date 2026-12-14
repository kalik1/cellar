/*
 * Coverage (spec §4.1): every spec field of every Velero v1.19.0 kind,
 * mapped to the screen that shows and edits it. The test
 * (coverage.test.ts) reads the vendored CRDs (test/crds/v1.19.0) and fails
 * on a field no entry covers, and on an entry the CRDs do not have.
 *
 * One table per owning screen, in src/model/coverage/<area>.ts, so each
 * screen's builder edits only its own file. Schedule.spec.template takes
 * the Backup entries, moved under spec.template and owned by Schedules.
 */

import { BACKUP, DELETE_BACKUP_REQUEST, DOWNLOAD_REQUEST } from './coverage/backups';
import { BACKUP_STORAGE_LOCATION, VOLUME_SNAPSHOT_LOCATION } from './coverage/locations';
import { DATA_DOWNLOAD, DATA_UPLOAD, POD_VOLUME_BACKUP, POD_VOLUME_RESTORE } from './coverage/movement';
import { BACKUP_REPOSITORY } from './coverage/repositories';
import { RESTORE } from './coverage/restores';
import { SCHEDULE_OWN, SCHEDULE_TEMPLATE_STATUS } from './coverage/schedules';
import { SERVER_STATUS_REQUEST } from './coverage/server';
import { FieldCover } from './coverage/types';

export type { FieldCover } from './coverage/types';
export { CONFIGMAP_KEYS } from './coverage/configmaps';

const template: FieldCover[] = BACKUP.map(e => ({
  ...e,
  path: e.path.replace(/^spec\./, 'spec.template.'),
  view: 'schedules',
  where: `Schedule form: ${e.where.replace(/^Create backup, full form: /, '')}`,
  status: SCHEDULE_TEMPLATE_STATUS,
}));

/** Kind → its entries. */
export const COVERAGE: Record<string, FieldCover[]> = {
  Backup: BACKUP,
  Schedule: [...SCHEDULE_OWN, ...template],
  Restore: RESTORE,
  BackupStorageLocation: BACKUP_STORAGE_LOCATION,
  VolumeSnapshotLocation: VOLUME_SNAPSHOT_LOCATION,
  DeleteBackupRequest: DELETE_BACKUP_REQUEST,
  DownloadRequest: DOWNLOAD_REQUEST,
  ServerStatusRequest: SERVER_STATUS_REQUEST,
  PodVolumeBackup: POD_VOLUME_BACKUP,
  PodVolumeRestore: POD_VOLUME_RESTORE,
  BackupRepository: BACKUP_REPOSITORY,
  DataUpload: DATA_UPLOAD,
  DataDownload: DATA_DOWNLOAD,
};

/** The entry covering a field path, if any (exact, or an ancestor with subtree). */
export function coverOf(kind: string, path: string): FieldCover | undefined {
  const entries = COVERAGE[kind] ?? [];
  return (
    entries.find(e => e.path === path) ??
    entries.find(e => e.path !== path && path.startsWith(e.path) && /^[.[{]/.test(path.slice(e.path.length)) && e.subtree)
  );
}

/** Fields still pending, by view (for the handoff and the Server screen). */
export function pendingByView(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const list of Object.values(COVERAGE)) for (const e of list) if (e.status === 'pending') out[e.view] = (out[e.view] ?? 0) + 1;
  return out;
}
