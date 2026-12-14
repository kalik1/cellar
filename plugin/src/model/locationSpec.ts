/*
 * Storage locations with the AWS plugin (velero-plugin-for-aws v1.15.0,
 * the S3 plugin for Velero 1.19): Amazon S3 and S3-compatible stores
 * (MinIO, Ceph RGW). Facts, from the plugin's object_store.go and
 * backupstoragelocation.md at v1.15.0 and Velero's
 * pkg/persistence/object_store.go at v1.19.0:
 *
 * - The plugin refuses a config key it does not know: the location turns
 *   Unavailable. Its keys are listed in AWS_CONFIG below.
 * - Velero 1.19 ignores config.credentialsFile (it sets it itself from
 *   spec.credential): credentials go in a Secret, in the AWS credentials
 *   file format, named by spec.credential.
 * - S3-compatible stores: s3ForcePathStyle "true", an explicit region
 *   (plugin ≥ 1.14.1 asks for one even with s3Url), and checksumAlgorithm ""
 *   (Ceph RGW refuses the default CRC32 framing); the Kopia repository
 *   (volume data) takes s3Url's host only, so s3Url has no path.
 * - publicUrl is what Velero signs download URLs for (logs in a browser,
 *   the CLI outside the cluster); the browser also needs the bucket to
 *   allow Headlamp's origin (CORS). Cellar never changes a bucket: it shows
 *   the rule and the command.
 * - Several locations marked default: Velero keeps the newest one and
 *   unsets the others, so making one the default unsets the old first.
 */

import { BackupStorageLocation, Obj } from './types';

export type ConfigKind = 'text' | 'bool' | 'select' | 'secret-ref';

export interface ConfigKey {
  key: string;
  words: string;
  help: string;
  kind: ConfigKind;
  options?: { value: string; label: string }[];
  /** Written by Velero itself; shown, never edited. */
  readOnly?: boolean;
  section: 'where' | 'encryption' | 'credentials' | 'objects';
}

/** Every config key velero-plugin-for-aws v1.15.0 reads for a storage location. */
export const AWS_CONFIG: ConfigKey[] = [
  { key: 'region', words: 'Region', help: 'The AWS region, or any name for an S3-compatible store (MinIO: minio; Ceph RGW: its zonegroup or us-east-1). Required with s3Url.', kind: 'text', section: 'where' },
  { key: 's3Url', words: 'Endpoint', help: 'The S3 address as the Velero server reaches it: http(s)://host:port, no path. Empty for Amazon S3.', kind: 'text', section: 'where' },
  { key: 'publicUrl', words: 'Public address', help: 'The address Velero signs download links for (logs and results in a browser, the CLI outside the cluster), when the endpoint is known only inside the cluster.', kind: 'text', section: 'where' },
  { key: 's3ForcePathStyle', words: 'Path-style addresses', help: '"true" for MinIO and Ceph RGW: host/bucket instead of bucket.host.', kind: 'bool', section: 'where' },
  { key: 'insecureSkipTLSVerify', words: 'Skip TLS verification', help: 'Accept any certificate (a self-signed one): open to a man in the middle. A CA certificate is better.', kind: 'bool', section: 'where' },
  {
    key: 'checksumAlgorithm',
    words: 'Upload checksum',
    help: 'CRC32 by default. Ceph RGW and some S3-compatible stores need none ("").',
    kind: 'select',
    options: [
      { value: '', label: 'None: "" (S3-compatible stores, Ceph RGW)' },
      { value: 'CRC32', label: 'CRC32 (the plugin default)' },
      { value: 'CRC32C', label: 'CRC32C' },
      { value: 'SHA1', label: 'SHA1' },
      { value: 'SHA256', label: 'SHA256' },
    ],
    section: 'where',
  },
  { key: 'signatureVersion', words: 'Signature version', help: 'Of the signed download links: 4 (default) or 1 (some old S3-compatible stores).', kind: 'select', options: [{ value: '4', label: '4 (default)' }, { value: '1', label: '1' }], section: 'where' },
  { key: 'serverSideEncryption', words: 'Server-side encryption', help: 'An algorithm such as AES256; set to aws:kms on its own when a KMS key is given.', kind: 'text', section: 'encryption' },
  { key: 'kmsKeyId', words: 'KMS key', help: 'An AWS KMS key ID, alias/<name> or ARN (Amazon S3 only). Not with a customer key.', kind: 'text', section: 'encryption' },
  { key: 'customerKeyEncryptionSecret', words: 'Customer key (Secret)', help: 'SSE-C from a Secret in Velero’s namespace: secretName/key, a 32-byte key. Not with a KMS key. AWS turns SSE-C off on new buckets since April 2026.', kind: 'text', section: 'encryption' },
  { key: 'customerKeyEncryptionFile', words: 'Customer key (file)', help: 'SSE-C from a file inside the Velero container (a mounted Secret). Not with a KMS key.', kind: 'text', section: 'encryption' },
  { key: 'profile', words: 'Profile', help: 'The profile of the credentials file to use (default: default).', kind: 'text', section: 'credentials' },
  { key: 'enableSharedConfig', words: 'Shared config file', help: 'Load the credentials as an AWS shared config file (roles, SSO profiles).', kind: 'bool', section: 'credentials' },
  { key: 'credentialsFile', words: 'Credentials file', help: 'Velero 1.19 sets it from the location’s credentials Secret and ignores a value written here.', kind: 'text', readOnly: true, section: 'credentials' },
  { key: 'tagging', words: 'Object tags', help: 'Tags put on every object Velero writes: Key1=Value1&Key2=Value2.', kind: 'text', section: 'objects' },
];

