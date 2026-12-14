/*
 * Volumes: how each volume can be saved, and how it will be.
 *
 * - The band: the method matrix (StorageClasses by Snapshot and copy,
 *   Snapshot only and File copy), each cell ready or why not, with "Mark
 *   for Velero" where a snapshot class is the fix.
 * - Snapshot classes per driver: which one Velero takes, mark and unmark.
 * - Where snapshots live, per storage (honest notes).
 * - Every volume with the method each schedule gives it.
 * - Volume policies: the global one and the per-backup ones, with an editor
 *   (volumes/policies/<name>, volumes/policies/new).
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useVelero } from '../../api/velero';
import { buildMatrix } from '../../model/matrix';
import { ViewProps } from '../../shell/nav';
import { Mono, Page, Panel } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';
import { useFresh } from '../server/fresh';
import { MatrixBand } from './MatrixBand';
import { Policies } from './Policies';
import { PolicyEditor } from './PolicyEditor';
import { MARK_ROLE, markClass, SnapshotClasses } from './SnapshotClasses';
import { VolumeTable } from './VolumeTable';

export default function VolumesView({ a, b }: ViewProps) {
  if (a === 'policies' && b) return <PolicyEditor name={b} />;
  return <VolumesHome />;
}

function VolumesHome() {
  const t = useTokens();
  const v = useVelero();
  const vscs = useFresh('VolumeSnapshotClass', v.snapshotClasses) ?? [];
  const rows = React.useMemo(
    () =>
      buildMatrix({
        storageClasses: v.storageClasses.items,
        snapshotClasses: vscs,
        csiDrivers: v.csiDrivers.items,
        pvs: v.pvs.items,
        pvcs: v.pvcs.items,
        snapshotApi: v.capabilities.snapshots === true,
        csiFeature: v.server.csiEnabled,
        nodeAgents: v.nodeAgents.present && v.nodeAgents.ready > 0,
      }),
    [v.storageClasses.items, vscs, v.csiDrivers.items, v.pvs.items, v.pvcs.items, v.capabilities.snapshots, v.server.csiEnabled, v.nodeAgents]
  );
  const loading = !v.storageClasses.loaded || !v.csiDrivers.loaded || (v.capabilities.snapshots !== false && !v.snapshotClasses.loaded);
  const noted = rows.filter(r => r.notes.length);
  return (
    <Page>
      {!loading && (
        <MatrixBand
          rows={rows}
          markReason={v.permissions.markSnapshotClasses === false ? MARK_ROLE : null}
          onMark={(driver, name) => {
            const vsc = vscs.find(c => c.metadata.name === name && c.driver === driver);
            if (vsc) markClass(vsc, true, vscs, v.refresh);
          }}
        />
      )}
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: 'minmax(0, 3fr) minmax(320px, 2fr)' }, gap: 2, alignItems: 'start' }}>
        <SnapshotClasses />
        <Panel title="Where snapshots live" icon="mdi:map-marker-outline">
          {noted.length ? (
            <Box component="dl" sx={{ m: 0, display: 'flex', flexDirection: 'column', gap: 1.25, fontSize: t.type.body }}>
              {noted.map(r => (
                <Box key={r.name}>
                  <Box component="dt" sx={{ fontWeight: 600 }}>
                    <Mono>{r.name}</Mono>
                  </Box>
                  {r.notes.map(n => (
                    <Box component="dd" key={n} sx={{ m: 0, color: t.muted, maxWidth: '70ch' }}>
                      {n}
                    </Box>
                  ))}
                </Box>
              ))}
            </Box>
          ) : (
            <Box sx={{ fontSize: t.type.body, color: t.muted }}>Snapshots stay in the storage system that holds the volume: Snapshot only does not survive losing it.</Box>
          )}
        </Panel>
      </Box>
      <VolumeTable />
      <Policies />
    </Page>
  );
}
