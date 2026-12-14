/*
 * Who sets the Velero server's flags (lead decision, brief-bc.md): on
 * k4all the whole Deployment and node-agent DaemonSet come from k4all's
 * Helm release, read-only in Cellar, four of them from the k4all
 * ClusterConfig (the addon page); elsewhere whoever installed Velero (Helm
 * values or `velero install`). Cellar never edits them; the other screens
 * say this where a flag names a ConfigMap.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useVelero, VeleroData } from '../../api/velero';
import { k4allAddonUrl } from '../../shell/nav';
import { Mono, RLink } from '../../ui/kit';

export type FlagOwner = { by: 'k4all' } | { by: 'helm'; release: string } | { by: 'installer' };

export function flagOwner(v: Pick<VeleroData, 'capabilities' | 'server'>): FlagOwner {
  if (v.capabilities.k4all) return { by: 'k4all' };
  if (v.server.helmRelease) return { by: 'helm', release: v.server.helmRelease };
  return { by: 'installer' };
}

export function flagOwnerWords(o: FlagOwner): string {
  if (o.by === 'k4all') return 'set by the k4all release';
  if (o.by === 'helm') return `set by the Helm release ${o.release} (its values)`;
  return 'set by whoever installed Velero (velero install or Helm values)';
}

/** "The server flag --x names none; set by …", with the k4all addon link when it is a k4all setting. */
export function FlagNote({ flag, value, k4allSetting, nodeAgent }: { flag: string; value?: string; k4allSetting?: boolean; nodeAgent?: boolean }) {
  const v = useVelero();
  const o = flagOwner(v);
  const addon = k4allAddonUrl('backup');
  return (
    <Box component="span">
      The {nodeAgent ? 'node agent' : 'server'} flag <Mono>--{flag}</Mono> {value ? <>names <Mono>{value}</Mono></> : 'names none'}; {flagOwnerWords(o)}
      {o.by === 'k4all' && k4allSetting && addon ? (
        <>
          {' '}
          (change it in the <RLink to={addon}>k4all addon</RLink>)
        </>
      ) : null}
      .
    </Box>
  );
}
