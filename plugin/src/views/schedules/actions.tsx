/*
 * What can be done to a schedule: pause, resume (saying that Velero backs
 * up at once when a run passed while paused, and offering to skip it),
 * delete (what happens to its backups), back up now from it, and the same
 * for a protection plan as a unit. Every write goes through the change
 * preview.
 */

import React from 'react';
import { VeleroData } from '../../api/velero';
import { dateTime, relative } from '../../model/format';
import { backupsOf } from '../../model/runs';
import { dueEffect, paused, PLAN_LABEL, resumed, skipsImmediately } from '../../model/scheduleSpec';
import { Schedule } from '../../model/types';
import { hrefFor, View } from '../../shell/nav';
import { previewChange } from '../../ui/ChangeDialog';
import { confirm } from '../../ui/dialogs';
import { Mono } from '../../ui/kit';
import { BACKUP_REASON } from '../../ui/reasons';
import { hasHooks } from '../backups/BackupForm';

/** A schedule's page; a schedule named like a route word ("new", "plan") always carries its tab. */
export function scheduleLink(name: string, tab?: string): string {
  return hrefFor('schedules' as View, name, tab ?? (['new', 'plan'].includes(name) ? 'runs' : undefined));
}

export const planHref = (plan: string) => hrefFor('schedules', 'plan', plan);
export const newPlanHref = () => hrefFor('schedules', 'new');
export const newScheduleHref = () => hrefFor('schedules', 'new', undefined, undefined, { mode: 'schedule' });

export const MANAGE_REASON = 'Your role cannot change schedules (cellar-admin)';

/** Why schedules cannot be changed, or null. */
export const manageReason = (v: VeleroData) => (v.permissions.manageSchedules === false ? MANAGE_REASON : null);

/** Why "Back up now" from this schedule cannot be used, or null. */
export function backUpNowReason(v: VeleroData, s: Schedule): string | null {
  if (v.permissions.createBackup === false) return BACKUP_REASON;
  if (hasHooks(s.spec?.template?.hooks) && v.permissions.useHooks === false) return 'Its backups run hooks, which your role cannot set (cellar-admin)';
  if (s.status?.phase === 'FailedValidation') return 'Velero refuses this schedule: fix it first';
  return null;
}

export function pauseSchedule(v: VeleroData, s: Schedule) {
  return previewChange({
    title: `Pause ${s.metadata.name}`,
    op: 'update',
    before: s,
    after: paused(s),
    action: 'Pause',
    consequences: [
      'No backup starts from it until you resume it. Its backups stay, each until its time.',
      'Velero does not record when a schedule was paused: the runs it skips meanwhile show as missed.',
    ],
  });
}

