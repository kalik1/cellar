/*
 * Honest durability (DESIGN.md §1, principle 2): where a recovery point
 * lives, and whether it survives losing the cluster.
 *
 * A storage location is
 * - inside this cluster when its S3 endpoint is served by it: a Service
 *   name (minio.minio.svc, rook-ceph-rgw-store.rook-ceph), a Service or
 *   node address, or a host an Ingress of this cluster serves (a Ceph
 *   object store exposed on the LAN is still in the cluster);
 * - outside when the endpoint is a known public cloud, or there is no
 *   endpoint and the provider is a cloud's (AWS S3, GCS, Azure);
 * - "cannot tell" otherwise: Cellar never guesses "outside". An
 *   administrator can say it with the annotation
 *   cellar.magesgate.com/location: outside|inside on the location.
 *
 * A backup's volumes: copied out with the data mover (DataUploads), copied
 * as files (PodVolumeBackups), or CSI snapshots that stay in the storage
 * system. Velero 1.19 deletes a backup's VolumeSnapshot and
 * VolumeSnapshotContent objects once the snapshot is taken (the snapshot
 * stays, Retain), so kept snapshots are counted from the backup's status
 * (csiVolumeSnapshotsCompleted without data movement); the contents
 * labelled with a backup in the cluster are a restore's. Snapshots are
 * inside the cluster's storage whatever the location.
 */

import { labelValue } from './names';
import { isBackupFinal } from './phase';
import { Backup, BackupStorageLocation, LABELS, Obj } from './types';

export type Where = 'inside' | 'outside' | 'unknown';

export const LOCATION_ANNOTATION = 'cellar.magesgate.com/location';

export interface LocationPlace {
  where: Where;
  /** Why, in words: "the Service minio/minio of this cluster". */
  reason: string;
  /** The endpoint as written (s3Url), when there is one. */
  endpoint?: string;
  host?: string;
}

export interface ClusterNet {
  services: Obj[];
  ingresses: Obj[];
  nodes: Obj[];
}

const CLOUDS = [
  /(^|\.)amazonaws\.com$/,
  /(^|\.)amazonaws\.com\.cn$/,
  /(^|\.)googleapis\.com$/,
  /(^|\.)blob\.core\.windows\.net$/,
  /(^|\.)backblazeb2\.com$/,
  /(^|\.)wasabisys\.com$/,
  /(^|\.)digitaloceanspaces\.com$/,
  /(^|\.)r2\.cloudflarestorage\.com$/,
  /(^|\.)linodeobjects\.com$/,
  /(^|\.)scw\.cloud$/,
  /(^|\.)ovh\.net$/,
  /(^|\.)cloud\.ovh\.net$/,
  /(^|\.)storage\.googleapis\.com$/,
];

const CLOUD_PROVIDERS: Record<string, string> = {
  aws: 'AWS S3',
  'velero.io/aws': 'AWS S3',
  gcp: 'Google Cloud Storage',
  'velero.io/gcp': 'Google Cloud Storage',
  azure: 'Azure Blob Storage',
  'velero.io/azure': 'Azure Blob Storage',
};

const isIp = (h: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':');

