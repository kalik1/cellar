/*
 * Virtual machines (with KubeVirt). Pending: replace this file; keep the
 * default export and ViewProps (a: namespace, b: VM name).
 */

import React from 'react';
import { Placeholder } from '../../ui/Placeholder';

export default function VmsView() {
  return (
    <Placeholder
      title="Virtual machines"
      intro="Every virtual machine with its last recovery point, and whether its guest was frozen for a consistent copy."
      items={['A rack row per virtual machine', 'Back up a virtual machine now, restore it', 'Whether the KubeVirt plugin of Velero is installed']}
    />
  );
}
