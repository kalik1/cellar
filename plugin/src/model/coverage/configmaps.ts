/*
 * The ConfigMaps Velero reads, and their keys (spec §4.1 "every key of the
 * ConfigMaps Velero reads"): not in a CRD, so listed by hand from the
 * v1.19 code (research.md §3 has the docs).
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

const k = (configMap: string, view: View, where: string, keys: string[], status: CoverageStatus = 'pending'): ConfigMapCover[] =>
  keys.map(key => ({ configMap, key, view, where, status }));

// The keys are Velero 1.19.0's code (pkg/types/node_agent.go, pkg/types/repo_maintenance.go,
// the backup repository controller, internal/resourcepolicies), which wins over the docs:
// cachePVC holds residentThresholdInMB (the docs say thresholdInGB).
export const CONFIGMAP_KEYS: ConfigMapCover[] = [
  ...k(
    'node agent (--node-agent-configmap)',
    'movement',
    'Data movement: Node agent settings',
    [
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
    ],
    'done'
  ),
  ...k('repository maintenance (--repo-maintenance-job-configmap)', 'repositories', 'Repositories: Maintenance settings, data keys', ['global', '<namespace>-<location>-kopia'], 'done'),
  ...k(
    'repository maintenance (--repo-maintenance-job-configmap)',
    'repositories',
    'Repositories: Maintenance settings, per key',
    ['keepLatestMaintenanceJobs', 'podResources', 'loadAffinity', 'priorityClassName', 'podLabels', 'podAnnotations', 'tolerations'],
    'done'
  ),
  ...k('backup repository (--backup-repository-configmap)', 'repositories', 'Repositories: Repository settings', ['kopia', 'cacheLimitMB', 'fullMaintenanceInterval'], 'done'),
  ...k(
    'resource policies (Backup spec.resourcePolicy, --global-backup-volume-policies-configmap)',
    'volumes',
    'Volumes: Volume policies (filters as YAML)',
    ['version', 'volumePolicies', 'includeExcludePolicy', 'clusterScopedFilterPolicy', 'namespacedFilterPolicies'],
    'done'
  ),
  ...k('resource modifiers (Restore spec.resourceModifier, --default-resource-modifier-configmap)', 'restores', 'Restores, changes on the way in: resource modifiers', ['version', 'resourceModifierRules'], 'done'),
  ...k('storage class mapping (label velero.io/change-storage-class: RestoreItemAction)', 'restores', 'Restores, changes on the way in: storage class mapping', ['<storage class in the backup>'], 'done'),
  ...k('image mapping (label velero.io/change-image-name: RestoreItemAction)', 'restores', 'Restores, changes on the way in: image mapping', ['<rule name>: "<old part>,<new part>"'], 'done'),
];