export const AWS_KEYS = AWS_CONFIG.map(k => k.key);
export const AWS_PROVIDERS = ['aws', 'velero.io/aws'];

/** Problems the plugin or Velero would refuse the config for, by key. */
export function configProblems(provider: string | undefined, config: Record<string, string> | undefined): { key: string; text: string }[] {
  const out: { key: string; text: string }[] = [];
  if (!AWS_PROVIDERS.includes(provider ?? '')) return out;
  const c = config ?? {};
  for (const k of Object.keys(c)) if (!AWS_KEYS.includes(k) && k !== 'bucket' && k !== 'prefix' && k !== 'caCert') out.push({ key: k, text: `The AWS plugin does not know ${k}: it refuses the location.` });
  if (c.s3Url) {
    try {
      const u = new URL(c.s3Url);
      if (!/^https?:$/.test(u.protocol)) out.push({ key: 's3Url', text: 'The endpoint starts with http:// or https://.' });
      if (u.pathname && u.pathname !== '/') out.push({ key: 's3Url', text: 'No path in the endpoint: volume data (Kopia) uses its host only.' });
    } catch {
      out.push({ key: 's3Url', text: 'Not an address: write it as http(s)://host:port.' });
    }
    if (!c.region) out.push({ key: 'region', text: 'Give a region: the plugin asks for one even with an endpoint (any name works for MinIO).' });
  }
  if (c.publicUrl) {
    try {
      new URL(c.publicUrl);
    } catch {
      out.push({ key: 'publicUrl', text: 'Not an address: write it as http(s)://host:port.' });
    }
  }
  for (const k of ['s3ForcePathStyle', 'insecureSkipTLSVerify', 'enableSharedConfig']) if (c[k] !== undefined && !['true', 'false'].includes(c[k])) out.push({ key: k, text: `${k} is "true" or "false".` });
  if (c.checksumAlgorithm !== undefined && !['', 'CRC32', 'CRC32C', 'SHA1', 'SHA256'].includes(c.checksumAlgorithm)) out.push({ key: 'checksumAlgorithm', text: 'CRC32, CRC32C, SHA1, SHA256 or none.' });
  if (c.signatureVersion !== undefined && !['1', '4'].includes(c.signatureVersion)) out.push({ key: 'signatureVersion', text: 'Signature version 1 or 4.' });
  if (c.kmsKeyId && (c.customerKeyEncryptionFile || c.customerKeyEncryptionSecret)) out.push({ key: 'kmsKeyId', text: 'A KMS key and a customer key cannot be used together.' });
  if (c.customerKeyEncryptionFile && c.customerKeyEncryptionSecret) out.push({ key: 'customerKeyEncryptionSecret', text: 'One customer key: from a file or from a Secret.' });
  if (c.customerKeyEncryptionSecret && !/^[^/]+\/[^/]+$/.test(c.customerKeyEncryptionSecret)) out.push({ key: 'customerKeyEncryptionSecret', text: 'Write it as secretName/key.' });
  return out;
}

