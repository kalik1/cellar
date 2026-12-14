/*
 * Coverage of the Locations screen (built): the location form
 * (src/views/locations/LocationForm.tsx) edits every field and every
 * config key of the AWS plugin (other providers' keys as key/value);
 * Make default, Replace credentials and Delete on the location page; the
 * snapshot location editor edits every VolumeSnapshotLocation field.
 */

import { cover, FieldCover } from './types';

const F = 'Location form';

export const BACKUP_STORAGE_LOCATION: FieldCover[] = [
  cover('spec.provider', 'locations', `${F}: provider`, 'edit', 'done'),
  cover('spec.objectStorage', 'locations', `${F}: Where, bucket, prefix, CA certificate (caCertRef, the old caCert shown when set)`, 'edit', 'done', true),
  cover('spec.config', 'locations', `${F}: every key of the AWS plugin v1.15.0, other keys as key/value`, 'edit', 'done', true),
  cover('spec.credential', 'locations', `${F}: credentials (written, never shown)`, 'edit', 'done', true),
  cover('spec.default', 'locations', 'Location page: Make default; location form: default', 'edit', 'done'),
  cover('spec.accessMode', 'locations', `${F}: read-only`, 'edit', 'done'),
  cover('spec.backupSyncPeriod', 'locations', `${F}: sync period`, 'edit', 'done'),
  cover('spec.validationFrequency', 'locations', `${F}: validation period`, 'edit', 'done'),
];

export const VOLUME_SNAPSHOT_LOCATION: FieldCover[] = [
  cover('spec.provider', 'locations', 'Snapshot locations: provider', 'edit', 'done'),
  cover('spec.config', 'locations', 'Snapshot locations: settings', 'edit', 'done', true),
  cover('spec.credential', 'locations', 'Snapshot locations: credentials', 'edit', 'done', true),
];
