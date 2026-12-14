/* Coverage of the Repositories screen: pending (agent B or C flips it). */

import { cover, FieldCover } from './types';

export const BACKUP_REPOSITORY: FieldCover[] = [
  cover('spec.volumeNamespace', 'repositories', 'Repository list', 'show', 'pending'),
  cover('spec.backupStorageLocation', 'repositories', 'Repository list', 'show', 'pending'),
  cover('spec.repositoryType', 'repositories', 'Repository list', 'show', 'pending'),
  cover('spec.resticIdentifier', 'repositories', 'Repository page (Restic is gone in 1.19)', 'deprecated', 'pending'),
  cover('spec.maintenanceFrequency', 'repositories', 'Repository page: maintenance', 'edit', 'pending'),
  cover('spec.repositoryConfig', 'repositories', 'Repository page: settings', 'show', 'pending', true),
];
