/*
 * Backup repositories (Kopia) and their maintenance. Pending: replace this
 * file; keep the default export and ViewProps.
 */

import React from 'react';
import { Placeholder } from '../../ui/Placeholder';

export default function RepositoriesView() {
  return (
    <Placeholder
      title="Repositories"
      intro="Velero keeps copied volume data in Kopia repositories, one per namespace and storage location, cleaned by maintenance jobs."
      items={['Every repository with its state and last maintenance', 'Maintenance settings (ConfigMaps), the repository settings per type']}
    />
  );
}
