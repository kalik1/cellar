/* Coverage of the Repositories screen (built): the list and a repository's page (repositories/<name>). */

import { cover, FieldCover } from './types';

export const BACKUP_REPOSITORY: FieldCover[] = [
  cover('spec.volumeNamespace', 'repositories', 'Repository list', 'show', 'done'),
  cover('spec.backupStorageLocation', 'repositories', 'Repository list', 'show', 'done'),
  cover('spec.repositoryType', 'repositories', 'Repository list', 'show', 'done'),
  cover('spec.resticIdentifier', 'repositories', 'Repository page (Restic is gone in 1.19)', 'deprecated', 'done'),
  cover('spec.maintenanceFrequency', 'repositories', 'Repository page: maintenance', 'edit', 'done'),
  cover('spec.repositoryConfig', 'repositories', 'Repository page: settings', 'show', 'done', true),
];
