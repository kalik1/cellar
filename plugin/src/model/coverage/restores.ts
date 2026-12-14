/*
 * Coverage of the Restores screens (built): the restore wizard's full form
 * (src/views/restores/RestoreForm.tsx) edits every field; the simple path
 * on top writes the source, namespaces, labels, mapping, policy and volumes.
 */

import { cover, FieldCover } from './types';

const W = 'Restore wizard, full form';

export const RESTORE: FieldCover[] = [
  cover('spec.backupName', 'restores', `${W}: from which backup`, 'edit', 'done'),
  cover('spec.scheduleName', 'restores', `${W}: from the newest backup of a schedule`, 'edit', 'done'),
  cover('spec.includedNamespaces', 'restores', `${W}: what to restore`, 'edit', 'done', true),
  cover('spec.excludedNamespaces', 'restores', `${W}: what to restore`, 'edit', 'done', true),
  cover('spec.includedResources', 'restores', `${W}: resources`, 'edit', 'done', true),
  cover('spec.excludedResources', 'restores', `${W}: resources`, 'edit', 'done', true),
  cover('spec.includeClusterResources', 'restores', `${W}: cluster resources`, 'edit', 'done'),
  cover('spec.namespaceMapping', 'restores', `${W}: the mapping`, 'edit', 'done', true),
  cover('spec.labelSelector', 'restores', `${W}: labels`, 'edit', 'done', true),
  cover('spec.orLabelSelectors', 'restores', `${W}: labels (any of)`, 'edit', 'done', true),
  cover('spec.restorePVs', 'restores', `${W}: volumes`, 'edit', 'done'),
  cover('spec.restoreStatus', 'restores', `${W}: restore the status of`, 'edit', 'done', true),
  cover('spec.preserveNodePorts', 'restores', `${W}: Services`, 'edit', 'done'),
  cover('spec.existingResourcePolicy', 'restores', `${W}: objects that exist`, 'edit', 'done'),
  cover('spec.existingVolumeDataPolicy', 'restores', `${W}: volumes that exist (in-place)`, 'edit', 'done'),
  cover('spec.allowExistingVolumeMismatch', 'restores', `${W}: volumes that exist (in-place)`, 'edit', 'done'),
  cover('spec.hooks', 'restores', `${W}: hooks`, 'edit', 'done', true),
  cover('spec.itemOperationTimeout', 'restores', `${W}: advanced`, 'edit', 'done'),
  cover('spec.csiSnapshotTimeout', 'restores', `${W}: advanced`, 'edit', 'done'),
  cover('spec.resourceModifier', 'restores', `${W}: resource modifiers`, 'edit', 'done', true),
  cover('spec.skipDefaultResourceModifier', 'restores', `${W}: resource modifiers`, 'edit', 'done'),
  cover('spec.resourcePolicy', 'restores', `${W}: policies`, 'edit', 'done', true),
  cover('spec.uploaderConfig', 'restores', `${W}: volume data`, 'edit', 'done', true),
];
