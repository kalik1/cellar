/*
 * Snapshot classes by CSI driver: which class Velero takes when nothing
 * names one (the volume's annotation, a volume policy, the backup's
 * annotation), and "Mark for Velero": the label
 * velero.io/csi-volumesnapshot-class on a VolumeSnapshotClass, a
 * cluster-scoped write (cellar-admin-cluster). With two marked classes of
 * one driver, the first by name wins: say which, and offer to unmark the
 * other.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { useVelero } from '../../api/velero';
import { driverClasses, withVeleroMark } from '../../model/matrix';
import { ANNOTATIONS, LABELS, Obj } from '../../model/types';
import { previewChange } from '../../ui/ChangeDialog';
import { Column, DataTable } from '../../ui/DataTable';
import { Action, Empty, Mono, Notice, Panel } from '../../ui/kit';
import { Chip, StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { Footnote } from '../server/cm';
import { noteWrite, useFresh } from '../server/fresh';

export const MARK_ROLE = 'Your role cannot label snapshot classes (cellar-admin-cluster)';

const asVsc = (o: Obj): Obj => ({ ...o, apiVersion: 'snapshot.storage.k8s.io/v1', kind: 'VolumeSnapshotClass' });

/** Opens the change preview that marks (or unmarks) a class for Velero. */
export function markClass(vsc: Obj, on: boolean, all: Obj[], refresh: () => void): Promise<boolean> {
  const driver: string = vsc.driver;
  const after = withVeleroMark(asVsc(vsc), on);
  const next = driverClasses(driver, all.map(c => (c.metadata.name === vsc.metadata.name ? after : c)));
  const name = vsc.metadata.name;
  return previewChange({
    title: on ? `Mark ${name} for Velero` : `Unmark ${name}`,
    op: 'update',
    before: asVsc(vsc),
    after,
    action: on ? 'Mark for Velero' : 'Unmark',
    consequences: [
      on
        ? `The label ${LABELS.snapshotClass}: "true" goes on ${name}. Velero snapshots volumes of ${driver} with it, unless a volume, a volume policy or a backup names another class.`
        : `The label ${LABELS.snapshotClass} comes off ${name}.`,
      next.chosen ? `From the next backup, Velero takes ${next.chosen} for ${driver} (${next.why}).` : `From the next backup, Velero finds no class for ${driver}: ${next.why}. Snapshots of these volumes fail.`,
      'Backups already made keep the snapshots they took. The class and the snapshots themselves do not change.',
    ],
    note: 'Velero reads the label at the next backup.',
    onDone: result => {
      if (result) noteWrite('VolumeSnapshotClass', undefined, name, result);
      refresh();
    },
  });
}

export function SnapshotClasses() {
  const t = useTokens();
  const v = useVelero();
  const classes = useFresh('VolumeSnapshotClass', v.snapshotClasses) ?? [];
  const drivers = [...new Set(classes.map(c => c.driver as string))].sort();
  const reason = v.permissions.markSnapshotClasses === false ? MARK_ROLE : null;
  if (v.capabilities.snapshots === false)
    return (
      <Panel title="Snapshot classes" icon="mdi:camera-outline">
        <Box sx={{ fontSize: t.type.body, color: t.muted }}>This cluster has no snapshot API (VolumeSnapshot CRDs): no CSI snapshots, only File copy.</Box>
      </Panel>
    );
  return (
    <Panel title="Snapshot classes" icon="mdi:camera-outline" dense>
      {v.snapshotClasses.forbidden ? (
        <Box sx={{ p: 2, fontSize: t.type.body, color: t.muted }}>Your role cannot list snapshot classes (cellar-viewer).</Box>
      ) : !classes.length && v.snapshotClasses.loaded ? (
        <Empty icon="mdi:camera-off-outline" title="No snapshot class">
          Without a VolumeSnapshotClass for a CSI driver, Velero cannot snapshot its volumes. Create one for each driver (its storage vendor documents it), then mark it for Velero here.
        </Empty>
      ) : (
        drivers.map(d => <DriverBlock key={d} driver={d} classes={classes} reason={reason} />)
      )}
      <Footnote>
        Velero picks a class per volume in this order: the volume&apos;s annotation <Mono>{ANNOTATIONS.pvcSnapshotClass}</Mono>, the snapshotClass of a matching volume policy, the
        backup&apos;s annotation <Mono>{`${ANNOTATIONS.backupSnapshotClassPrefix}_<driver>`}</Mono>, the class marked for Velero (the first by name), the driver&apos;s default
        class, the only class of the driver.
      </Footnote>
    </Panel>
  );
}