/** The store a location writes to: its endpoint's host (or the provider's cloud) and the bucket. */
function storeOf(l: BackupStorageLocation): string {
  let host = l.spec?.config?.s3Url ?? '';
  try {
    host = host ? new URL(host).host.toLowerCase() : `${l.spec?.provider ?? ''}:${l.spec?.config?.region ?? ''}`;
  } catch {
    /* keep it as written */
  }
  return `${host}|${l.spec?.objectStorage?.bucket ?? ''}`;
}

const trim = (p: string | undefined) => (p ?? '').replace(/^\/+|\/+$/g, '');

/**
 * Locations of the same bucket that would break each other. Velero checks
 * that the folder a location uses (its prefix, or the bucket's root)
 * holds only its own folders (backups, restores, kopia, metadata, plugins,
 * restic): a location at the root of a bucket turns Unavailable once
 * another one writes under a prefix there (seen on the dev cluster:
 * "Backup store contains invalid top-level directories"), and two locations
 * with the same prefix list each other's backups.
 */
export function bucketClashes(l: BackupStorageLocation, others: BackupStorageLocation[]): string[] {
  const p = trim(l.spec?.objectStorage?.prefix);
  const out: string[] = [];
  for (const o of others) {
    if (o.metadata.name === l.metadata.name || storeOf(o) !== storeOf(l)) continue;
    const q = trim(o.spec?.objectStorage?.prefix);
    const bucket = l.spec?.objectStorage?.bucket;
    if (p === q) out.push(`${o.metadata.name} uses the same bucket${p ? ' and prefix' : ''}: each would list the other's backups as its own. Use another prefix.`);
    else if (!q || p.startsWith(`${q}/`))
      out.push(`${o.metadata.name} uses ${q ? `${bucket}/${q}` : `the root of ${bucket}`}: once this location writes there, Velero finds the folder ${(q ? p.slice(q.length + 1) : p).split('/')[0]} and turns ${o.metadata.name} Unavailable. Use another bucket.`);
    else if (!p || q.startsWith(`${p}/`))
      out.push(`${o.metadata.name} writes under ${bucket}/${q}: Velero finds that folder in ${p ? `${bucket}/${p}` : `the root of ${bucket}`} and turns this location Unavailable. Use another bucket or prefix.`);
  }
  return out;
}

/** Problems of the whole location (name, bucket, credentials, other locations of the same bucket). */
export function locationProblems(l: BackupStorageLocation, taken: string[] = [], others: BackupStorageLocation[] = []): { field: string; text: string }[] {
  const out: { field: string; text: string }[] = [];
  const name = l.metadata.name;
  if (!name) out.push({ field: 'metadata.name', text: 'Give it a name.' });
  else if (!/^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/.test(name) || name.length > 63) out.push({ field: 'metadata.name', text: 'Lower case letters, digits and "-", at most 63 (it is a label value on its backups).' });
  else if (taken.includes(name)) out.push({ field: 'metadata.name', text: `A location ${name} exists.` });
  if (!l.spec?.provider) out.push({ field: 'spec.provider', text: 'Which plugin stores the backups (aws for S3).' });
  if (!l.spec?.objectStorage?.bucket) out.push({ field: 'spec.objectStorage.bucket', text: 'Which bucket.' });
  const prefix = l.spec?.objectStorage?.prefix;
  if (prefix && (prefix.startsWith('/') || prefix.endsWith('/'))) out.push({ field: 'spec.objectStorage.prefix', text: 'No "/" at the start or the end of the prefix.' });
  for (const p of configProblems(l.spec?.provider, l.spec?.config)) out.push({ field: `spec.config.${p.key}`, text: p.text });
  for (const text of bucketClashes(l, others)) out.push({ field: 'spec.objectStorage.prefix', text });
  for (const [k, v] of [['validationFrequency', l.spec?.validationFrequency], ['backupSyncPeriod', l.spec?.backupSyncPeriod]] as const)
    if (v && !/^(\d+(\.\d+)?(ns|us|µs|ms|s|m|h))+$|^0$/.test(v)) out.push({ field: `spec.${k}`, text: `${v} is not a duration (1m, 30s, 1h).` });
  return out;
}

