/* Coverage of the Restores screens: pending (agent B or C flips it). */

import { cover, FieldCover } from './types';

const W = 'Restore wizard, full form';

export const RESTORE: FieldCover[] = [
  cover('spec.backupName', 'restores', `${W}: from which backup`, 'edit', 'pending'),
  cover('spec.scheduleName', 'restores', `${W}: from the newest backup of a schedule`, 'edit', 'pending'),
  cover('spec.includedNamespaces', 'restores', `${W}: what to restore`, 'edit', 'pending', true),
  cover('spec.excludedNamespaces', 'restores', `${W}: what to restore`, 'edit', 'pending', true),
  cover('spec.includedResources', 'restores', `${W}: resources`, 'edit', 'pending', true),
  cover('spec.excludedResources', 'restores', `${W}: resources`, 'edit', 'pending', true),
  cover('spec.includeClusterResources', 'restores', `${W}: cluster resources`, 'edit', 'pending'),
  cover('spec.namespaceMapping', 'restores', `${W}: the mapping`, 'edit', 'pending', true),
  cover('spec.labelSelector', 'restores', `${W}: labels`, 'edit', 'pending', true),
  cover('spec.orLabelSelectors', 'restores', `${W}: labels (any of)`, 'edit', 'pending', true),
  cover('spec.restorePVs', 'restores', `${W}: volumes`, 'edit', 'pending'),
  cover('spec.restoreStatus', 'restores', `${W}: restore the status of`, 'edit', 'pending', true),
  cover('spec.preserveNodePorts', 'restores', `${W}: Services`, 'edit', 'pending'),
  cover('spec.existingResourcePolicy', 'restores', `${W}: objects that exist`, 'edit', 'pending'),
  cover('spec.existingVolumeDataPolicy', 'restores', `${W}: volumes that exist (in-place)`, 'edit', 'pending'),
  cover('spec.allowExistingVolumeMismatch', 'restores', `${W}: volumes that exist (in-place)`, 'edit', 'pending'),
  cover('spec.hooks', 'restores', `${W}: hooks`, 'edit', 'pending', true),
  cover('spec.itemOperationTimeout', 'restores', `${W}: advanced`, 'edit', 'pending'),
  cover('spec.csiSnapshotTimeout', 'restores', `${W}: advanced`, 'edit', 'pending'),
  cover('spec.resourceModifier', 'restores', `${W}: resource modifiers`, 'edit', 'pending', true),
  cover('spec.skipDefaultResourceModifier', 'restores', `${W}: resource modifiers`, 'edit', 'pending'),
  cover('spec.resourcePolicy', 'restores', `${W}: policies`, 'edit', 'pending', true),
  cover('spec.uploaderConfig', 'restores', `${W}: volume data`, 'edit', 'pending', true),
];
