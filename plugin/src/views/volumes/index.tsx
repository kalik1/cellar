/*
 * Volumes: how each volume is saved. Pending: replace this file; keep the
 * default export (it may take ViewProps: src/shell/nav.ts).
 */

import React from 'react';
import { Placeholder } from '../../ui/Placeholder';

export default function VolumesView() {
  return (
    <Placeholder
      title="Volumes"
      intro="How each volume is saved: a snapshot copied out of the cluster, a snapshot only, a file copy, or nothing."
      items={[
        'The method matrix: StorageClasses by Snapshot and copy, Snapshot only and File copy, each cell ready or why not, with the fix',
        'Mark a snapshot class for Velero, volume policies (the resource policies ConfigMap)',
        'Every volume with the method the next backup gives it',
      ]}
    />
  );
}
