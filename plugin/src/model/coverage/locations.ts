/* Coverage of the Locations screen: pending (agent B or C flips it). */

import { cover, FieldCover } from './types';

const F = 'Location form';

export const BACKUP_STORAGE_LOCATION: FieldCover[] = [
  cover('spec.provider', 'locations', `${F}: provider`, 'edit', 'pending'),
  cover('spec.objectStorage', 'locations', `${F}: bucket, prefix, CA certificate`, 'edit', 'pending', true),
  cover('spec.config', 'locations', `${F}: endpoint, region, path style, checksum`, 'edit', 'pending', true),
  cover('spec.credential', 'locations', `${F}: credentials (written, never shown)`, 'edit', 'pending', true),
  cover('spec.default', 'locations', 'Locations: make default', 'edit', 'pending'),
  cover('spec.accessMode', 'locations', `${F}: read-only`, 'edit', 'pending'),
  cover('spec.backupSyncPeriod', 'locations', `${F}: sync period`, 'edit', 'pending'),
  cover('spec.validationFrequency', 'locations', `${F}: validation period`, 'edit', 'pending'),
];

export const VOLUME_SNAPSHOT_LOCATION: FieldCover[] = [
  cover('spec.provider', 'locations', 'Snapshot locations: provider', 'edit', 'pending'),
  cover('spec.config', 'locations', 'Snapshot locations: settings', 'edit', 'pending', true),
  cover('spec.credential', 'locations', 'Snapshot locations: credentials', 'edit', 'pending', true),
];
