/*
 * Coverage of the Data movement screen: these specs are written by Velero
 * (shown, not edited) except spec.cancel. Pending (agent B or C flips it);
 * the backup page already shows DataUploads and PodVolumeBackups.
 */

import { cover, FieldCover } from './types';

const transfer = (kind: string): FieldCover[] => [
  cover('spec', 'movement', `${kind}: details`, 'show', 'pending', true),
  cover('spec.cancel', 'movement', `${kind}: Cancel`, 'edit', 'pending'),
];

export const DATA_UPLOAD = transfer('Upload');
export const DATA_DOWNLOAD = transfer('Download');
export const POD_VOLUME_BACKUP = transfer('File copy');
export const POD_VOLUME_RESTORE = transfer('File restore');
