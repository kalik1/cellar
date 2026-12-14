/*
 * Coverage of the Schedules screen (built): the schedule form
 * (src/views/schedules/ScheduleForm.tsx) edits every field, the template
 * through the Backup form (prefix spec.template); protection plans edit
 * the time, volumes, location and how long of their schedules. The
 * template (spec.template) takes the Backup entries, see
 * src/model/coverage.ts.
 */

import { cover, FieldCover } from './types';

export const SCHEDULE_OWN: FieldCover[] = [
  cover('spec.schedule', 'schedules', 'Schedule form: When, runs (cron builder and raw text); plan page: times', 'edit', 'done'),
  cover('spec.paused', 'schedules', 'Schedule page and plan page: Pause, Resume; schedule form: paused', 'edit', 'done'),
  cover('spec.skipImmediately', 'schedules', 'Schedule form: skip a run due at once; Resume: skip that backup', 'edit', 'done'),
  cover('spec.template', 'schedules', 'Schedule form: what each backup does (the backup form, below)', 'edit', 'done'),
  cover('spec.useOwnerReferencesInBackup', 'schedules', 'Schedule form: its backups belong to it', 'edit', 'done'),
];

/** Status of the template's fields on the Schedules screen. */
export const SCHEDULE_TEMPLATE_STATUS: 'done' | 'pending' = 'done';
