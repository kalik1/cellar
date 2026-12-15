/*
 * What the Velero server's Deployment and the node-agent DaemonSet tell
 * without asking the server: version (image tag), plugins (initContainers),
 * server flags (container args), node agents ready per node, and who
 * installed it (Helm, k4all). A ServerStatusRequest says more, but it is a
 * create, which a viewer may not do; this needs only reads.
 */

import { parseGoDuration } from './format';
import { ownedByK4all } from './ownership';
import { Obj } from './types';

/** Velero's own defaults at v1.19.0 (pkg/cmd/server/config/config.go), used when a flag is not given. */
export const SERVER_DEFAULTS = {
  backupTTLms: 30 * 24 * 3_600_000,
  csiSnapshotTimeoutMs: 10 * 60_000,
  itemOperationTimeoutMs: 4 * 3_600_000,
  uploaderType: 'kopia',
  volumeGroupLabelKey: 'velero.io/volume-group',
} as const;

export type Flags = Record<string, string | true>;

/**
 * Flags of a Go command line: "--a=b", "--a b" (when b is not a flag),
 * "--bool". Positional words (the "server" subcommand) are skipped.
 */
export function parseFlags(args: string[] | undefined): Flags {
  const out: Flags = {};
  const a = args ?? [];
  for (let i = 0; i < a.length; i++) {
    const w = a[i];
    if (!w.startsWith('-')) continue;
    const body = w.replace(/^--?/, '');
    const eq = body.indexOf('=');
    if (eq >= 0) out[body.slice(0, eq)] = body.slice(eq + 1);
    else if (i + 1 < a.length && !a[i + 1].startsWith('-') && !BOOL_FLAGS.has(body)) out[body] = a[++i];
    else out[body] = true;
  }
  return out;
}

/** Velero's boolean flags, so "--flag value" is not misread for them. */
const BOOL_FLAGS = new Set([
  'default-snapshot-move-data',
  'default-volumes-to-fs-backup',
  'restore-only',
  'disable-informer-cache',
  'schedule-skip-immediately',
]);

const flagBool = (f: Flags, k: string): boolean => f[k] === true || f[k] === 'true';
const flagStr = (f: Flags, k: string): string | undefined => (typeof f[k] === 'string' ? (f[k] as string) : undefined);

export interface Plugin {
  name: string;
  image: string;
}

export interface NodeAgents {
  /** The DaemonSet exists. */
  present: boolean;
  /** Secrets its pods use (volumes, env): the server's credentials, for locations that name none. */
  secrets: string[];
  desired: number;
  ready: number;
  flags: Flags;
  /** --node-agent-configmap */
  configMap?: string;
}

/**
 * The service accounts Cellar's hooks policy (cellar-backup-hooks,
 * distribution/rbac.yaml) lets create a Backup with hooks by name: the Helm
 * chart's for the release velero, and `velero install`'s. Velero under any
 * other account needs create on backuphooks for its schedules' hooks.
 */
export const HOOKS_POLICY_ACCOUNTS = ['velero-server', 'velero'] as const;

/** Cellar's hooks policy lets this account's Backups with hooks through by name. */
export function hooksPolicyNamesAccount(account: string | undefined): boolean {
  return (HOOKS_POLICY_ACCOUNTS as readonly string[]).includes(account ?? '');
}

export interface ServerInfo {
  /** The Deployment was found. */
  found: boolean;
  name?: string;
  /** The server pod's service account: serviceAccountName, else the namespace's default. */
  account?: string;
  namespace?: string;
  image?: string;
  /** From the image tag: "v1.19.0". */
  version?: string;
  available: boolean;
  /** Ready replicas / wanted. */
  ready: number;
  replicas: number;
  plugins: Plugin[];
  flags: Flags;
  features: string[];
  csiEnabled: boolean;
  /** What a backup gets when it does not say (the server flags). */
  defaults: {
    backupTTLms: number;
    snapshotMoveData: boolean;
    volumesToFsBackup: boolean;
    /** --schedule-skip-immediately: a resumed (or new) schedule whose skipImmediately is unset skips the run due at once. */
    scheduleSkipImmediately: boolean;
    csiSnapshotTimeoutMs: number;
    itemOperationTimeoutMs: number;
    uploaderType: string;
    volumeGroupLabelKey: string;
  };
  configMaps: {
    resourcePolicies?: string;
    globalVolumePolicies?: string;
    defaultResourceModifier?: string;
    repoMaintenance?: string;
    backupRepository?: string;
  };
  /** Secrets the server's pod uses (volumes, env): its credentials, the default of every location that names none. */
  secrets: string[];
  /** Installed by a Helm release (its name), and whether the k4all operator applies the Deployment. */
  helmRelease?: string;
  k4all: boolean;
}

/** The container that runs the server: named velero, else the first. */
function serverContainer(d: Obj | null | undefined): any {
  const cs: any[] = d?.spec?.template?.spec?.containers ?? [];
  return cs.find(c => c?.name === 'velero') ?? cs[0];
}

/** The tag of an image reference ("velero/velero:v1.19.0@sha256:…" → "v1.19.0"). */
export function imageTag(image: string | undefined): string | undefined {
  if (!image) return undefined;
  const noDigest = image.split('@')[0];
  const slash = noDigest.lastIndexOf('/');
  const colon = noDigest.lastIndexOf(':');
  return colon > slash ? noDigest.slice(colon + 1) : undefined;
}

