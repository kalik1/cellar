/*
 * Every flag of `velero server` and `velero node-agent server` at v1.19.0
 * (pkg/cmd/server/config/config.go, pkg/cmd/cli/nodeagent/server.go, the
 * persistent flags of pkg/cmd/velero/velero.go) in plain words, with
 * Velero's default, for the Server screen. Flags Cellar does not know (a
 * newer Velero, klog's own) are shown as they are.
 */

import { goDurationWords } from './format';
import { Flags } from './server';

export interface FlagDef {
  flag: string;
  words: string;
  /** Velero's default, in words ("" when none). */
  def: string;
  kind: 'duration' | 'bool' | 'text' | 'number' | 'list' | 'configmap';
  /** k4all's ClusterConfig sets it (spec.features.velero). */
  k4all?: string;
  deprecated?: boolean;
}

const F = (flag: string, words: string, def: string, kind: FlagDef['kind'] = 'text', extra: Partial<FlagDef> = {}): FlagDef => ({ flag, words, def, kind, ...extra });

export const SERVER_FLAGS: FlagDef[] = [
  F('features', 'Feature flags (EnableCSI turns on CSI snapshots)', 'none', 'list'),
  F('uploader-type', 'How volume data is copied (Kopia; Restic is gone in 1.19)', 'kopia'),
  F('default-backup-ttl', 'How long a backup is kept when it does not say', '30 days', 'duration', { k4all: 'defaults.backupTTL' }),
  F('default-snapshot-move-data', 'Backups copy their snapshots out by default (Snapshot and copy)', 'off', 'bool', { k4all: 'defaults.volumeMethod' }),
  F('default-volumes-to-fs-backup', 'Backups copy volumes as files by default (File copy)', 'off', 'bool', { k4all: 'defaults.volumeMethod' }),
  F('default-backup-storage-location', 'The storage location used when a backup names none (deprecated: mark a location default instead)', 'default', 'text', { deprecated: true }),
  F('default-volume-snapshot-locations', 'Default snapshot location per provider', 'none', 'list'),
  F('default-item-operation-timeout', 'How long volume data copies may run before Velero gives up', '4 hours', 'duration'),
  F('fs-backup-timeout', 'How long a file copy of a volume may run', '4 hours', 'duration'),
  F('resource-timeout', 'How long Velero waits for other steps', '10 minutes', 'duration'),
  F('terminating-resource-timeout', 'How long a restore waits for volumes and namespaces being deleted', '10 minutes', 'duration'),
  F('backup-sync-period', 'How often Velero reads the storage locations for backups made elsewhere', '1 minute', 'duration'),
  F('store-validation-frequency', 'How often Velero checks the storage locations', '1 minute', 'duration'),
  F('garbage-collection-frequency', 'How often expired backups are deleted', '1 hour', 'duration'),
  F('item-operation-sync-frequency', 'How often Velero checks running volume data copies', '10 seconds', 'duration'),
  F('default-repo-maintain-frequency', 'How often repositories are maintained by default', '1 hour for Kopia', 'duration'),
  F('repo-maintenance-job-configmap', 'Settings of the repository maintenance Jobs', 'none', 'configmap'),
  F('backup-repository-configmap', 'Settings of new backup repositories (cache, full maintenance interval)', 'none', 'configmap'),
  F('global-backup-volume-policies-configmap', 'Volume policies added to every backup', 'none', 'configmap'),
  F('default-resource-modifier-configmap', 'Resource modifiers applied to every restore that names none', 'none', 'configmap'),
  F('concurrent-backups', 'How many backups run at once', '1', 'number'),
  F('item-block-worker-count', 'Workers that back up groups of objects', '1', 'number'),
  F('schedule-skip-immediately', 'A new or resumed schedule waits for its next time instead of running at once', 'off', 'bool'),
  F('restore-resource-priorities', 'The order in which a restore creates kinds', "Velero's list", 'list'),
  F('volume-group-snapshot-label-key', 'The PVC label that groups volumes into one group snapshot', 'velero.io/volume-group'),
  F('disable-controllers', 'Velero controllers turned off', 'none', 'list'),
  F('restore-only', 'Restores only: no backups, schedules or expiry (deprecated: use read-only locations)', 'off', 'bool', { deprecated: true }),
  F('disable-informer-cache', 'Restores read objects without the cache (faster when many exist, more memory)', 'off', 'bool'),
  F('max-concurrent-k8s-connections', 'Connections to the API server at most', '30', 'number'),
  F('max-backup-extraction-size', 'Largest backup a restore unpacks (MB)', '16 GB', 'number'),
  F('client-qps', 'Requests per second to the API server', '100', 'number'),
  F('client-burst', 'Requests in a burst to the API server', '100', 'number'),
  F('client-page-size', 'Page size when listing objects for a backup', '500', 'number'),
  F('log-level', 'Log level', 'info'),
  F('log-format', 'Log format', 'text'),
  F('metrics-address', 'Prometheus metrics address', ':8085'),
  F('profiler-address', 'Profiler address', 'localhost:6060'),
  F('plugin-dir', 'Where the plugins are', '/plugins'),
  F('namespace', "Velero's namespace", 'from VELERO_NAMESPACE'),
  F('colorized', 'Coloured CLI output', 'on', 'bool'),
];

export const NODE_AGENT_FLAGS: FlagDef[] = [
  F('features', 'Feature flags', 'none', 'list'),
  F('node-agent-configmap', 'Node agent settings (concurrency, affinity, resources, backup volumes…)', 'none', 'configmap'),
  F('backup-repository-configmap', 'Backup repository settings', 'none', 'configmap'),
  F('data-mover-prepare-timeout', 'How long preparing a volume for a copy may take', '30 minutes', 'duration'),
  F('resource-timeout', 'How long the node agent waits for other steps', '10 minutes', 'duration'),
  F('log-level', 'Log level', 'info'),
  F('log-format', 'Log format', 'text'),
  F('metrics-address', 'Prometheus metrics address', ':8085'),
];

export interface FlagRow {
  def?: FlagDef;
  flag: string;
  /** The value set on the command line, or undefined (Velero's default). */
  value?: string | true;
  /** In words: the value or the default. */
  shown: string;
  set: boolean;
}

/** The flags of a command line, known ones first (in table order), then the others. */
export function flagRows(flags: Flags, table: FlagDef[], onlySet = false): FlagRow[] {
  const rows: FlagRow[] = [];
  for (const d of table) {
    const v = flags[d.flag];
    if (onlySet && v === undefined) continue;
    rows.push({ def: d, flag: d.flag, value: v, set: v !== undefined, shown: v === undefined ? `${d.def} (Velero's default)` : valueWords(d, v) });
  }
  for (const [k, v] of Object.entries(flags))
    if (!table.some(d => d.flag === k) && !['server', 'node-agent'].includes(k)) rows.push({ flag: k, value: v, set: true, shown: v === true ? 'on' : String(v) });
  return rows;
}

function valueWords(d: FlagDef, v: string | true): string {
  if (v === true) return 'on';
  if (d.kind === 'bool') return v === 'false' ? 'off' : v === 'true' ? 'on' : v;
  if (d.kind === 'duration') {
    const w = goDurationWords(v);
    return w === v ? v : `${w} (${v})`;
  }
  return v;
}
