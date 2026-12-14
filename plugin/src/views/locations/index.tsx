/*
 * Storage locations (BackupStorageLocations, VolumeSnapshotLocations).
 * Pending: replace this file; keep the default export and ViewProps (a:
 * location name or "new").
 */

import React from 'react';
import { ViewProps } from '../../shell/nav';
import { Placeholder } from '../../ui/Placeholder';

export default function LocationsView(props: ViewProps) {
  return (
    <Placeholder
      title={props.a === 'new' ? 'Add storage location' : props.a ? `Storage location ${props.a}` : 'Storage locations'}
      intro="A storage location is the bucket where Velero keeps backups. Where it is decides whether a backup survives losing the cluster."
      items={[
        'The route from this cluster to the bucket (cluster, endpoint, bucket and prefix), the last validation, and the verdict: inside or outside this cluster',
        'Add a location on S3 storage (Ceph object store, MinIO, AWS) with its credentials, written and never shown again',
        'Default location, read-only mode, validation and sync periods, snapshot locations',
      ]}
    />
  );
}