/** The AWS credentials file Velero reads from spec.credential. */
export function credentialsFile(accessKeyId: string, secretAccessKey: string, profile = 'default'): string {
  return `[${profile}]\naws_access_key_id=${accessKeyId.trim()}\naws_secret_access_key=${secretAccessKey.trim()}\n`;
}

/** The credentials Secret (written blind, never read back). */
export function credentialsSecret(name: string, namespace: string, file: string, key = 'cloud'): Obj {
  return {
    apiVersion: 'v1',
    kind: 'Secret',
    type: 'Opaque',
    metadata: { name, namespace, labels: { 'cellar.magesgate.com/made-by': 'cellar', 'cellar.magesgate.com/kind': 'location-credentials' } },
    stringData: { [key]: file },
  };
}

export type Kind = 's3-compatible' | 'aws' | 'ceph';

/** A new location for the wizard: the settings an S3-compatible store needs, written out. */
export function newLocation(o: { name: string; namespace: string; kind: Kind; bucket: string; prefix?: string; s3Url?: string; region?: string; secret: string; isFirst: boolean }): BackupStorageLocation {
  const config: Record<string, string> =
    o.kind === 'aws' ? { region: o.region ?? '' } : { region: o.region || (o.kind === 'ceph' ? 'us-east-1' : 'minio'), s3ForcePathStyle: 'true', s3Url: o.s3Url ?? '', checksumAlgorithm: '' };
  return {
    apiVersion: 'velero.io/v1',
    kind: 'BackupStorageLocation',
    metadata: { name: o.name, namespace: o.namespace },
    spec: {
      provider: 'aws',
      objectStorage: { bucket: o.bucket, ...(o.prefix ? { prefix: o.prefix } : {}) },
      config,
      credential: { name: o.secret, key: 'cloud' },
      // The server's default name is "default"; say it explicitly on the first location.
      ...(o.isFirst ? { default: true } : {}),
      accessMode: 'ReadWrite',
    },
  };
}

/** Empty config values matter (checksumAlgorithm: ""): drop only undefined ones. */
export function cleanConfig(c: Record<string, string | undefined> | undefined): Record<string, string> | undefined {
  if (!c) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(c)) if (v !== undefined) out[k] = v;
  return Object.keys(out).length ? out : undefined;
}

/* --------------------------------------------------- the bucket's address */

/** The S3 settings of an ObjectBucketClaim's ConfigMap (Rook): BUCKET_HOST, BUCKET_PORT, BUCKET_NAME, BUCKET_REGION. */
export function fromBucketClaim(data: Record<string, string> | undefined): { s3Url: string; bucket: string; region: string } | null {
  const host = data?.BUCKET_HOST;
  const bucket = data?.BUCKET_NAME;
  if (!host || !bucket) return null;
  const port = data?.BUCKET_PORT ?? '80';
  const tls = port === '443' || data?.BUCKET_SSL === 'true';
  const s3Url = `${tls ? 'https' : 'http'}://${host}${(tls && port === '443') || (!tls && port === '80') ? '' : `:${port}`}`;
  return { s3Url, bucket, region: data?.BUCKET_REGION || 'us-east-1' };
}

/** StorageClasses that provision buckets in this cluster's Ceph object store (Rook's bucket provisioner). */
export const isBucketClass = (sc: Obj) => /\.ceph\.rook\.io\/bucket$/.test(String((sc as any).provisioner ?? ''));