/** A plugin's name from its image ("velero/velero-plugin-for-aws:v1.15.0" → "velero-plugin-for-aws"). */
function pluginName(c: any): string {
  const img: string = c?.image ?? '';
  const repo = img.split('@')[0].replace(/:[^/:]*$/, '');
  return repo.split('/').pop() || c?.name || 'plugin';
}

/**
 * The Secrets a pod template uses: secret and projected volumes, env and
 * envFrom of every container. The Helm chart and `velero install` mount the
 * server's credentials (cloud-credentials, or the release's Secret) so.
 */
export function podSecrets(template: any): string[] {
  const spec = template?.spec ?? {};
  const out = new Set<string>();
  for (const v of spec.volumes ?? []) {
    if (v?.secret?.secretName) out.add(v.secret.secretName);
    for (const src of v?.projected?.sources ?? []) if (src?.secret?.name) out.add(src.secret.name);
  }
  for (const c of [...(spec.initContainers ?? []), ...(spec.containers ?? [])]) {
    for (const e of c?.env ?? []) if (e?.valueFrom?.secretKeyRef?.name) out.add(e.valueFrom.secretKeyRef.name);
    for (const e of c?.envFrom ?? []) if (e?.secretRef?.name) out.add(e.secretRef.name);
  }
  return [...out].sort();
}

export function serverInfo(d: Obj | null | undefined): ServerInfo {
  const c = serverContainer(d);
  const flags = parseFlags([...(c?.command ?? []), ...(c?.args ?? [])]);
  const features = (flagStr(flags, 'features') ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  const dur = (k: string, def: number) => parseGoDuration(flagStr(flags, k)) ?? def;
  const labels = d?.metadata?.labels ?? {};
  return {
    found: !!d,
    name: d?.metadata?.name,
    namespace: d?.metadata?.namespace,
    account: d ? d.spec?.template?.spec?.serviceAccountName || d.spec?.template?.spec?.serviceAccount || 'default' : undefined,
    image: c?.image,
    version: imageTag(c?.image),
    available: (d?.status?.availableReplicas ?? 0) > 0,
    ready: d?.status?.readyReplicas ?? 0,
    replicas: d?.spec?.replicas ?? 1,
    plugins: (d?.spec?.template?.spec?.initContainers ?? []).map((ic: any) => ({ name: pluginName(ic), image: ic.image ?? '' })),
    flags,
    features,
    csiEnabled: features.includes('EnableCSI'),
    defaults: {
      backupTTLms: dur('default-backup-ttl', SERVER_DEFAULTS.backupTTLms),
      snapshotMoveData: flagBool(flags, 'default-snapshot-move-data'),
      volumesToFsBackup: flagBool(flags, 'default-volumes-to-fs-backup'),
      scheduleSkipImmediately: flagBool(flags, 'schedule-skip-immediately'),
      csiSnapshotTimeoutMs: SERVER_DEFAULTS.csiSnapshotTimeoutMs,
      itemOperationTimeoutMs: dur('default-item-operation-timeout', SERVER_DEFAULTS.itemOperationTimeoutMs),
      uploaderType: flagStr(flags, 'uploader-type') ?? SERVER_DEFAULTS.uploaderType,
      volumeGroupLabelKey: flagStr(flags, 'volume-group-snapshot-label-key') ?? SERVER_DEFAULTS.volumeGroupLabelKey,
    },
    configMaps: {
      resourcePolicies: flagStr(flags, 'resource-policies-configmap'),
      globalVolumePolicies: flagStr(flags, 'global-backup-volume-policies-configmap'),
      defaultResourceModifier: flagStr(flags, 'default-resource-modifier-configmap'),
      repoMaintenance: flagStr(flags, 'repo-maintenance-job-configmap'),
      backupRepository: flagStr(flags, 'backup-repository-configmap'),
    },
    secrets: podSecrets(d?.spec?.template),
    helmRelease: labels['app.kubernetes.io/managed-by'] === 'Helm' ? labels['app.kubernetes.io/instance'] ?? 'velero' : undefined,
    k4all: ownedByK4all(d, 'spec.template.spec.containers'),
  };
}

/** The node agents: the DaemonSet's counts and flags. */
export function nodeAgents(ds: Obj | null | undefined): NodeAgents {
  const cs: any[] = ds?.spec?.template?.spec?.containers ?? [];
  const c = cs.find(x => x?.name === 'node-agent') ?? cs[0];
  const flags = parseFlags([...(c?.command ?? []), ...(c?.args ?? [])]);
  return {
    present: !!ds,
    secrets: podSecrets(ds?.spec?.template),
    desired: ds?.status?.desiredNumberScheduled ?? 0,
    ready: ds?.status?.numberReady ?? 0,
    flags,
    configMap: flagStr(flags, 'node-agent-configmap'),
  };
}

/** Whether a Deployment runs the Velero server: its container image is velero/velero, or it is named velero with Velero's component label. */
export function isVeleroServer(d: Obj): boolean {
  const c = serverContainer(d);
  const repo = String(c?.image ?? '')
    .split('@')[0]
    .replace(/:[^/:]*$/, '');
  if (/(^|\/)velero\/velero$/.test(repo)) return true;
  const args: string[] = [...(c?.command ?? []), ...(c?.args ?? [])];
  return d.metadata.labels?.component === 'velero' && args.includes('server');
}
