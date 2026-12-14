/*
 * Coverage of the Schedules screen: pending (agent B flips it). The
 * template (spec.template) takes the Backup entries, see
 * src/model/coverage.ts.
 */

import { cover, FieldCover } from './types';

export const SCHEDULE_OWN: FieldCover[] = [
  cover('spec.schedule', 'schedules', 'Schedule form: when', 'edit', 'pending'),
  cover('spec.paused', 'schedules', 'Schedule list and page: Pause, Resume', 'edit', 'pending'),
  cover('spec.skipImmediately', 'schedules', 'Schedule form: skip the first run', 'edit', 'pending'),
  cover('spec.template', 'schedules', 'Schedule form: what each backup does (the backup form, below)', 'edit', 'pending'),
  cover('spec.useOwnerReferencesInBackup', 'schedules', 'Schedule form: delete its backups with it', 'edit', 'pending'),
];

/** Status of the template's fields on the Schedules screen. */
export const SCHEDULE_TEMPLATE_STATUS: 'done' | 'pending' = 'pending';
