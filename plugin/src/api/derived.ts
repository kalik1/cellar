/*
 * What the views compute from useVelero()'s lists, once per change: where
 * each storage location keeps backups, the rack, how a backup's volumes
 * were saved, the volume world for the method of a PVC. Shared by every
 * screen (the Locations, Volumes and Schedules screens use them too).
 */

import React from 'react';
import { BackupDurability, backupDurability, LocationPlace, locationPlace, volumeCounts } from '../model/durability';
import { buildRack, Rack, RackGroup, RackWindow } from '../model/rack';
import { Backup } from '../model/types';
import { VolumeWorld } from '../model/volumes';
import { readItems, useVelero } from './velero';

/** Each storage location's place (inside, outside, cannot tell), by name. */
export function usePlaces(): Map<string, LocationPlace> {
  const v = useVelero();
  return React.useMemo(() => {
    const net = { services: v.services.items, ingresses: v.ingresses.items, nodes: v.nodes.items };
    return new Map(v.locations.items.map(l => [l.metadata.name, locationPlace(l, net, v.ns)]));
  }, [v.locations.items, v.services.items, v.ingresses.items, v.nodes.items, v.ns]);
}

/** Where a backup lives and whether it survives losing the cluster. */
export function useDurability(b: Backup | null | undefined): BackupDurability | null {
  const v = useVelero();
  const places = usePlaces();
  return React.useMemo(() => {
    if (!b) return null;
    const loc = b.spec?.storageLocation ?? '';
    const place = places.get(loc) ?? { where: 'unknown' as const, reason: `the storage location ${loc || '(none)'} is gone` };
    const counts = volumeCounts(b, { dataUploads: readItems(v.dataUploads), podVolumeBackups: readItems(v.podVolumeBackups) });
    return backupDurability(b, place, counts);
  }, [b, places, v.dataUploads, v.podVolumeBackups]);
}

/** The rack for a window and grouping, at `now` (rounded to the minute by the caller). */
export function useRack(window: RackWindow, group: RackGroup, now: number): Rack {
  const v = useVelero();
  const places = usePlaces();
  return React.useMemo(
    () =>
      buildRack({
        backups: v.backups.items,
        schedules: v.schedules.items,
        namespaces: v.namespaces.items,
        locations: v.locations.items,
        now,
        window,
        group,
        defaultTtlMs: v.server.defaults.backupTTLms,
        veleroNamespace: v.ns,
        whereOf: name => places.get(name)?.where ?? 'unknown',
      }),
    [v.backups.items, v.schedules.items, v.namespaces.items, v.locations.items, now, window, group, v.server.defaults.backupTTLms, v.ns, places]
  );
}

/** The volume world for planVolume (src/model/volumes.ts); pods of the namespaces in question are the caller's. */
export function useVolumeWorld(pods: VolumeWorld['pods'], backupAnnotations?: Record<string, string>): VolumeWorld {
  const v = useVelero();
  return React.useMemo(
    () => ({
      pvs: v.pvs.items,
      storageClasses: v.storageClasses.items,
      snapshotClasses: v.snapshotClasses.items,
      csiDrivers: v.csiDrivers.items,
      pods,
      snapshotApi: v.capabilities.snapshots === true,
      csiFeature: v.server.csiEnabled,
      nodeAgents: v.nodeAgents.present && v.nodeAgents.ready > 0,
      backupAnnotations,
    }),
    [v.pvs.items, v.storageClasses.items, v.snapshotClasses.items, v.csiDrivers.items, pods, v.capabilities.snapshots, v.server.csiEnabled, v.nodeAgents, backupAnnotations]
  );
}

/** Now, refreshed every `everyMs` (rounded to it), so derived models do not rebuild on every render. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = React.useState(() => Math.floor(Date.now() / 1000) * 1000);
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(Math.floor(Date.now() / 1000) * 1000), everyMs);
    return () => window.clearInterval(id);
  }, [everyMs]);
  return now;
}
