/*
 * Writing a storage location with what comes with it, as one previewed
 * change: the credentials Secret and the CA certificate Secret typed in the
 * form (blind), the old default unset when this one becomes the default,
 * then the location. Config values are kept as written ("" matters).
 */

import React from 'react';
import { VeleroData } from '../../api/velero';
import { prune } from '../../model/backupSpec';
import { WHERE_MEANING, WHERE_WORDS } from '../../model/durability';
import { cleanConfig, credentialsFile, credentialsSecret, ownSecretName, secretsInUse } from '../../model/locationSpec';
import { BackupStorageLocation, Obj } from '../../model/types';
import { ChangeStep, previewChange } from '../../ui/ChangeDialog';
import { Typed } from './LocationForm';

/**
 * Unsetting the old default before a new one is set: when a later step is
 * refused, its default goes back (from the API server's answer to the
 * unset), so the cluster is not left without a default location.
 */
export function unsetDefault(l: BackupStorageLocation): ChangeStep {
  const after: BackupStorageLocation = { ...l, spec: { ...l.spec, default: false } };
  return {
    op: 'update',
    before: l,
    after,
    when: 'before',
    undo: answer => {
      const now = (answer ?? after) as BackupStorageLocation;
      return { step: { op: 'update', before: now, after: { ...now, spec: { ...now.spec, default: true } } }, words: `put default: true back on ${l.metadata.name}` };
    },
  };
}

/** The Secrets Velero's server and node agents use (their credentials: the default of every location that names none). */
export const serverSecrets = (v: Pick<VeleroData, 'server' | 'nodeAgents'>): string[] => [...new Set([...v.server.secrets, ...v.nodeAgents.secrets])];

/**
 * Where a location's typed keys go, as Replace credentials decides: the
 * Secret it names (its key replaced), else a new Secret of its own under a
 * name nobody uses. An edited location whose Secret other locations share
 * gets one of its own too (the others keep theirs); a new location naming
 * a shared Secret, or the one Velero's pods mount, writes there, said in
 * `shared` and `serverMounted`.
 */
export function typedKeysTarget(
  v: Pick<VeleroData, 'locations' | 'snapshotLocations'>,
  l: BackupStorageLocation,
  editing: boolean,
  podSecrets: string[]
): { name: string; key: string; shared: string[]; ownInstead: string[]; serverMounted: boolean } {
  const name = l.metadata.name;
  const cred = l.spec?.credential;
  const shared = cred
    ? [
        ...v.locations.items.filter(x => x.metadata.name !== name && x.spec?.credential?.name === cred.name).map(x => x.metadata.name),
        ...v.snapshotLocations.items.filter(x => x.spec?.credential?.name === cred.name).map(x => x.metadata.name),
      ]
    : [];
  if (cred && !(editing && shared.length)) return { name: cred.name, key: cred.key, shared, ownInstead: [], serverMounted: podSecrets.includes(cred.name) };
  const own = ownSecretName(name, secretsInUse({ locations: v.locations.items, snapshotLocations: v.snapshotLocations.items, podSecrets }, name));
  return { name: own, key: 'cloud', shared: [], ownInstead: shared, serverMounted: false };
}

/** The location as it is written: pruned, but its config as typed. */
export function finalLocation(l: BackupStorageLocation, ns: string): BackupStorageLocation {
  const config = cleanConfig(l.spec?.config);
  const out = prune({ ...l, metadata: { ...l.metadata, namespace: ns } }) as BackupStorageLocation;
  if (config) out.spec = { ...(out.spec ?? {}), config };
  else if (out.spec) delete out.spec.config;
  return out;
}

export function saveLocation(v: VeleroData, before: BackupStorageLocation | null, draft: BackupStorageLocation, typed: Typed, where: { where: 'inside' | 'outside' | 'unknown'; reason: string } | null, onDone?: (l: BackupStorageLocation) => void) {
  const after = finalLocation(draft, v.ns);
  const name = after.metadata.name;
  const steps: ChangeStep[] = [];
  const consequences: React.ReactNode[] = [];
  if (typed.accessKeyId.trim() && typed.secretAccessKey.trim()) {
    const target = typedKeysTarget(v, after, !!before, serverSecrets(v));
    const cred = { name: target.name, key: target.key };
    after.spec = { ...(after.spec ?? {}), credential: cred };
    steps.push({ op: 'create', after: credentialsSecret(cred.name, v.ns, credentialsFile(typed.accessKeyId, typed.secretAccessKey, after.spec?.config?.profile || 'default'), cred.key), when: 'before' });
    consequences.push(`Its credentials go in the Secret ${cred.name} (key ${cred.key}), written blind: Cellar never reads them back or shows them. If that Secret exists, only its key ${cred.key} is replaced.`);
    if (target.ownInstead.length) consequences.push(`Its Secret was shared with ${target.ownInstead.join(', ')}: Cellar writes one of its own, ${cred.name}, and points the location at it. The others keep theirs.`);
    if (target.shared.length) consequences.push(`${cred.name} is also used by ${target.shared.join(', ')}: their credentials change too.`);
    if (target.serverMounted) consequences.push(`${cred.name} is the Secret Velero's server mounts: its credentials, used by every location that names none. They change for those too.`);
  }
  if (typed.caPem.trim() && after.spec?.objectStorage?.caCertRef) {
    const ref = after.spec.objectStorage.caCertRef;
    const ca: Obj = { apiVersion: 'v1', kind: 'Secret', type: 'Opaque', metadata: { name: ref.name, namespace: v.ns, labels: { 'cellar.magesgate.com/made-by': 'cellar' } }, stringData: { [ref.key]: typed.caPem.trim() + '\n' } };
    steps.push({ op: 'create', after: ca, when: 'before' });
    consequences.push(`The CA certificate goes in the Secret ${ref.name} (key ${ref.key}; if that Secret exists, only this key is replaced).`);
  }
  if (after.spec?.default)
    for (const l of v.locations.items.filter(x => x.spec?.default && x.metadata.name !== name)) {
      steps.push(unsetDefault(l));
      consequences.push(`${l.metadata.name} stops being the default first: with two defaults Velero keeps the newest. If saving ${name} is refused, Cellar puts that default back.`);
    }
  if (where) consequences.unshift(`${WHERE_WORDS[where.where]}: ${where.where === 'unknown' ? where.reason : WHERE_MEANING[where.where]}.`);
  if (after.spec?.accessMode === 'ReadOnly') consequences.push('Read only: Velero lists and restores its backups, writes and deletes nothing there.');
  consequences.push(before ? 'Velero checks it again within a minute: Available means the bucket answered.' : 'Velero checks it within a minute: Available means the bucket answered; Unavailable comes with the reason (it may take a minute).');
  return previewChange({
    title: before ? `Change storage location ${name}` : `Add storage location ${name}`,
    op: before ? 'update' : 'create',
    before,
    after,
    others: steps,
    action: before ? 'Save' : 'Add location',
    consequences,
    // A new location's first check says whether the bucket answered; a changed one keeps its phase until the next check.
    until: before ? undefined : { type: 'phase', kind: 'BackupStorageLocation', namespace: v.ns, name, done: ['Available'], failed: ['Unavailable'], missingMs: 120_000 },
    onDone: () => {
      onDone?.(after);
    },
  });
}
