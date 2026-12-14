/*
 * Object factories for the model tests (not used by the plugin): Velero and
 * Kubernetes objects shaped as the v1.19.0 API server returns them.
 */

import { Backup, BackupStorageLocation, Meta, Obj, Schedule } from './types';

export const T = (s: string) => Date.parse(s);

export function backup(name: string, o: { at: string; phase?: string; schedule?: string; ns?: string[]; location?: string; ttl?: string; expires?: string; spec?: object; labels?: Record<string, string> }): Backup {
  return {
    apiVersion: 'velero.io/v1',
    kind: 'Backup',
    metadata: {
      name,
      namespace: 'velero',
      uid: `uid-${name}`,
      creationTimestamp: o.at,
      labels: { ...(o.schedule ? { 'velero.io/schedule-name': o.schedule } : {}), 'velero.io/storage-location': o.location ?? 'default', ...(o.labels ?? {}) },
    },
    spec: { includedNamespaces: o.ns ?? ['*'], storageLocation: o.location ?? 'default', ttl: o.ttl ?? '720h0m0s', ...(o.spec ?? {}) },
    status: { phase: o.phase ?? 'Completed', startTimestamp: o.at, expiration: o.expires ?? new Date(Date.parse(o.at) + 30 * 86_400_000).toISOString() },
  };
}

export function schedule(name: string, cron: string, o: { created: string; lastBackup?: string; lastSkipped?: string; paused?: boolean; phase?: string; ttl?: string; ns?: string[] }): Schedule {
  return {
    apiVersion: 'velero.io/v1',
    kind: 'Schedule',
    metadata: { name, namespace: 'velero', uid: `uid-${name}`, creationTimestamp: o.created },
    spec: { schedule: cron, paused: o.paused, template: { includedNamespaces: o.ns ?? ['*'], ttl: o.ttl ?? '720h0m0s' } },
    status: { phase: o.phase ?? 'Enabled', lastBackup: o.lastBackup, lastSkipped: o.lastSkipped },
  };
}

export function location(name: string, o: { s3Url?: string; provider?: string; phase?: string; default?: boolean; accessMode?: string; annotations?: Record<string, string> } = {}): BackupStorageLocation {
  return {
    apiVersion: 'velero.io/v1',
    kind: 'BackupStorageLocation',
    metadata: { name, namespace: 'velero', annotations: o.annotations },
    spec: { provider: o.provider ?? 'aws', default: o.default, accessMode: o.accessMode, objectStorage: { bucket: 'velero' }, config: o.s3Url ? { s3Url: o.s3Url, region: 'minio' } : { region: 'eu-west-1' } },
    status: { phase: o.phase ?? 'Available' },
  };
}

export const ns = (name: string, labels?: Record<string, string>): Obj => ({ apiVersion: 'v1', kind: 'Namespace', metadata: { name, labels } });

export const obj = (kind: string, name: string, rest: Omit<Partial<Obj>, 'metadata'> & { metadata?: Partial<Meta> } = {}): Obj => ({ kind, ...rest, metadata: { name, ...(rest.metadata ?? {}) } });