/** The host of an endpoint ("http://minio.minio.svc:9000/x" → "minio.minio.svc"), lower case. */
export function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url.includes('://') ? url : `http://${url}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return undefined;
  }
}

function serviceAddresses(s: Obj): string[] {
  const sp = s.spec ?? {};
  const ips = [sp.clusterIP, ...(sp.clusterIPs ?? []), ...(sp.externalIPs ?? []), sp.loadBalancerIP];
  for (const i of s.status?.loadBalancer?.ingress ?? []) ips.push(i.ip, i.hostname);
  return ips.filter((x: unknown): x is string => typeof x === 'string' && x !== '' && x !== 'None').map(x => x.toLowerCase());
}

const hostMatches = (pattern: string, host: string) => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host.split('.').length === pattern.split('.').length : pattern === host);

/** Where a storage location keeps backups. `veleroNs`: a bare Service name resolves there. */
export function locationPlace(l: BackupStorageLocation | null | undefined, net: ClusterNet, veleroNs: string): LocationPlace {
  if (!l) return { where: 'unknown', reason: 'the storage location is gone' };
  const said = l.metadata.annotations?.[LOCATION_ANNOTATION];
  const endpoint = l.spec?.config?.s3Url || undefined;
  const host = hostOf(endpoint);
  if (said === 'outside' || said === 'inside') return { where: said, reason: 'an administrator says so on the location', endpoint, host };
  const provider = l.spec?.provider ?? '';
  if (!endpoint) {
    const cloud = CLOUD_PROVIDERS[provider];
    return cloud ? { where: 'outside', reason: `${cloud}, a public cloud` } : { where: 'unknown', reason: `Cellar does not know the provider ${provider || '(none)'}` };
  }
  if (!host) return { where: 'unknown', reason: `the endpoint ${endpoint} is not an address`, endpoint };
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return { where: 'inside', reason: 'a local address of the server', endpoint, host };
  // A Service by name: <svc>, <svc>.<ns>, <svc>.<ns>.svc[.cluster.local].
  const parts = host.split('.');
  const svcName = (name: string, ns: string) => net.services.find(s => s.metadata.name === name && s.metadata.namespace === ns);
  if (host.endsWith('.svc') || host.includes('.svc.') || parts.length === 1 || (parts.length === 2 && svcName(parts[0], parts[1]))) {
    const [name, ns = veleroNs] = parts;
    const svc = svcName(name, ns);
    return { where: 'inside', reason: svc ? `the Service ${ns}/${name} of this cluster` : `a Service name of this cluster (${host})`, endpoint, host };
  }
  for (const s of net.services) if (serviceAddresses(s).includes(host)) return { where: 'inside', reason: `the Service ${s.metadata.namespace}/${s.metadata.name} of this cluster`, endpoint, host };
  for (const ing of net.ingresses)
    for (const r of ing.spec?.rules ?? [])
      if (r.host && hostMatches(String(r.host).toLowerCase(), host)) return { where: 'inside', reason: `the Ingress ${ing.metadata.namespace}/${ing.metadata.name} of this cluster`, endpoint, host };
  for (const n of net.nodes)
    for (const a of n.status?.addresses ?? [])
      if (String(a.address).toLowerCase() === host) return { where: 'inside', reason: `the node ${n.metadata.name} of this cluster`, endpoint, host };
  if (CLOUDS.some(re => re.test(host))) return { where: 'outside', reason: `${host}, a public cloud`, endpoint, host };
  return {
    where: 'unknown',
    reason: isIp(host) ? `nothing in this cluster has the address ${host}, but Cellar cannot tell where it is` : `nothing in this cluster serves ${host}, but Cellar cannot tell where it is`,
    endpoint,
    host,
  };
}

/**
 * Where a location being added will be. A bucket of this cluster's Ceph object store is inside it
 * from the start: before its claim gives the address, the location has no endpoint, which would
 * otherwise read as Amazon S3.
 */
export function addedLocationPlace(kind: 's3-compatible' | 'aws' | 'ceph', l: BackupStorageLocation, net: ClusterNet, veleroNs: string): LocationPlace {
  if (kind === 'ceph' && !l.spec?.config?.s3Url) return { where: 'inside', reason: "a bucket of this cluster's Ceph object store" };
  return locationPlace(l, net, veleroNs);
}

export const WHERE_WORDS: Record<Where, string> = {
  inside: 'Inside this cluster',
  outside: 'Outside this cluster',
  unknown: 'Cannot tell',
};

export const WHERE_MEANING: Record<Where, string> = {
  inside: 'protects from mistakes, not from losing the cluster',
  outside: 'survives losing the cluster',
  unknown: 'Cellar cannot tell whether it survives losing the cluster',
};

/* ---------------------------------------------------------------- volumes */

export interface VolumeCounts {
  /** Copied out of the cluster by the data mover (DataUploads). */
  copied: number;
  /** Copied as files from the pod (PodVolumeBackups). */
  files: number;
  /** CSI snapshots kept in the storage system (from the backup's status). */
  snapshots: number;
  /** Snapshots made by a provider plugin (volume snapshot locations). */
  native: number;
  /** Counted from the backup's status only: the transfer lists were not readable. */
  estimated: boolean;
}

export interface VolumeSources {
  dataUploads: Obj[] | null;
  podVolumeBackups: Obj[] | null;
}

const byBackup = (list: Obj[], name: string) => list.filter(o => o.metadata.labels?.[LABELS.backupName] === labelValue(name));

/** How a backup's volumes were saved. */
export function volumeCounts(b: Backup, src: VolumeSources): VolumeCounts {
  const name = b.metadata.name;
  const moved = b.spec?.snapshotMoveData === true;
  const st = b.status ?? {};
  const csi = st.csiVolumeSnapshotsCompleted ?? 0;
  const ups = src.dataUploads ? byBackup(src.dataUploads, name).length : null;
  // Without its DataUploads, the status counts the moved volumes: Velero 1.19 writes no CSI
  // snapshot counts for a backup with data movement, one item operation per volume moved. A
  // backup listed from its location (Velero's sync: a forgotten backup listed again, another
  // cluster's backups after a disaster) comes back with its PodVolumeBackups, not its DataUploads.
  const fromStatus = moved && !ups ? Math.max(st.backupItemOperationsCompleted ?? 0, csi) : 0;
  return {
    // With data movement each snapshot is copied out (one DataUpload each), then deleted.
    copied: ups || fromStatus,
    files: src.podVolumeBackups ? byBackup(src.podVolumeBackups, name).length : 0,
    snapshots: moved ? 0 : csi,
    native: st.volumeSnapshotsCompleted ?? 0,
    estimated: !src.dataUploads || !src.podVolumeBackups || fromStatus > 0,
  };
}

export type Durability = 'survives' | 'partial' | 'inside' | 'unknown' | 'nothing' | 'pending';

export interface BackupDurability {
  durability: Durability;
  where: Where;
  /** The band's headline: "Copied out of the cluster", "Snapshots inside this cluster only"… */
  headline: string;
  /** One sentence for people. */
  sentence: string;
  volumes: VolumeCounts;
}

const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;

export function backupDurability(b: Backup, place: LocationPlace, volumes: VolumeCounts): BackupDurability {
  const phase = b.status?.phase ?? '';
  // Nothing to restore from: say so, not where it would have lived.
  if (phase === 'FailedValidation')
    return { durability: 'nothing', where: place.where, headline: 'Nothing was saved', sentence: 'Velero refused it before starting: there is nothing to restore from it.', volumes };
  if (phase === 'Failed')
    return { durability: 'nothing', where: place.where, headline: 'Nothing to restore', sentence: 'It failed: Velero does not restore from a failed backup. Back up again.', volumes };
  if (!isBackupFinal(b))
    return {
      durability: 'pending',
      where: place.where,
      headline: 'Not finished yet',
      sentence: `When it completes it is kept in ${place.reason}${place.where === 'unknown' ? '' : `: ${place.where === 'inside' ? 'inside' : 'outside'} this cluster`}.`,
      volumes,
    };
  const kept = volumes.snapshots + volumes.native;
  const out = volumes.copied + volumes.files;
  if (place.where === 'inside')
    return {
      durability: 'inside',
      where: 'inside',
      headline: kept && !out ? 'Snapshots inside this cluster only' : 'Inside this cluster only',
      sentence: `Kept in ${place.reason}: it protects from mistakes, not from losing the cluster.`,
      volumes,
    };
  if (place.where === 'unknown')
    return {
      durability: 'unknown',
      where: 'unknown',
      headline: 'Cannot tell where it lives',
      sentence: `Its storage location is ${place.reason}.${kept ? ` ${n(kept, 'volume')} stay as snapshots in the cluster's storage.` : ''}`,
      volumes,
    };
  if (kept)
    return {
      durability: 'partial',
      where: 'outside',
      headline: out ? 'Partly copied out of the cluster' : 'Snapshots inside this cluster only',
      sentence: `Its resources are copied out of the cluster (${place.reason}), but ${n(kept, 'volume')} ${kept === 1 ? 'is a snapshot' : 'are snapshots'} in the cluster's storage only: lose the cluster and ${kept === 1 ? 'that volume is' : 'those volumes are'} gone.`,
      volumes,
    };
  return {
    durability: 'survives',
    where: 'outside',
    headline: 'Copied out of the cluster',
    sentence: `Copied out of the cluster (${place.reason}): it survives losing the cluster${out ? ', volumes included' : ''}.`,
    volumes,
  };
}