/** The ObjectBucketClaim for a new location's bucket. */
/** The bucket claims a new location can start from: those of Rook's bucket classes, by name. */
export function claimChoices(claims: Obj[], bucketClasses: string[]): { value: string; label: string; storageClass: string }[] {
  return claims
    .filter(c => bucketClasses.includes(String((c as any).spec?.storageClassName ?? '')))
    .map(c => {
      const storageClass = String((c as any).spec.storageClassName);
      const phase = (c as any).status?.phase ?? 'not bound yet';
      return { value: c.metadata.name, label: `${c.metadata.name} (${phase}, ${storageClass})`, storageClass };
    })
    .sort((a, b) => a.value.localeCompare(b.value));
}

export function bucketClaim(name: string, namespace: string, storageClass: string): Obj {
  return {
    apiVersion: 'objectbucket.io/v1alpha1',
    kind: 'ObjectBucketClaim',
    metadata: { name, namespace, labels: { 'cellar.magesgate.com/made-by': 'cellar' } },
    spec: { generateBucketName: name, storageClassName: storageClass },
  };
}

/* ------------------------------------------------------------------ CORS */

/** The CORS rule a bucket needs so the browser may fetch Velero's signed links from Headlamp's origin. */
export function corsRule(origin: string): object {
  return { CORSRules: [{ AllowedOrigins: [origin], AllowedMethods: ['GET'], AllowedHeaders: ['*'], MaxAgeSeconds: 3000 }] };
}

/** The command that sets it (S3 API), for whoever manages the bucket. */
export function corsCommand(bucket: string, endpoint: string | undefined, origin: string): string {
  const json = JSON.stringify(corsRule(origin));
  return `aws s3api put-bucket-cors --bucket ${bucket}${endpoint ? ` --endpoint-url ${endpoint}` : ''} --cors-configuration '${json}'`;
}

/* ---------------------------------------------------- default and delete */

/** Making `name` the default: the location set, and every other default unset first (Velero keeps the newest otherwise). */
export function defaultChange(locations: BackupStorageLocation[], name: string): { set: [BackupStorageLocation, BackupStorageLocation] | null; unset: [BackupStorageLocation, BackupStorageLocation][] } {
  const target = locations.find(l => l.metadata.name === name);
  const flip = (l: BackupStorageLocation, v: boolean): BackupStorageLocation => ({ ...l, spec: { ...(l.spec ?? {}), default: v } });
  return {
    set: target ? [target, flip(target, true)] : null,
    unset: locations.filter(l => l.metadata.name !== name && l.spec?.default).map(l => [l, flip(l, false)] as [BackupStorageLocation, BackupStorageLocation]),
  };
}

/**
 * A name for a location's own credentials Secret: `<location>-credentials`,
 * else with -2, -3… when another location, a snapshot location or Velero's
 * pods use that name (writing there would change their credentials).
 */
export function ownSecretName(location: string, taken: string[]): string {
  const base = `${location}-credentials`.slice(0, 240);
  const used = new Set(taken);
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}

/** Every Secret name the locations, snapshot locations and Velero's pods use, but `except` location's own reference. */
export function secretsInUse(o: { locations: BackupStorageLocation[]; snapshotLocations: Obj[]; podSecrets: string[] }, except?: string): string[] {
  return [
    ...o.locations.filter(l => l.metadata.name !== except).map(l => l.spec?.credential?.name),
    ...o.snapshotLocations.map(l => l.spec?.credential?.name),
    ...o.podSecrets,
  ].filter((x): x is string => !!x);
}

/** What depends on a location: its backups, the schedules that name it, the Secret it uses and who else uses that. */
export function dependents(name: string, o: { backups: Obj[]; schedules: Obj[]; locations: BackupStorageLocation[]; snapshotLocations: Obj[] }) {
  const loc = o.locations.find(l => l.metadata.name === name);
  const secret = loc?.spec?.credential?.name;
  return {
    backups: o.backups.filter(b => b.spec?.storageLocation === name || b.metadata.labels?.['velero.io/storage-location'] === name),
    schedules: o.schedules.filter(s => s.spec?.template?.storageLocation === name),
    secret,
    secretShared: secret ? [...o.locations.filter(l => l.metadata.name !== name && l.spec?.credential?.name === secret).map(l => l.metadata.name), ...o.snapshotLocations.filter(l => l.spec?.credential?.name === secret).map(l => l.metadata.name)] : [],
    isDefault: !!loc?.spec?.default,
  };
}
