/*
 * Coverage of the Data movement screen (built): these specs are written by
 * Velero (shown on a transfer's page, movement/<Kind>/<name>), except
 * spec.cancel (Cancel, on the list and the page).
 */

import { cover, FieldCover } from './types';

const transfer = (kind: string): FieldCover[] => [
  cover('spec', 'movement', `${kind}: details`, 'show', 'done', true),
  cover('spec.cancel', 'movement', `${kind}: Cancel`, 'edit', 'done'),
];

export const DATA_UPLOAD = transfer('Upload');
export const DATA_DOWNLOAD = transfer('Download');
export const POD_VOLUME_BACKUP = transfer('File copy');
export const POD_VOLUME_RESTORE = transfer('File restore');
