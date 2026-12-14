/*
 * Data movement: node agents and transfers. Pending: replace this file;
 * keep the default export and ViewProps.
 */

import React from 'react';
import { Placeholder } from '../../ui/Placeholder';

export default function MovementView() {
  return (
    <Placeholder
      title="Data movement"
      intro="The node agents copy volume data out of the cluster and back: snapshot copies and file copies."
      items={[
        'The node strip: node agents per node, transfers in flight with bytes done and total',
        'DataUploads, DataDownloads, PodVolumeBackups and PodVolumeRestores, cancel a transfer',
        'The node agent settings (ConfigMap): concurrency, resources, backup volume options',
      ]}
    />
  );
}