function DriverBlock({ driver, classes, reason }: { driver: string; classes: Obj[]; reason: string | null }) {
  const t = useTokens();
  const v = useVelero();
  const dc = driverClasses(driver, classes);
  const cols: Column<Obj>[] = [
    { id: 'name', header: 'Class', sort: c => c.metadata.name, cell: c => <Mono>{c.metadata.name}</Mono>, width: 280 },
    {
      id: 'velero',
      header: 'Velero',
      sort: c => (c.metadata.name === dc.chosen ? 0 : dc.marked.includes(c.metadata.name) ? 1 : 2),
      cell: c =>
        c.metadata.name === dc.chosen ? (
          <Chip tone="ok">Velero takes it</Chip>
        ) : dc.marked.includes(c.metadata.name) ? (
          <StateLabel tone="warn">Marked, not taken</StateLabel>
        ) : (
          <StateLabel tone="idle">Not marked</StateLabel>
        ),
    },
    { id: 'default', header: 'Driver default', sort: c => Number(!!c.metadata.annotations?.[ANNOTATIONS.defaultSnapshotClass]), cell: c => (c.metadata.annotations && ANNOTATIONS.defaultSnapshotClass in c.metadata.annotations ? 'Yes' : 'No'), minWidth: 700 },
    { id: 'deletion', header: 'Deletion policy', sort: c => c.deletionPolicy ?? '', cell: c => c.deletionPolicy ?? '—', minWidth: 820 },
    {
      id: 'act',
      header: '',
      align: 'right',
      cell: c => {
        const marked = !!c.metadata.labels && LABELS.snapshotClass in c.metadata.labels;
        return (
          <Action icon={marked ? 'mdi:tag-remove-outline' : 'mdi:tag-plus-outline'} reason={reason} onClick={() => markClass(c, !marked, classes, v.refresh)}>
            {marked ? 'Unmark' : 'Mark for Velero'}
          </Action>
        );
      },
    },
  ];
  return (
    <Box sx={{ borderTop: `1px solid ${t.rule}`, '&:first-of-type': { borderTop: 'none' } }}>
      <Box sx={{ px: 2, pt: 1.25, pb: 0.5, display: 'flex', gap: 1, alignItems: 'baseline', flexWrap: 'wrap' }}>
        <Box sx={{ fontWeight: 600, fontSize: t.type.body }}>
          <Mono>{driver}</Mono>
        </Box>
        <Box sx={{ fontSize: t.type.small, color: t.muted }}>{dc.chosen ? `Velero takes ${dc.chosen}: ${dc.why}.` : `${dc.why}.`}</Box>
      </Box>
      {dc.marked.length > 1 && (
        <Box sx={{ px: 2, pb: 1 }}>
          <Notice tone="warn" title={`${dc.marked.length} classes of ${driver} are marked for Velero`}>
            Velero takes the first by name, {dc.marked[0]}. Keep one marked: unmark the others, so the choice does not depend on names.
          </Notice>
        </Box>
      )}
      <DataTable label={`Snapshot classes of ${driver}`} rows={dc.classes} columns={cols} rowKey={c => c.metadata.name} />
    </Box>
  );
}
