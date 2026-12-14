/*
 * The ConfigMaps Velero reads, and their keys (spec §4.1 "every key of the
 * ConfigMaps Velero reads"): not in a CRD, so listed by hand from the
 * v1.19 docs (research.md §3). Pending (agents B and C flip them).
 */

import { View } from '../../shell/nav';
import { CoverageStatus } from './types';

export interface ConfigMapCover {
  configMap: string;
  key: string;
  view: View;
  where: string;
  status: CoverageStatus;
}

const k = (configMap: string, view: View, where: string, keys: string[]): ConfigMapCover[] => keys.map(key => ({ configMap, key, view, where, status: 'pending' }));

export const CONFIGMAP_KEYS: ConfigMapCover[] = [
  ...k('node agent (--node-agent-configmap)', 'movement', 'Node agent settings', [
    'loadConcurrency',
    'loadAffinity',
    'podResources',
    'priorityClassName',
    'backupPVC',
    'restorePVC',
    'privilegedFsBackup',
    'cachePVC',
    'podLabels',
    'podAnnotations',
    'tolerations',
    'csiSnapshotMetadataServiceConfigs',
  ]),
  ...k('repository maintenance (--repo-maintenance-job-configmap)', 'repositories', 'Maintenance settings', ['global', '<namespace>-<location>-kopia']),
  ...k('backup repository (--backup-repository-configmap)', 'repositories', 'Repository settings', ['cacheLimitMB', 'fullMaintenanceInterval']),
  ...k('resource policies (Backup spec.resourcePolicy, --global-backup-volume-policies-configmap)', 'volumes', 'Volume policies', ['version', 'volumePolicies', 'includeExcludePolicy']),
  // Built (agent B): the resource modifier editor of the Restores screen.
  ...k('resource modifiers (Restore spec.resourceModifier, --default-resource-modifier-configmap)', 'restores', 'Restores, changes on the way in: resource modifiers', ['version', 'resourceModifierRules']).map(c => ({ ...c, status: 'done' as const })),
  ...k('storage class mapping (label velero.io/change-storage-class: RestoreItemAction)', 'restores', 'Restores, changes on the way in: storage class mapping', ['<storage class in the backup>']).map(c => ({ ...c, status: 'done' as const })),
  ...k('image mapping (label velero.io/change-image-name: RestoreItemAction)', 'restores', 'Restores, changes on the way in: image mapping', ['<rule name>: "<old part>,<new part>"']).map(c => ({ ...c, status: 'done' as const })),
];