/** Resume: when a run passed while paused, Velero backs up at once; the user chooses whether to skip it. */
export async function resumeSchedule(v: VeleroData, s: Schedule, now = Date.now()) {
  const e = dueEffect(s, s.spec?.schedule, now);
  // What Velero would do without a choice: the schedule's field, else the server's flag. The choice is written either way.
  let skip = skipsImmediately(s, v.server.defaults.scheduleSkipImmediately);
  if (e.runsNow) {
    const r = await confirm({
      title: `Resume ${s.metadata.name}`,
      body: (
        <p>
          A run was due {e.dueSince ? `${dateTime(e.dueSince, now)} (${relative(e.dueSince, now)})` : 'while it was paused'}: Velero backs up at once when it is
          resumed, within a minute.
        </p>
      ),
      option: {
        label: 'Skip that backup: start at the next run',
        initial: skip,
        help: `${e.nextIfSkipped ? `The next run is then ${dateTime(e.nextIfSkipped, now)} (${relative(e.nextIfSkipped, now)}). ` : ''}Velero field: skipImmediately${
          (s.spec?.skipImmediately ?? null) === null ? `; unset, the server's flag would ${v.server.defaults.scheduleSkipImmediately ? 'skip it' : 'not skip it'}` : ''
        }.`,
      },
      confirm: 'Continue',
    });
    if (!r) return false;
    skip = r.option;
  }
  return previewChange({
    title: `Resume ${s.metadata.name}`,
    op: 'update',
    before: s,
    after: resumed(s, skip),
    action: 'Resume',
    consequences: [
      e.runsNow && !skip
        ? 'Velero starts a backup from it within a minute (a run passed while it was paused), then follows its schedule.'
        : `Velero follows its schedule again${e.next || e.nextIfSkipped ? `: next run ${dateTime((skip ? e.nextIfSkipped : e.next) ?? 0, now)}` : ''}.`,
      ...(skip
        ? ['skipImmediately is set: Velero sets it back to false when it skips the run.']
        : (s.spec?.skipImmediately ?? null) === null
        ? ["skipImmediately: false is written: unset, the server's flag would decide."]
        : []),
    ],
  });
}

/** What deleting a schedule does to its backups, in words. */
export function deleteConsequences(v: VeleroData, s: Schedule): React.ReactNode[] {
  const mine = backupsOf(s, v.backups.items).length;
  const owner = !!s.spec?.useOwnerReferencesInBackup;
  const out: React.ReactNode[] = ['No backup starts from it any more.'];
  if (!mine) out.push('It has no backup.');
  else if (owner)
    out.push(
      <>
        Its {mine} {mine === 1 ? 'backup is' : 'backups are'} owned by it (<Mono>useOwnerReferencesInBackup</Mono>): Kubernetes deletes {mine === 1 ? 'its Backup object' : 'their Backup objects'} with it.
        Their files stay in the storage location and Velero lists them again at its next sync (within a minute by default), no longer owned: nothing is lost, each is kept until its time.
      </>
    );
  else out.push(mine === 1 ? 'Its backup stays, kept until its time, and can still be restored.' : `Its ${mine} backups stay, each kept until its time, and can still be restored.`);
  const plan = s.metadata.labels?.[PLAN_LABEL];
  if (plan) out.push(`It is part of the protection plan ${plan}: the plan keeps its other schedules.`);
  return out;
}

export function deleteSchedule(v: VeleroData, s: Schedule, onDone?: () => void) {
  return previewChange({
    title: `Delete schedule ${s.metadata.name}`,
    op: 'delete',
    before: s,
    danger: true,
    action: 'Delete schedule',
    typeToConfirm: s.metadata.name,
    consequences: deleteConsequences(v, s),
    until: { type: 'gone', kind: 'Schedule', namespace: v.ns, name: s.metadata.name },
    onDone: () => {
      onDone?.();
    },
  });
}

/* ---------------------------------------------------------------- plans */

export function pausePlan(v: VeleroData, plan: string, list: Schedule[], pause: boolean) {
  const changing = list.filter(s => !!s.spec?.paused !== pause);
  if (!changing.length) return Promise.resolve(false);
  const [main, ...rest] = changing;
  const next = (s: Schedule) => (pause ? paused(s) : resumed(s, true));
  return previewChange({
    title: `${pause ? 'Pause' : 'Resume'} plan ${plan}`,
    op: 'update',
    before: main,
    after: next(main),
    others: rest.map(s => ({ op: 'update' as const, before: s, after: next(s) })),
    action: pause ? 'Pause plan' : 'Resume plan',
    consequences: pause
      ? ['No backup starts from its schedules until you resume the plan. Their backups stay, each until its time.']
      : ['Its schedules follow their times again, from their next run: a run that passed while paused is skipped (skipImmediately).'],
  });
}

export function deletePlan(v: VeleroData, plan: string, list: Schedule[], onDone?: () => void) {
  const [main, ...rest] = list;
  if (!main) return Promise.resolve(false);
  return previewChange({
    title: `Delete plan ${plan}`,
    op: 'delete',
    before: main,
    others: rest.map(s => ({ op: 'delete' as const, before: s })),
    danger: true,
    action: 'Delete plan',
    typeToConfirm: plan,
    consequences: [
      `Its ${list.length === 1 ? 'schedule is' : `${list.length} schedules are`} deleted: ${list.map(s => s.metadata.name).join(', ')}.`,
      ...list.map(s => (
        <>
          <Mono>{s.metadata.name}</Mono>: {deleteConsequences(v, s)[1]}
        </>
      )),
    ],
    until: { type: 'gone', kind: 'Schedule', namespace: v.ns, name: main.metadata.name },
    onDone: () => {
      onDone?.();
    },
  });
}
